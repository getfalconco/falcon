/**
 * The admin session (admin.getfalcon.co): a signed, httpOnly cookie issued by
 * POST /api/admin/session after a Supabase sign-in whose email is on the
 * ADMIN_EMAILS allowlist. Web Crypto only, so middleware.ts (Edge) and the
 * Node route handlers and server components verify it the same way.
 *
 *   ADMIN_EMAILS          comma-separated emails allowed in (server only)
 *   ADMIN_SESSION_SECRET  HMAC key for the cookie, at least 32 characters
 *
 * Every check reads the allowlist again, so taking an email off ADMIN_EMAILS
 * ends that admin's open sessions at once. Without both variables nobody
 * gets in.
 */

const SECURE = process.env.NODE_ENV === "production";

/** `__Host-` pins the cookie to this exact host, https and path "/" (not usable over plain http in development). */
export const ADMIN_COOKIE = SECURE ? "__Host-falcon_admin" : "falcon_admin";

export const ADMIN_SESSION_SECONDS = 60 * 60 * 12;

const MIN_SECRET_LENGTH = 32;

/** `uid` is the Supabase user id of the sign-in (cookies issued before it was added have none). */
export type AdminSession = { email: string; exp: number; uid?: string };

/** The allowlist from ADMIN_EMAILS, lowercased; empty when unset. */
export function adminEmails(env: string | undefined = process.env.ADMIN_EMAILS): string[] {
  return (env ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@"));
}

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return adminEmails().includes(email.trim().toLowerCase());
}

/** True when both the allowlist and a long enough signing secret are set. */
export function adminAuthConfigured(): boolean {
  return adminEmails().length > 0 && (process.env.ADMIN_SESSION_SECRET ?? "").length >= MIN_SECRET_LENGTH;
}

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(): Promise<CryptoKey | null> {
  const secret = process.env.ADMIN_SESSION_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) return null;
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** A signed cookie value for this email (and the sign-in's Supabase user id), or null when admin auth is not configured. */
export async function signAdminSession(email: string, now = Date.now(), uid?: string): Promise<string | null> {
  const key = await hmacKey();
  if (!key || !isAdminEmail(email)) return null;
  const payload: AdminSession = { email: email.trim().toLowerCase(), exp: now + ADMIN_SESSION_SECONDS * 1000, ...(uid ? { uid } : {}) };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

/**
 * The session in a cookie value when the signature holds (checked in constant
 * time by crypto.subtle.verify), it has not expired and its email is still on
 * the allowlist; otherwise null.
 */
export async function verifyAdminSession(token: string | null | undefined, now = Date.now()): Promise<AdminSession | null> {
  if (!token || token.length > 2048) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const key = await hmacKey();
  const sigBytes = fromBase64Url(sig);
  if (!key || !sigBytes) return null;
  if (!(await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(body)))) return null;
  const raw = fromBase64Url(body);
  if (!raw) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(raw)) as Partial<AdminSession>;
    if (typeof payload.email !== "string" || typeof payload.exp !== "number") return null;
    if (now >= payload.exp || !isAdminEmail(payload.email)) return null;
    return { email: payload.email, exp: payload.exp, ...(typeof payload.uid === "string" && payload.uid ? { uid: payload.uid } : {}) };
  } catch {
    return null;
  }
}

/** Cookie attributes for the admin session (and, with maxAge 0, for clearing it). */
export function adminCookieOptions(maxAge = ADMIN_SESSION_SECONDS) {
  return { httpOnly: true, secure: SECURE, sameSite: "lax" as const, path: "/", maxAge };
}

/**
 * Where the admin's pages live for this request: at the root on the admin
 * host (admin.getfalcon.co/, /login), under /admin on the development
 * fallback (localhost:3000/admin, /admin/login).
 */
export function adminBase(onAdminHost: boolean): { home: string; login: string } {
  return onAdminHost ? { home: "/", login: "/login" } : { home: "/admin", login: "/admin/login" };
}

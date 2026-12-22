/**
 * Who may see the Kestrel panel: a signed-in admin (the admin session
 * cookie, lib/admin/session.ts) whose Supabase user id is on ADMIN_USER_IDS.
 * Everyone else gets a 404 (notFound), never a 403. Every page, the layout
 * and every server action call requireKestrelAdmin first; middleware.ts also
 * answers 404 for these paths without an admin session.
 *
 *   ADMIN_USER_IDS  comma-separated Supabase user ids (server only)
 */

import { notFound } from "next/navigation";
import { ADMIN_COOKIE, verifyAdminSession } from "../admin/session";

export type Viewer = { userId: string; email: string };

export function adminUserIds(env: string | undefined = process.env.ADMIN_USER_IDS): string[] {
  return (env ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

async function cookieToken(): Promise<string | null> {
  try {
    const { cookies } = await import("next/headers");
    return cookies().get(ADMIN_COOKIE)?.value ?? null;
  } catch {
    // Outside a request (or any failure reading it): nobody is signed in.
    return null;
  }
}

/** The viewer when the session holds and its user id is allowed; null otherwise. `token` defaults to this request's cookie. */
export async function kestrelViewer(token?: string | null): Promise<Viewer | null> {
  const value = token === undefined ? await cookieToken() : token;
  const session = await verifyAdminSession(value);
  if (!session?.uid) return null;
  const ids = adminUserIds();
  if (!ids.includes(session.uid.toLowerCase())) return null;
  return { userId: session.uid, email: session.email };
}

/** The viewer, or a 404 for anyone else. */
export async function requireKestrelAdmin(token?: string | null): Promise<Viewer> {
  const viewer = await kestrelViewer(token);
  if (!viewer) notFound();
  return viewer;
}

/** ?preview=1: read only, no alert is sent, the actions refuse. Nothing in this panel calls a model or starts a job in any mode. */
export function isPreview(searchParams: Record<string, string | string[] | undefined> | undefined): boolean {
  const v = searchParams?.preview;
  return (Array.isArray(v) ? v[0] : v) === "1";
}

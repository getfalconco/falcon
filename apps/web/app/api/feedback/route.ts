import type { User } from "@supabase/supabase-js";
import { handleFeedback } from "@/lib/feedback";
import { FILES_TOO_LARGE, MAX_FILES, MAX_TOTAL_BYTES, TOO_MANY_FILES } from "@/lib/feedback-copy";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { json, originAllowed, preflight, requireMember } from "@/lib/strategy/guard";
import { userFromAccessToken } from "@/lib/waitlist-membership";

/**
 * POST /api/feedback
 *   JSON { category, message, contact?, context? }, or multipart with that
 *   JSON in `payload` and up to 4 images or videos in `files` (4.5 MB together)
 *   -> 200 { ok: true }
 *   -> 400 { code: "invalid" | "invalid_file" }, 401 not signed in,
 *      413 { code: "too_large" }, 429 rate limited,
 *      502 { code: "delivery_failed" },
 *      503 { code: "feedback_unavailable" } (FEEDBACK_DISCORD_WEBHOOK_URL unset)
 *
 * The banner's feedback form, posted to Discord (lib/feedback.ts). The same
 * checks as lib/strategy/guard.ts `guard` (origin allowlist, an approved
 * member's bearer token; the development preview, no token under `next dev`
 * only, is sent marked "preview"), with a multipart body allowed.
 * 5 per 10 minutes per IP and per member (per warm instance), counted before
 * the body is read.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const LIMIT = 5;
const WINDOW_MS = 10 * 60_000;
const MAX_JSON_BYTES = 16_000;
/** Files plus the form fields and multipart framing. */
const MAX_BODY_BYTES = MAX_TOTAL_BYTES + 64_000;

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const o = originAllowed(request);
  if (!o.ok) return json({ error: "This origin is not allowed." }, 403);
  const limited = (key: string) => {
    const r = rateLimit(key, { limit: LIMIT, windowMs: WINDOW_MS });
    return r.ok ? null : json({ error: "Too many requests in a short time. Try again in a few minutes." }, 429, o.origin, { "Retry-After": String(r.retryAfter) });
  };
  const byIp = limited(`feedback:${clientIp(request)}`);
  if (byIp) return byIp;

  let user: User | null = null;
  const member = await requireMember(request, async (token) => (user = await userFromAccessToken(token)));
  if (!member.ok) return json({ error: member.error }, member.status, o.origin);
  if (member.userId) {
    const byUser = limited(`feedback:user:${member.userId}`);
    if (byUser) return byUser;
  }

  const fail = (status: number, code: string, error: string) => json({ ok: false, code, error }, status, o.origin);
  const declared = Number(request.headers.get("content-length") ?? "0");
  const multipart = (request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data");
  if (declared > (multipart ? MAX_BODY_BYTES : MAX_JSON_BYTES)) return fail(413, "too_large", multipart ? FILES_TOO_LARGE : "Request body is too large.");

  let body: unknown;
  const files: Uint8Array[] = [];
  try {
    if (multipart) {
      const form = await request.formData();
      const payload = form.get("payload");
      body = typeof payload === "string" && payload.length <= MAX_JSON_BYTES ? JSON.parse(payload) : null;
      const blobs = form.getAll("files").filter((f): f is File => typeof f !== "string");
      if (blobs.length > MAX_FILES) return fail(400, "invalid_file", TOO_MANY_FILES);
      if (blobs.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) return fail(413, "too_large", FILES_TOO_LARGE);
      for (const f of blobs) files.push(new Uint8Array(await f.arrayBuffer()));
    } else {
      const raw = await request.text();
      if (raw.length > MAX_JSON_BYTES) return fail(413, "too_large", "Request body is too large.");
      body = JSON.parse(raw);
    }
  } catch {
    return fail(400, "invalid", "Send a JSON object or a feedback form.");
  }

  const email = (user as User | null)?.email ?? null;
  const result = await handleFeedback(body, { userId: member.userId, email, preview: member.userId === null }, { files });
  return json(result.body, result.status, o.origin);
}

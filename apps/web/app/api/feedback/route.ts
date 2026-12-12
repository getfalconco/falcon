import type { User } from "@supabase/supabase-js";
import { handleFeedback } from "@/lib/feedback";
import { guard, json, preflight, requireMember } from "@/lib/strategy/guard";
import { userFromAccessToken } from "@/lib/waitlist-membership";

/**
 * POST /api/feedback { category, message, contact?, context? }
 *   -> 200 { ok: true }
 *   -> 400 { code: "invalid" }, 401 not signed in, 413 too large,
 *      429 rate limited, 502 { code: "delivery_failed" },
 *      503 { code: "feedback_unavailable" } (FEEDBACK_DISCORD_WEBHOOK_URL unset)
 *
 * The banner's feedback form, posted to Discord (lib/feedback.ts). Same guard
 * as /api/help: origin allowlist and an approved member's bearer token; the
 * development preview (no token, `next dev` only) is sent marked "preview".
 * 5 per 10 minutes per IP and per member (per warm instance).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  let user: User | null = null;
  const checked = await guard(request, "feedback", [["10m", 5, 10 * 60_000, true]], 16_000, (r) =>
    requireMember(r, async (token) => (user = await userFromAccessToken(token))),
  );
  if (!checked.ok) return checked.response;
  const email = (user as User | null)?.email ?? null;
  const result = await handleFeedback(checked.body, { userId: checked.userId, email, preview: checked.userId === null });
  return json(result.body, result.status, checked.origin);
}

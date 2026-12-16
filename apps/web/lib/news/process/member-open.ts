/**
 * Who may open a story's analysis as a member (POST /api/news/process/open;
 * route files may only export handlers, so these live here). A real member
 * only: the Supabase token is required even under `next dev`, where the
 * other member routes let the tokenless preview through; and the preview,
 * the fixtures and funnel test mode are refused outright.
 */

import { requireMember, SIGN_IN_REQUIRED, type MemberCheck } from "@/lib/strategy/guard";
import { FUNNEL_TEST_MODE } from "@/lib/funnel-test-mode";

/** requireMember without its development pass: no token, no member. */
export async function memberOnly(request: Request, check: (r: Request) => Promise<MemberCheck> = (r) => requireMember(r)): Promise<MemberCheck> {
  const member = await check(request);
  if (member.ok && !member.userId) return { ok: false, status: 401, error: SIGN_IN_REQUIRED };
  return member;
}

/** Preview, fixture or funnel test mode: never starts a run. */
export function testMode(request: Request, body: Record<string, unknown>, funnelTest = FUNNEL_TEST_MODE): boolean {
  const params = new URL(request.url).searchParams;
  return funnelTest || ["preview", "fixture"].some((k) => params.has(k) || (body[k] !== undefined && body[k] !== false));
}

export const TEST_MODE_TEXT = "Analyses do not open in the preview or test mode.";

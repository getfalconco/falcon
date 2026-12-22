import { NextResponse } from "next/server";
import { guard, json, preflight, requireMember } from "@/lib/strategy/guard";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";
import { duoAction, duoView, type DuoAction } from "@/lib/office/duo-toggle";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Falcon Duo's on/off switch on Today (lib/office/duo-toggle.ts). Duo no
 * longer runs: the switch is kept and does nothing else.
 *
 *   GET  /api/today/duo                      -> 200 { state: "off" | "on" | "paused", prompt, built: false }
 *   POST /api/today/duo { action }           -> 200 { state, prompt, built, ok }
 *        action: "start" (switch Duo on), "pause", "resume", "later" (Not
 *        now: the popup stays away for a week)
 *
 * The member's verified id only (no token under `next dev`: the preview,
 * which keeps its own state and stores nothing). 400, 401, 429, 503.
 */

const NO_STORE = { "Cache-Control": "no-store" };
const ACTIONS: readonly DuoAction[] = ["start", "pause", "resume", "later"];

export async function OPTIONS(request: Request) {
  return preflight(request);
}

export async function GET(request: Request) {
  const limit = rateLimit(`today-duo:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const m = await requireMember(request);
  if (!m.ok) return NextResponse.json({ error: m.error }, { status: m.status, headers: NO_STORE });
  if (!m.userId) return NextResponse.json({ preview: true }, { headers: NO_STORE });
  try {
    const view = await duoView(m.userId);
    if (!view) return NextResponse.json({ error: "Falcon Duo is not configured on this server." }, { status: 503, headers: NO_STORE });
    return NextResponse.json(view, { headers: NO_STORE });
  } catch (err) {
    await logSystemError("api/today/duo", err, { route: "/api/today/duo" });
    return NextResponse.json({ error: "Falcon Duo is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "today-duo",
    [
      ["min", 12, 60_000, true],
      ["hour", 60, 3_600_000, true],
    ],
    2_000,
  );
  if (!g.ok) return g.response;
  const action = ACTIONS.find((a) => a === g.body.action);
  if (!action) return json({ error: "Unknown action." }, 400, g.origin);
  if (!g.userId) return json({ preview: true }, 200, g.origin);
  try {
    const r = await duoAction(g.userId, action);
    if (!r) return json({ error: "Falcon Duo is not configured on this server." }, 503, g.origin);
    return json({ ...r.view, ok: r.ok }, 200, g.origin);
  } catch (err) {
    await logSystemError("api/today/duo", err, { route: "/api/today/duo POST" });
    return json({ error: "Falcon Duo is unavailable right now." }, 503, g.origin);
  }
}

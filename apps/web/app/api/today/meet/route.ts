import { guard, json, preflight } from "@/lib/strategy/guard";
import { bearerToken, userFromAccessToken } from "@/lib/auth-server";
import { limitsOff, recordUsage } from "@/lib/desk/limits";
import { cleanMeetHoldings, meetRecordOf, positionsKey } from "@/lib/today/meet";
import { runMeet } from "@/lib/today/meet-server";
import { sonnet } from "@/lib/first-look/server";
import { syncMemberTwin } from "@/lib/office/twin-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
/** Netlify's synchronous function limit (60 s). */
export const maxDuration = 60;

/**
 * Meet Falcon, the first post in the Today feed (lib/today/meet.ts), asked
 * by the browser (today/TodayFeed.tsx) when the member's set of positions has
 * no kept post yet. Code computes the findings from Falcon's data; one
 * Sonnet call may name the shared story (lib/today/meet-server.ts); code
 * checks it and writes every number. The cost is logged here, added to the
 * member's day in public.desk_usage (skipped under `next dev`, as the chat
 * and the Daily summary do) and returned in the record.
 *
 *   POST /api/today/meet { holdings: [{ ticker, name, kind, weight, sinceCost }], setup?, mock? }
 *     -> 200 { record }
 *     -> 400 no holdings, 401, 429
 *
 * The browser keeps the record as user_metadata.analyst_meet_v1. A member
 * whose kept record is for the same positions gets it back with no call; the
 * per-member rate limits bound the rest (user_metadata is client-writable).
 * Weights and tickers only: no amounts and no accounts reach this route.
 * For a member it also makes their Twin copy from their stored holdings if
 * there is none yet (lib/office/twin-server.ts; the book lifecycle).
 * `mock: true` (the preview, unless its address has meet=real) and a server
 * without ANTHROPIC_API_KEY make no model call: the story then comes from
 * code's sector rule. Same guard as the other AI routes: a verified member,
 * or no token under `next dev`.
 */

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "today-meet",
    [
      ["hour", 6, 3_600_000, true],
      ["day", 12, 86_400_000, true],
      ["instance", 300, 3_600_000, false],
    ],
    40_000,
  );
  if (!g.ok) return g.response;
  const holdings = cleanMeetHoldings(g.body.holdings);
  if (!holdings.length) return json({ error: "Send the positions." }, 400, g.origin);
  // Falcon's paper copy starts with Meet Falcon for members who saved before it existed (kept as it is otherwise).
  if (g.userId) await syncMemberTwin(g.userId, false);
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  const mock = g.body.mock === true || !apiKey;
  if (g.userId && !mock) {
    const user = await userFromAccessToken(bearerToken(request)).catch(() => null);
    const kept = meetRecordOf(user?.user_metadata?.analyst_meet_v1);
    if (kept && kept.key === positionsKey(holdings)) return json({ record: kept, kept: true }, 200, g.origin);
  }
  const started = Date.now();
  const run = await runMeet({ holdings, rawSetup: g.body.setup, nowMs: started, model: mock ? null : sonnet(apiKey!), log: (line) => console.info("[api/today/meet] model", line) });
  if (g.userId && run.record.costUsd > 0 && !limitsOff()) void recordUsage(g.userId, run.record.costUsd, 0).catch(() => undefined);
  console.info(
    "[api/today/meet]",
    JSON.stringify({ member: Boolean(g.userId), mock, positions: holdings.length, story: run.record.story, findings: run.record.middle.length - 1, model: run.record.model, costUsd: run.record.costUsd, rejected: run.rejected, notes: run.notes.slice(0, 6), ms: Date.now() - started }),
  );
  return json({ record: run.record }, 200, g.origin);
}

import { auditSpec } from "@falcon/backtest/data";
import type { QualityReport } from "@falcon/backtest";
import { guard, json, preflight, roundDeep } from "@/lib/strategy/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
/** Netlify's synchronous function limit (60 s, fixed; docs.netlify.com/build/functions/configuration). */
export const maxDuration = 60;

/**
 * Tier B quality checks (design 6.1), requested after the first paint of a
 * run: the null with 200 seeds, the parameter neighbourhood, leave one ticker
 * out (up to 25 tickers) and regimes.
 *
 *   POST /api/strategy/audit { spec, quality? }
 *     -> 200 { tierB: { checks, values }, quality }  (quality = the Tier A report with Tier B merged, when sent)
 *     -> 400 invalid spec, 401 not signed in, 413, 429, 502, 503, 504
 *
 * No AI call; prices come from the same cache as /run. Members only
 * (lib/strategy/guard.ts). 5 a minute, 60 an hour per IP and per member.
 *
 * The request ends within 50 s of arriving (10 s under Netlify's 60 s limit):
 * loading data stops 8 s before that, and once the data is in, the optional
 * checks start only while 8 s remain (the 200-seed null always runs).
 */

const DEADLINE_MS = 50_000;

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const arrived = Date.now();
  const g = await guard(
    request,
    "strategy-audit",
    [
      ["min", 5, 60_000, true],
      ["hour", 60, 3_600_000, true],
    ],
    200_000,
  );
  if (!g.ok) return g.response;
  const quality = g.body.quality && typeof g.body.quality === "object" ? (g.body.quality as QualityReport) : null;
  const guardMs = Date.now() - arrived;
  try {
    const out = await auditSpec(g.body.spec, { deadlineAt: arrived + DEADLINE_MS, signal: request.signal, quality });
    console.info("[api/strategy/audit]", JSON.stringify({ status: out.ok ? 200 : out.status, guardMs, totalMs: Date.now() - arrived }));
    if (!out.ok) return json({ error: out.errors[0], errors: out.errors, issues: out.issues }, out.status, g.origin);
    return json(roundDeep(out.result), 200, g.origin);
  } catch (error) {
    console.error("[api/strategy/audit]", error);
    return json({ error: "The checks could not run right now." }, 500, g.origin);
  }
}

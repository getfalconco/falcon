import { NextResponse } from "next/server";
import type { EstimateResult } from "@/lib/earnings-estimate";
import { loadEarningsEstimateCard } from "@/lib/earnings-estimate-server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The earnings card's no-options form (lib/earnings-estimate.ts): Falcon's
 * estimate alone, the median of the stock's last 8 earnings moves.
 *
 *   GET /api/earnings-estimate?ticker=XYZ  ->  200 { ticker, card: EarningsEstimateCard | null, reason }
 *
 * Asked by the stock page only when GET /api/earnings-move has no card
 * because no options data covers the report. Not options-derived, so the
 * OPTIONS_DISPLAY rule does not apply. The past moves change after a report,
 * so the CDN keeps a card for 15 minutes and a "no card" for a minute.
 */

const TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;
const CACHE_CARD = "public, max-age=300, s-maxage=900, stale-while-revalidate=3600";
const CACHE_NONE = "public, max-age=0, s-maxage=60";

export async function GET(request: Request) {
  const limit = rateLimit(`earnings-estimate:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const ticker = new URL(request.url).searchParams.get("ticker")?.trim().toUpperCase() ?? "";
  if (!TICKER.test(ticker)) return NextResponse.json({ error: "Use ?ticker=SYMBOL" }, { status: 400 });

  let result: EstimateResult;
  let cache = CACHE_NONE;
  try {
    result = await loadEarningsEstimateCard(ticker, Date.now(), AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]));
    if (result.card) cache = CACHE_CARD;
  } catch (error) {
    console.error("[api/earnings-estimate]", ticker, error instanceof Error ? error.message : String(error));
    await logSystemError("api/earnings-estimate", error, { route: `/api/earnings-estimate?ticker=${ticker}` });
    result = { card: null, reason: "a source did not answer" };
  }

  return NextResponse.json({ ticker, ...result }, { headers: { "Cache-Control": cache, "Netlify-Vary": "query=ticker" } });
}

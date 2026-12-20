import { NextResponse } from "next/server";
import { loadExchanges } from "@/lib/markets/server";
import type { ExchangesData } from "@/lib/markets/types";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Where the member's holdings trade, for the Markets page's main market
 * (lib/markets/exchanges.ts marketForTicker): brokers do not say, so Yahoo's
 * quote does.
 *
 *   GET /api/markets/exchanges?tickers=AAPL,THYAO.IS  ->  200 ExchangesData
 *     ->  400 { error } on a bad or missing ticker list (at most 100)
 *
 * Exchange codes do not change, so the CDN keeps an answer for a day. When
 * Yahoo fails every code is null and the page falls back to ticker suffixes.
 */

const TICKER = /^[A-Z0-9][A-Z0-9.\-=^]{0,14}$/;
const MAX = 100;

export async function GET(request: Request) {
  const limit = rateLimit(`markets-exchanges:${clientIp(request)}`, { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const raw = new URL(request.url).searchParams.get("tickers") ?? "";
  const tickers = [...new Set(raw.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean))];
  if (!tickers.length || tickers.length > MAX || !tickers.every((t) => TICKER.test(t))) {
    return NextResponse.json({ error: `tickers: 1 to ${MAX} symbols` }, { status: 400 });
  }
  try {
    const exchanges = await loadExchanges(tickers);
    return NextResponse.json({ exchanges } satisfies ExchangesData, { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
  } catch (error) {
    console.error("[api/markets/exchanges] Yahoo failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ exchanges: Object.fromEntries(tickers.map((t) => [t, null])) } satisfies ExchangesData, { headers: { "Cache-Control": "no-store" } });
  }
}

import { NextResponse } from "next/server";
import { isChartRange, isMarketId, type ChartRange, type MarketId } from "@/lib/markets/exchanges";
import { loadChart } from "@/lib/markets/server";
import type { ChartData } from "@/lib/markets/types";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The Markets page's candle chart (lib/markets/server.ts):
 *
 *   GET /api/markets/chart?market=SPX&range=1D  ->  200 ChartData
 *     ->  400 { error } on an unknown market or range
 *     ->  503 ChartData with no candles when Yahoo fails and nothing is held
 *
 * The page polls every 15 s while the exchange is open. Answers are shared for
 * 10 s per server instance (yahooChartLive); when Yahoo fails, the last good
 * answer for the same chart (up to 30 min old) comes back marked `stale`.
 */

const STALE_MAX_MS = 30 * 60_000;
const last = new Map<string, ChartData>();

export async function GET(request: Request) {
  const limit = rateLimit(`markets-chart:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const params = new URL(request.url).searchParams;
  const market = params.get("market");
  const range = params.get("range") ?? "1D";
  if (!isMarketId(market)) return NextResponse.json({ error: "Unknown market" }, { status: 400 });
  if (!isChartRange(range)) return NextResponse.json({ error: "Unknown range" }, { status: 400 });

  const key = `${market}|${range}`;
  try {
    const data = await loadChart(market, range);
    last.set(key, data);
    return reply(data, 200);
  } catch (error) {
    console.error("[api/markets/chart] Yahoo chart failed", key, error instanceof Error ? error.message : error);
    const held = last.get(key);
    if (held && Date.now() - held.at < STALE_MAX_MS) return reply({ ...held, stale: true }, 200);
    return reply(empty(market, range), 503);
  }
}

function empty(market: MarketId, range: ChartRange): ChartData {
  return { market, range, candles: [], gmtoffset: 0, at: Date.now(), note: "", error: "Chart data is unavailable right now." };
}

function reply(body: ChartData, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": status === 200 && !body.stale ? "public, max-age=5, s-maxage=10" : "no-store" } });
}

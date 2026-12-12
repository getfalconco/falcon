import { NextResponse } from "next/server";
import { normalizeTicker } from "@/lib/prices-api";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { emptyChartData, type StockChartData } from "@/lib/stock/chart";
import { getStockChart } from "@/lib/stock/chart-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The stock page price chart's data (app/app/_components/stock/StockChart.tsx).
 *
 *   GET /api/stock/NVDA/chart  ->  200 StockChartData (lib/stock/chart.ts):
 *     every stored daily close (split-adjusted, from 2024-07-01), shares
 *     outstanding for the market cap view, Company
 *     Activity events (earnings, notable SEC filings, high impact news) and
 *     the newest stories for the News column.
 *   An unknown ticker answers the empty shape (asOf null); a malformed one 400.
 *
 * Reads only (lib/stock/chart-server.ts). Prices change once a trading day
 * and the news every few minutes: 5 minutes in the browser and at the CDN,
 * served stale for up to an hour while it refreshes.
 */

const CACHE_OK = "public, max-age=300, s-maxage=300, stale-while-revalidate=3600";
const CACHE_EMPTY = "public, max-age=0, s-maxage=60";

export async function GET(request: Request, { params }: { params: { symbol: string } }) {
  const limit = rateLimit(`stock-chart:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const ticker = normalizeTicker(decodeURIComponent(params.symbol ?? ""));
  if (!ticker) return NextResponse.json({ error: "Bad symbol" }, { status: 400, headers: { "Cache-Control": "no-store" } });

  let body: StockChartData;
  try {
    body = await getStockChart(ticker);
  } catch (error) {
    console.error("[api/stock/chart] price read failed", error);
    return NextResponse.json({ ...emptyChartData(ticker), error: "Could not read prices" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(body, { headers: { "Cache-Control": body.asOf ? CACHE_OK : CACHE_EMPTY } });
}

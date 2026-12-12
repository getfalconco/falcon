import { NextResponse } from "next/server";
import { normalizeTicker } from "@/lib/prices-api";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getTickerNewsList, isNewsFilter } from "@/lib/stock/news-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The stock page Overview's News list (lib/stock/news-server.ts).
 *
 *   GET /api/stock/NVDA/news?filter=all|high|filings  ->  200 { items: NewsListItem[] } (labelled; high then mid impact first, newest first; up to 150)
 *
 * Read only. News lands every few minutes: 2 minutes in the browser and at
 * the CDN, served stale for 10 while it refreshes.
 */
export async function GET(request: Request, { params }: { params: { symbol: string } }) {
  const limit = rateLimit(`stock-news:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const ticker = normalizeTicker(decodeURIComponent(params.symbol ?? ""));
  const raw = new URL(request.url).searchParams.get("filter") ?? "all";
  if (!ticker || !isNewsFilter(raw)) return NextResponse.json({ error: "Use /api/stock/SYMBOL/news?filter=all|high|filings" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  try {
    const items = await getTickerNewsList(ticker, raw);
    return NextResponse.json({ items }, { headers: { "Cache-Control": "public, max-age=120, s-maxage=120, stale-while-revalidate=600", "Netlify-Vary": "query=filter" } });
  } catch (error) {
    console.error("[api/stock/news] read failed", error);
    return NextResponse.json({ items: [], error: "Could not read news" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

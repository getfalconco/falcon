import { NextResponse } from "next/server";
import { normalizeTicker } from "@/lib/prices-api";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getStockDescription } from "@/lib/stock/description-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The stock page's description paragraph: the opening of the latest 10-K or
 * 20-F business section, verbatim (lib/stock/description-server.ts).
 *
 *   GET /api/stock/NVDA/description  ->  200 { text, form, filedAt, url, status }
 *
 * No paid calls, no model. A found paragraph is kept 30 days at the CDN
 * (annual reports change once a year) and served stale while it refreshes;
 * no report or no paragraph a day; a failed EDGAR read is not cached.
 */
export async function GET(request: Request, { params }: { params: { symbol: string } }) {
  const limit = rateLimit(`stock-description:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const ticker = normalizeTicker(decodeURIComponent(params.symbol ?? ""));
  if (!ticker) return NextResponse.json({ error: "Bad symbol" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const d = await getStockDescription(ticker);
  const cache =
    d.status === "ok"
      ? "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000"
      : d.status === "error"
        ? "no-store"
        : "public, max-age=3600, s-maxage=86400";
  return NextResponse.json(d, { headers: { "Cache-Control": cache } });
}

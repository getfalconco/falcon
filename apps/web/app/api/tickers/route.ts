import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { searchSymbols, symbolNames } from "@/lib/desk/tools/lookup";
import { MAX_STOCKS, TICKER_PATTERN } from "@/lib/onboarding";

export const dynamic = "force-dynamic";

/**
 * The lists change once a day, so the CDN keeps an answer for an hour. Netlify's
 * CDN keys cached responses without the query string unless told, so every
 * search would get whichever answer was cached first.
 */
const CACHED = { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400", "Netlify-Vary": "query=q|symbols" };
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Ticker lookups for the workspace search box and the welcome flow, from the
 * SEC and Nasdaq Trader symbol lists behind Falcon AI's lookup tool (cached
 * server-side, see lib/desk/tools/lookup.ts).
 *
 *   GET /api/tickers?q=apple           ->  200 { results: [{ ticker, name, exchange, type }] }
 *   GET /api/tickers?symbols=AAPL,MSFT ->  200 { names: { AAPL: "Apple Inc.", ... } }
 */
export async function GET(request: Request) {
  const limit = rateLimit(`tickers:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const params = new URL(request.url).searchParams;
  const symbols = params.get("symbols");
  if (symbols !== null) {
    const wanted = symbols
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => TICKER_PATTERN.test(s))
      .slice(0, MAX_STOCKS);
    try {
      const names = Object.fromEntries(await symbolNames(wanted));
      return NextResponse.json({ names }, { headers: CACHED });
    } catch (error) {
      console.error("[api/tickers GET symbols]", error);
      return NextResponse.json({ names: {} }, { status: 502, headers: NO_STORE });
    }
  }

  const q = (params.get("q") ?? "").trim().slice(0, 40);
  if (!q) return NextResponse.json({ results: [] }, { headers: CACHED });
  try {
    const results = await searchSymbols(q, 8);
    return NextResponse.json({ results }, { headers: CACHED });
  } catch (error) {
    console.error("[api/tickers GET]", error);
    return NextResponse.json({ results: [], error: "Search is unavailable right now." }, { status: 502, headers: NO_STORE });
  }
}

import { NextResponse } from "next/server";
import { UpstreamError, loadChokepoints, withSeriesDays, type LoadedChokepoints } from "@/lib/chokepoints/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Transit calls through the 28 IMF PortWatch chokepoints (lib/chokepoints):
 *
 *   GET /api/chokepoints[?days=90]   days of daily totals in each `series`, 0 to 365 (0 leaves them out)
 *   -> 200 ChokepointsResponse (lib/chokepoints/stats.ts), Hormuz, Bosporus, Suez,
 *          Bab el-Mandeb, Panama and Malacca first
 *   -> 400 { error } on a bad `days`
 *   -> 502 { error } when PortWatch fails
 *
 * PortWatch's newest day trails today by a few days, so the CDN keeps an answer
 * for an hour (six more in the background) and this instance reuses its last
 * read for 30 minutes. Data: IMF PortWatch (portwatch.imf.org), IMF terms.
 */

const CACHE_OK = "public, max-age=600, s-maxage=3600, stale-while-revalidate=21600";
const MEMO_MS = 30 * 60_000;
const DEFAULT_DAYS = 90;

let memo: { at: number; body: LoadedChokepoints } | null = null;
let inflight: Promise<LoadedChokepoints> | null = null;

function load(): Promise<LoadedChokepoints> {
  if (memo && Date.now() - memo.at < MEMO_MS) return Promise.resolve(memo.body);
  inflight ??= loadChokepoints()
    .then((body) => {
      memo = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function GET(request: Request) {
  const limit = rateLimit(`chokepoints:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const raw = new URL(request.url).searchParams.get("days");
  const days = raw === null || raw === "" ? DEFAULT_DAYS : Number(raw);
  if (!Number.isInteger(days) || days < 0 || days > 365)
    return NextResponse.json({ error: "days is a whole number from 0 to 365" }, { status: 400, headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": "query=days" } });

  try {
    const body = withSeriesDays(await load(), days);
    return NextResponse.json(body, { headers: { "Cache-Control": CACHE_OK, "Netlify-Vary": "query=days" } });
  } catch (e) {
    // A stale read beats an error card.
    if (memo) return NextResponse.json(withSeriesDays(memo.body, days), { headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": "query=days" } });
    const message = e instanceof UpstreamError ? e.message : "Could not reach IMF PortWatch";
    console.error("[api/chokepoints]", e);
    return NextResponse.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

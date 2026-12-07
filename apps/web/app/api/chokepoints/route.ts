import { NextResponse } from "next/server";
import { UpstreamError, cachedChokepoints, withSeriesDays } from "@/lib/chokepoints/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";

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
 * read for 30 minutes (cachedChokepoints, shared with Falcon AI's chokepoints tool). Data: IMF PortWatch (portwatch.imf.org), IMF terms.
 */

const CACHE_OK = "public, max-age=600, s-maxage=3600, stale-while-revalidate=21600";
const DEFAULT_DAYS = 90;

export async function GET(request: Request) {
  const limit = rateLimit(`chokepoints:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const raw = new URL(request.url).searchParams.get("days");
  const days = raw === null || raw === "" ? DEFAULT_DAYS : Number(raw);
  if (!Number.isInteger(days) || days < 0 || days > 365)
    return NextResponse.json({ error: "days is a whole number from 0 to 365" }, { status: 400, headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": "query=days" } });

  try {
    const { body, stale } = await cachedChokepoints();
    // A stale read beats an error card, kept briefly.
    return NextResponse.json(withSeriesDays(body, days), { headers: { "Cache-Control": stale ? "public, max-age=60, s-maxage=300" : CACHE_OK, "Netlify-Vary": "query=days" } });
  } catch (e) {
    const message = e instanceof UpstreamError ? e.message : "Could not reach IMF PortWatch";
    console.error("[api/chokepoints]", e);
    await logSystemError("api/chokepoints", e, { route: "/api/chokepoints" });
    return NextResponse.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

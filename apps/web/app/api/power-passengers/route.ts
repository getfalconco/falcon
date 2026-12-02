import { NextResponse } from "next/server";
import { loadPowerPassengers } from "@/lib/power-passengers/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Database > Power and travel (lib/power-passengers/server.ts):
 * electricity demand per EIA-930 respondent (Lower 48 and nine regions) and
 * TSA checkpoint travel numbers, against their own history.
 *
 *   GET /api/power-passengers[?view=dashboard]
 *   -> 200 PowerPassengersResponse (lib/power-passengers/math.ts): per series
 *      the latest day, 7 and 28 days and year to date on a year earlier, on
 *      the 3-year average, the 52-week range, 52 weekly changes, the daily
 *      values since 2023 and (power) the last 16 days hourly
 *   -> 400 { error } on an unknown view
 *
 * EIA adds an hour every hour and the refresh runs every few hours: the CDN
 * keeps an answer for 20 minutes (an hour in the background); an empty one
 * for a minute.
 */

const VIEWS = ["dashboard"];
const CACHE_OK = "public, max-age=120, s-maxage=1200, stale-while-revalidate=3600";
const CACHE_EMPTY = "public, max-age=0, s-maxage=60";
const VARY = "query=view";

export async function GET(request: Request) {
  const limit = rateLimit(`power-passengers:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const view = new URL(request.url).searchParams.get("view")?.trim() || "dashboard";
  if (!VIEWS.includes(view)) {
    return NextResponse.json({ error: `view is one of ${VIEWS.join(", ")}` }, { status: 400, headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": VARY } });
  }

  try {
    const res = await loadPowerPassengers(Date.now(), request.signal);
    return NextResponse.json(res, { headers: { "Cache-Control": res.source === "none" ? CACHE_EMPTY : CACHE_OK, "Netlify-Vary": VARY } });
  } catch (err) {
    console.error("[api/power-passengers]", err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").replace(/api_key=[^&\s]+/g, "api_key=***") : err);
    return NextResponse.json({ error: "Could not load demand and travel data" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

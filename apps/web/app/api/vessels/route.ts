import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";
import { requireAdmin } from "@/lib/admin/api";
import type { VesselsResponse } from "@/lib/vessels";
import { DEFAULT_LIMIT, MAX_LIMIT, MAX_MMSI, VesselsError, fetchVessels, maxArea as maxAreaNow, type VesselsQuery } from "@/lib/vessels-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Live vessel positions from Open Waters AIS (GET https://ais.openwaters.io/v1/vessels):
 *
 *   GET /api/vessels?bbox=west,south,east,north[&limit=2000]
 *   GET /api/vessels?mmsi=235009590[,...]   up to 10 vessels by MMSI (the map card)
 *   -> 200 VesselsResponse (lib/vessels.ts), newest report first
 *   -> 400 { error, maxArea } on a bad box or one larger than maxArea square degrees
 *   -> 429 / 502 / 503 when Open Waters refuses, fails or our call budget is spent
 *
 * The upstream call, its 20-second cache and this instance's call budget live
 * in lib/vessels-server.ts (shared with Falcon AI's `vessels` tool).
 *
 * Admin only (the admin's Database tables): middleware.ts answers 404 on
 * every other host and requireAdmin checks the session. The browser keeps
 * an answer for 15 seconds, never the CDN.
 */

const CACHE_OK = "private, max-age=15";
const VARY = "query=bbox|limit|mmsi";

const bad = (error: string, maxArea: number) =>
  NextResponse.json({ error, maxArea }, { status: 400, headers: { "Cache-Control": "private, max-age=60", "Netlify-Vary": VARY } });

export async function GET(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const limited = rateLimit(`vessels:${clientIp(request)}`, { limit: 40, windowMs: 60_000 });
  if (!limited.ok) return tooManyRequests(limited.retryAfter);

  const maxArea = maxAreaNow();
  const params = new URL(request.url).searchParams;
  const limitParam = Number(params.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(limitParam) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(limitParam))) : DEFAULT_LIMIT;

  const mmsiParam = params.get("mmsi");
  if (mmsiParam !== null) {
    const list = [...new Set(mmsiParam.split(",").map((s) => s.trim()).filter(Boolean))];
    if (!list.length || list.length > MAX_MMSI || list.some((s) => !/^[0-9]{1,9}$/.test(s))) return bad(`mmsi is a comma list of at most ${MAX_MMSI} MMSI numbers`, maxArea);
    return answer({ bbox: null, mmsi: list.map(Number) }, limit);
  }

  const parts = (params.get("bbox") ?? "").split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return bad("Use ?bbox=west,south,east,north in degrees", maxArea);
  const [west, south, east, north] = parts.map((n) => Math.round(n * 1000) / 1000);
  if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) {
    return bad("bbox must be west,south,east,north with -180 <= west < east <= 180 and -90 <= south < north <= 90", maxArea);
  }
  const area = (east - west) * (north - south);
  if (area > maxArea + 1e-6) return bad(`The box covers ${Math.round(area)} square degrees; the limit is ${maxArea}. Zoom in.`, maxArea);

  return answer({ bbox: [west, south, east, north] }, limit);
}

async function answer(query: VesselsQuery, limit: number) {
  const ok = (body: VesselsResponse) => NextResponse.json(body, { headers: { "Cache-Control": CACHE_OK, "Netlify-Vary": VARY } });
  try {
    return ok(await fetchVessels(query, limit));
  } catch (e) {
    const status = e instanceof VesselsError ? e.status : 0;
    await logSystemError("api/vessels", e, { route: "/api/vessels" });
    if (status === 503) return NextResponse.json({ error: "Vessel data is busy, try again in a minute" }, { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
    if (status === 429) return tooManyRequests(e instanceof VesselsError && e.retryAfter ? e.retryAfter : 60);
    if (status === 400 || status === 403) return NextResponse.json({ error: e instanceof Error ? e.message : "Open Waters refused the request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "Could not reach Open Waters AIS" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

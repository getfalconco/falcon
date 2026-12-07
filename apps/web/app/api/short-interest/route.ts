import { NextResponse } from "next/server";
import { loadShortInterest } from "@/lib/short-interest/server";
import { DEFAULT_MIN_PRICE, DEFAULT_MIN_VOLUME, MAX_LIMIT, SORTS, type ShortSort } from "@/lib/short-interest/types";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { requireAdmin } from "@/lib/admin/api";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Database > Short Interest (lib/short-interest/server.ts): FINRA
 * consolidated short interest for the latest settlement date.
 *
 *   GET /api/short-interest?sort=si|dtc|pct|change[&order=desc|asc]
 *       [&limit=50][&offset=0][&universe=all|sp500]
 *       [&min_price=1][&min_volume=200000][&q=GME]
 *   -> 200 ShortResponse (lib/short-interest/types.ts)
 *   -> 400 { error } on a bad parameter
 *
 *   si      shares short          dtc     days to cover
 *   pct     % of shares outstanding (SEC; not float)
 *   change  % change against the prior cycle
 *
 * Defaults keep illiquid micro-caps out: price at least $1 and FINRA's
 * average daily volume at least 200,000 shares (min_price=0&min_volume=0
 * lifts them).
 *
 * Admin only (the admin's Database tables): middleware.ts answers 404 on
 * every other host and requireAdmin checks the session. FINRA publishes
 * twice a month: the browser keeps an answer for 10 minutes, never the CDN;
 * an error is not cached.
 */

const CACHE_OK = "private, max-age=600";
const VARY = "query=sort|order|limit|offset|universe|min_price|min_volume|q";

const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: { "Cache-Control": "private, max-age=60", "Netlify-Vary": VARY } });

function numberParam(raw: string | null, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export async function GET(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const limited = rateLimit(`short-interest:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limited.ok) return tooManyRequests(limited.retryAfter);

  const params = new URL(request.url).searchParams;
  const sort = (params.get("sort") ?? "dtc") as ShortSort;
  if (!SORTS.includes(sort)) return bad(`sort is one of ${SORTS.join(", ")}`);
  const orderRaw = params.get("order") ?? "desc";
  if (orderRaw !== "desc" && orderRaw !== "asc") return bad("order is desc or asc");
  const universeRaw = params.get("universe") ?? "all";
  if (universeRaw !== "all" && universeRaw !== "sp500") return bad("universe is all or sp500");
  const limit = numberParam(params.get("limit"), 50, 1, MAX_LIMIT);
  if (limit === null || !Number.isInteger(limit)) return bad(`limit is a whole number from 1 to ${MAX_LIMIT}`);
  const offset = numberParam(params.get("offset"), 0, 0, 100_000);
  if (offset === null || !Number.isInteger(offset)) return bad("offset is a whole number from 0");
  const minPrice = numberParam(params.get("min_price"), DEFAULT_MIN_PRICE, 0, 100_000);
  if (minPrice === null) return bad("min_price is a number from 0");
  const minVolume = numberParam(params.get("min_volume"), DEFAULT_MIN_VOLUME, 0, 1e10);
  if (minVolume === null) return bad("min_volume is a number of shares from 0");
  const q = (params.get("q") ?? "").trim().slice(0, 40);

  try {
    const res = await loadShortInterest({ sort, order: orderRaw, universe: universeRaw, limit, offset, minPrice, minVolume, q, signal: request.signal });
    return NextResponse.json(res, { headers: { "Cache-Control": res.settlementDate ? CACHE_OK : "private, max-age=0", "Netlify-Vary": VARY } });
  } catch (err) {
    console.error("[api/short-interest]", err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***") : err);
    return NextResponse.json({ error: "Could not load short interest" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

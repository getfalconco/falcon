import { NextResponse } from "next/server";
import { loadOverview } from "@/lib/markets/server";
import type { OverviewData } from "@/lib/markets/types";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The Markets page's world strip, sector heat map and top movers
 * (lib/markets/server.ts):
 *
 *   GET /api/markets/overview  ->  200 OverviewData
 *
 * One Yahoo quote request for the indices and sector funds plus three
 * screeners (cached 60 s), held 15 s per server instance so open tabs share
 * it. When Yahoo fails, the last good answer (up to 10 min old) comes back
 * marked `stale`; with none, 503 and an empty set.
 */

const FRESH_MS = 15_000;
const STALE_MAX_MS = 10 * 60_000;

let last: OverviewData | null = null;
let loading: Promise<OverviewData> | null = null;

export async function GET(request: Request) {
  const limit = rateLimit(`markets-overview:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const now = Date.now();
  if (last && now - last.at < FRESH_MS) return reply(last, 200);
  loading ??= loadOverview().finally(() => {
    loading = null;
  });
  try {
    last = await loading;
    return reply(last, 200);
  } catch (error) {
    console.error("[api/markets/overview] Yahoo failed", error instanceof Error ? error.message : error);
    if (last && now - last.at < STALE_MAX_MS) return reply({ ...last, stale: true }, 200);
    return reply({ at: now, quotes: {}, sectors: null, movers: null, error: "Market data is unavailable right now." }, 503);
  }
}

function reply(body: OverviewData, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": status === 200 && !body.stale ? "public, max-age=5, s-maxage=15" : "no-store" } });
}

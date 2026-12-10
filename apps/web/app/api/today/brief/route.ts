import { NextResponse } from "next/server";
import type pg from "pg";
import { createNewsPool } from "@/lib/news/store";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";
import { replayedBrief, servedBrief } from "@/lib/today/brief-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The Today page's brief, shared by every reader (lib/today/brief-server.ts):
 *
 *   GET /api/today/brief  ->  200 { brief: Brief, stored: boolean }
 *
 * The latest row of public.today_briefs, written by the engine job
 * today-brief (the model is never called here). While the table is missing
 * or the job has not written for 20 hours, the code template built from the
 * same sources (no model) is served instead (`stored: false`). Nothing about
 * the reader goes in or out: part d (their portfolio line) is built in the
 * browser. The CDN keeps an answer for a minute.
 */

let pool: pg.Pool | null = null;

export async function GET(request: Request) {
  const limit = rateLimit(`today-brief:${clientIp(request)}`, { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const url = process.env.DATABASE_URL;
  if (url) pool ??= createNewsPool(url, 2);
  try {
    // `next dev` only: ?at=ISO replays the template at a past instant (read-only), for checking the page's states.
    const at = process.env.NODE_ENV === "development" ? Date.parse(new URL(request.url).searchParams.get("at") ?? "") : NaN;
    if (Number.isFinite(at)) return NextResponse.json({ brief: await replayedBrief(pool, at), stored: false, replay: true }, { headers: { "Cache-Control": "no-store" } });
    const { brief, stored } = await servedBrief(pool, Date.now());
    return NextResponse.json({ brief, stored }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300" } });
  } catch (err) {
    await logSystemError("api/today/brief", err, { route: "/api/today/brief" });
    return NextResponse.json({ error: "The brief is unavailable right now." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

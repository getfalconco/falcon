import { NextResponse } from "next/server";
import { GROUP_IDS } from "../../../../../packages/engine/src/attention/curated.ts";
import { WINDOWS, type AttentionWindow } from "@/lib/attention/math";
import { loadAttention } from "@/lib/attention/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Database > Attention (lib/attention/server.ts): English Wikipedia
 * readership, people only, per subject as a multiple of its normal.
 *
 *   GET /api/attention?window=90|180|400[&group=tech][&day=2025-11-28]
 *   -> 200 AttentionResponse (lib/attention/math.ts): per subject the
 *      window's multiples (tenths, capped at 8x) and readers, its peak and
 *      total; group counts; the day's summary (latest day when `day` is left
 *      out or outside the window)
 *   -> 400 { error } on a bad window, group or day
 *
 * The data changes once a day: the CDN keeps an answer for an hour (two in
 * the background); a live read that came back empty for a minute.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CACHE_OK = "public, max-age=300, s-maxage=3600, stale-while-revalidate=7200";
const CACHE_EMPTY = "public, max-age=0, s-maxage=60";
const VARY = "query=window|group|day";

const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": VARY } });

export async function GET(request: Request) {
  const limit = rateLimit(`attention:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const params = new URL(request.url).searchParams;
  const window = Number(params.get("window") ?? 90);
  if (!(WINDOWS as readonly number[]).includes(window)) return bad(`window is one of ${WINDOWS.join(", ")}`);
  const group = params.get("group")?.trim() || null;
  if (group && !GROUP_IDS.has(group)) return bad(`group is one of ${[...GROUP_IDS].join(", ")}`);
  const day = params.get("day")?.trim() || null;
  if (day && (!DATE.test(day) || Number.isNaN(Date.parse(day)))) return bad("day is YYYY-MM-DD");

  try {
    const res = await loadAttention({ window: window as AttentionWindow, group, day, nowMs: Date.now(), signal: request.signal });
    return NextResponse.json(res, { headers: { "Cache-Control": res.subjects.length ? CACHE_OK : CACHE_EMPTY, "Netlify-Vary": VARY } });
  } catch (err) {
    console.error("[api/attention]", err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***") : err);
    return NextResponse.json({ error: "Could not load readership data" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

import { NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, requireFounderAdmin } from "@/lib/admin-session";
import { CALENDAR_TYPES, type CalendarType } from "@/lib/calendar/client";
import { MAX_RANGE_DAYS, loadCalendar } from "@/lib/calendar/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { canSeeOptions, optionsDisplayMode } from "@/lib/sightings-options";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The market calendar (lib/calendar/server.ts):
 *
 *   GET /api/calendar?from=2026-12-01&to=2026-12-31
 *       [&types=earnings,macro,lockup,fda,dividend,index,opex]
 *       [&tickers=AAPL,ANT]   the member's portfolio and focus names (added to the S&P 500 for earnings and dividends)
 *       [&weeklies=1]         weekly options expirations too
 *       [&scope=all]          earnings and dividends for every company, not only the S&P 500 + tickers
 *   -> 200 { from, to, types, scope, tickers, events: MarketEvent[], counts, notes, fetchedAt }
 *   -> 400 { error } on bad dates (more than 92 days), types or tickers
 *
 * Expected moves on earnings events are options-derived, so the
 * OPTIONS_DISPLAY rule of /api/options applies (as /api/earnings-move). The
 * CDN keeps an answer with events for 15 minutes (30 in the background) and
 * an empty one for a minute.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;
const MAX_TICKERS = 200;
const CACHE_EVENTS = "public, max-age=300, s-maxage=900, stale-while-revalidate=1800";
const CACHE_EMPTY = "public, max-age=0, s-maxage=60";

async function isFounderAdmin(): Promise<boolean> {
  try {
    return (await requireFounderAdmin()) !== null;
  } catch {
    return false;
  }
}

const VARY = `query=from|to|types|tickers|weeklies|scope,cookie=${ADMIN_COOKIE_NAME}`;
// Netlify-Vary on errors too: without it the CDN keys the 400 on the bare path and serves it for every query.
const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": VARY } });

export async function GET(request: Request) {
  const limit = rateLimit(`calendar:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return bad("Use ?from=YYYY-MM-DD&to=YYYY-MM-DD");
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (span < 0 || span > MAX_RANGE_DAYS) return bad(`from must be on or before to, at most ${MAX_RANGE_DAYS} days apart`);

  const typesParam = params.get("types");
  const types = typesParam ? typesParam.split(",").map((t) => t.trim()).filter(Boolean) : [...CALENDAR_TYPES];
  if (!types.length || types.some((t) => !(CALENDAR_TYPES as readonly string[]).includes(t))) return bad(`types is a comma list of ${CALENDAR_TYPES.join(", ")}`);

  const tickers = [...new Set((params.get("tickers") ?? "").split(",").map((t) => t.trim().toUpperCase().replace(/\./g, "-")).filter(Boolean))];
  if (tickers.length > MAX_TICKERS || tickers.some((t) => !TICKER.test(t))) return bad(`tickers is a comma list of at most ${MAX_TICKERS} symbols`);
  const scope = params.get("scope") === "all" ? "all" : "default";
  const weeklies = params.get("weeklies") === "1";

  const mode = optionsDisplayMode();
  const admin = mode === "admin" ? await isFounderAdmin() : false;
  const personal = mode === "admin" && admin;

  const res = await loadCalendar({
    from,
    to,
    types: types as CalendarType[],
    tickers,
    weeklies,
    scope,
    expectedMoves: canSeeOptions(mode, admin),
    nowMs: Date.now(),
    signal: request.signal,
  });
  if (res.notes.length) console.info("[api/calendar]", JSON.stringify({ from, to, notes: res.notes.slice(0, 5) }));

  const headers: Record<string, string> = {
    "Cache-Control": personal ? "private, no-store" : res.events.length ? CACHE_EVENTS : CACHE_EMPTY,
    // Netlify's CDN keys cached responses without the query string unless told.
    "Netlify-Vary": VARY,
  };
  if (personal) headers["Netlify-CDN-Cache-Control"] = "no-store";
  return NextResponse.json(res, { headers });
}

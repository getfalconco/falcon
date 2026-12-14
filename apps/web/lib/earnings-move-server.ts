/**
 * Live inputs for the ticker page's earnings card (lib/earnings-move.ts),
 * from the sources the backtest used:
 *
 *   next report    public.earnings_calendar (the daily options job's Yahoo +
 *                  Nasdaq reconciliation, engine options/earnings-calendar.ts:
 *                  the same dates its straddles and the lock use; estimated and
 *                  disputed dates hide the card), else Yahoo's calendarEvents
 *                  live (desk earnings tool, nextEarnings) while the table is
 *                  missing or has nothing current for the ticker
 *   straddle       the latest options_daily.metrics.earnings_straddle_daily
 *                  for this report (the daily job's 15:45 New York OPRA
 *                  snapshot via Databento, stored on every session of the
 *                  10-session window before it; earnings_straddle on rows from
 *                  before that field), picked by engine earnings-straddle.ts
 *                  latestStoredStraddle as falcon_options does. None stored:
 *                  no card. Nothing is priced at request time.
 *   s^2            prices_daily closes (none before a reused ticker's listing
 *                  start, prices_listings); reaction days from historical_events
 *                  (any event_kind) and split days from prices_splits skipped
 *   naive          historical_events earnings reactions (stock_return_d0),
 *                  none on or before a reused ticker's listing start
 *   c, w, interval packages/engine/src/forecast/earnings-move.params.json,
 *                  refreshed by research/earnings-forecast/live_params.ts
 *
 * The daily options job locks the same forecast from the same sources into
 * public.earnings_forecasts (engine forecast/earnings-lock-store.ts); both go
 * through engine forecast/earnings-lock.ts computeFalconV2, historyInputs and
 * closesSinceListing.
 *
 * Server only (service role reads, Yahoo's calendar).
 */

import { PRICE_DAYS, closesSinceListing, historyInputs, type EventRowIn } from "../../../packages/engine/src/forecast/earnings-lock.ts";
import type { HistMove, V2LiveParams } from "../../../packages/engine/src/forecast/earnings-move.ts";
import paramsJson from "../../../packages/engine/src/forecast/earnings-move.params.json";
import { latestStoredStraddle } from "../../../packages/engine/src/options/earnings-straddle.ts";
import { addDays } from "../../../packages/engine/src/study/abnormal.ts";
import { nyDate } from "../../../packages/engine/src/study/earnings-events.ts";
import { nextEarnings } from "./desk/tools/earnings";
import { yahooSummary } from "./desk/tools/yahoo";
import { STRADDLE_SOURCE, buildEarningsCard, releaseFromCalendar, type CalendarCardRow, type CardRelease, type CardResult, type CardStraddle } from "./earnings-move";
import { readListingStart, readStart } from "./prices-api";
import { getSupabaseAdmin } from "./supabase-admin";

export const EARNINGS_MOVE_PARAMS: V2LiveParams = paramsJson as V2LiveParams;

/** Calendar days of options_daily rows read for the straddle (the 10-session window and some slack). */
const STRADDLE_DAYS = 21;

/** An options_daily row as the straddle pick reads it. */
export type StraddleStoreRow = { as_of: string; daily: unknown; scored: unknown };

/** The ticker's public.earnings_calendar rows; null when the table cannot be read (not applied yet, or down). */
export async function readCalendarRows(t: string): Promise<CalendarCardRow[] | null> {
  const res = await getSupabaseAdmin().from("earnings_calendar").select("report_date, report_time, status, conflict, source, fetched_at").eq("ticker", t).limit(50);
  if (res.error) return null;
  return (res.data ?? []) as CalendarCardRow[];
}

/**
 * The next report: the daily job's reconciled calendar (earnings_calendar:
 * Yahoo and Nasdaq, the dates the straddle and the lock use), else Yahoo's
 * calendarEvents live. Null when neither has one; throws when Yahoo had to be
 * asked and did not answer (the route says a source did not answer and
 * caches that briefly), so a source failure never reads as "no date".
 */
export async function loadRelease(t: string, nowMs: number, signal: AbortSignal): Promise<CardRelease | null> {
  const fromCalendar = releaseFromCalendar((await readCalendarRows(t).catch(() => null)) ?? [], nowMs);
  if (fromCalendar) return fromCalendar;
  const summary = await yahooSummary(t, "calendarEvents", signal);
  const next = nextEarnings(summary, nyDate(nowMs));
  if (!next) return null;
  return { date: next.date, time: next.time, estimated: next.estimated, source: "yahoo" };
}

/** Past reactions and the days s^2 skips, from historical_events and prices_splits, none from before the listing start. */
export async function loadEvents(t: string, listing: Promise<string | null>): Promise<{ history: HistMove[]; skip: Set<string> }> {
  const db = getSupabaseAdmin();
  const [ev, sp] = await Promise.all([
    db
      .from("historical_events")
      .select("event_date, event_kind, flags, stock_return_d0")
      .eq("ticker", t)
      .order("event_date")
      .order("filed_at")
      .order("accession")
      .limit(1000),
    db.from("prices_splits").select("date").eq("ticker", t).neq("ratio", 1),
  ]);
  const listedFrom = await listing;
  if (ev.error) throw new Error(ev.error.message);
  if (sp.error) throw new Error(sp.error.message);
  // The same rows-to-inputs step as the daily lock (engine forecast/earnings-lock.ts historyInputs).
  return historyInputs(
    t,
    (ev.data ?? []) as EventRowIn[],
    ((sp.data ?? []) as Array<{ date: string }>).map((r) => r.date),
    listedFrom,
  );
}

/** The stock's closes over the last PRICE_DAYS, none before its listing start when the symbol was reused (lib/prices-api.ts). */
async function loadCloses(t: string, today: string, listing: Promise<string | null>): Promise<Array<{ date: string; close: number }>> {
  const listedFrom = await listing;
  const res = await getSupabaseAdmin().from("prices_daily").select("date, close").eq("ticker", t).gte("date", readStart(addDays(today, -PRICE_DAYS), listedFrom)!).order("date").limit(1000);
  if (res.error) throw new Error(res.error.message);
  // The same cut as the daily lock (engine forecast/earnings-lock.ts closesSinceListing).
  return closesSinceListing(((res.data ?? []) as Array<{ date: string; close: number | string }>).map((r) => ({ date: r.date, close: Number(r.close) })), listedFrom);
}

/** The card's straddle from stored rows: the latest one for this report (latestStoredStraddle), or null. Pure. */
export function cardStraddleFrom(rows: readonly StraddleStoreRow[], release: CardRelease, nowMs: number): CardStraddle | null {
  const got = latestStoredStraddle(rows, { earningsDate: release.date, nowMs });
  if (!got) return null;
  const v = got.value;
  return {
    implied: v.implied_move,
    expiry: v.expiry,
    strike: v.strike,
    callMid: v.call_mid,
    putMid: v.put_mid,
    spot: v.spot,
    session: got.session,
    asOf: v.as_of,
    ...(typeof v.t1 === "number" ? { t1: v.t1 } : {}),
    earningsDate: release.date,
    source: STRADDLE_SOURCE,
  };
}

/** options_daily rows of the last STRADDLE_DAYS with either straddle (most have none: filtered in cardStraddleFrom). */
export async function readStraddleRows(t: string, today: string): Promise<StraddleStoreRow[]> {
  const res = await getSupabaseAdmin()
    .from("options_daily")
    .select("as_of, daily:metrics->earnings_straddle_daily, scored:metrics->earnings_straddle")
    .eq("ticker", t)
    .gte("as_of", addDays(today, -STRADDLE_DAYS))
    .order("as_of", { ascending: false })
    .limit(30);
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as unknown as StraddleStoreRow[];
}

/** The card for a ticker now, or null with the reason. Data errors become "no card", never a guess. */
export async function loadEarningsMoveCard(ticker: string, nowMs: number, signal: AbortSignal): Promise<CardResult> {
  const today = nyDate(nowMs);
  const release = await loadRelease(ticker, nowMs, signal);
  const base = { ticker, nowMs, release, straddle: null, closes: [], skipDays: new Set<string>(), history: [], params: EARNINGS_MOVE_PARAMS };
  // Nothing else is read unless the report is near.
  const early = buildEarningsCard(base);
  if (!release || early.reason !== "no straddle") return early;
  // One read of the listing start (prices_listings; null when none or the table is missing) for both inputs.
  const listing = readListingStart(getSupabaseAdmin(), ticker);
  const [rows, ev, closes] = await Promise.all([readStraddleRows(ticker, today), loadEvents(ticker, listing), loadCloses(ticker, today, listing)]);
  return buildEarningsCard({ ...base, straddle: cardStraddleFrom(rows, release, nowMs), closes, skipDays: ev.skip, history: ev.history });
}

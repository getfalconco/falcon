/**
 * Live inputs for the ticker page's earnings card (lib/earnings-move.ts),
 * from the sources the backtest used:
 *
 *   next report    Yahoo's calendarEvents (desk earnings tool, nextEarnings)
 *   straddle       the latest options_daily.metrics.earnings_straddle_daily
 *                  for this report (the daily job's 15:45 New York OPRA
 *                  snapshot via Databento, stored on every session of the
 *                  10-session window before it; earnings_straddle on rows from
 *                  before that field), picked by engine earnings-straddle.ts
 *                  latestStoredStraddle as falcon_options does. None stored:
 *                  no card. Nothing is priced at request time.
 *   s^2            prices_daily closes; reaction days from historical_events
 *                  (any event_kind) and split days from prices_splits skipped
 *   naive          historical_events earnings reactions (stock_return_d0)
 *   c, w, interval packages/engine/src/forecast/earnings-move.params.json,
 *                  refreshed by research/earnings-forecast/live_params.ts
 *
 * Server only (service role reads, Yahoo's calendar).
 */

import { historyMoveOf, type HistMove, type V2LiveParams } from "../../../packages/engine/src/forecast/earnings-move.ts";
import paramsJson from "../../../packages/engine/src/forecast/earnings-move.params.json";
import { latestStoredStraddle } from "../../../packages/engine/src/options/earnings-straddle.ts";
import { addDays } from "../../../packages/engine/src/study/abnormal.ts";
import { nyDate } from "../../../packages/engine/src/study/earnings-events.ts";
import { nextEarnings } from "./desk/tools/earnings";
import { yahooSummary } from "./desk/tools/yahoo";
import { STRADDLE_SOURCE, buildEarningsCard, type CardRelease, type CardResult, type CardStraddle } from "./earnings-move";
import { getSupabaseAdmin } from "./supabase-admin";

export const EARNINGS_MOVE_PARAMS: V2LiveParams = paramsJson as V2LiveParams;

/** Calendar days of closes read for s^2 (20 returns plus skipped days and holidays). */
const PRICE_DAYS = 75;
/** Calendar days of options_daily rows read for the straddle (the 10-session window and some slack). */
const STRADDLE_DAYS = 21;

/** An options_daily row as the straddle pick reads it. */
export type StraddleStoreRow = { as_of: string; daily: unknown; scored: unknown };

type EventRow = { event_date: string; event_kind: string; flags: string[] | null; stock_return_d0: number | null };

/** The next report from Yahoo's calendar, or null. */
async function loadRelease(t: string, today: string, signal: AbortSignal): Promise<CardRelease | null> {
  const summary = await yahooSummary(t, "calendarEvents", signal).catch(() => null);
  const next = nextEarnings(summary, today);
  if (!next) return null;
  return { date: next.date, time: next.time, estimated: next.estimated };
}

/** Past reactions and the days s^2 skips, from historical_events and prices_splits. */
async function loadEvents(t: string): Promise<{ history: HistMove[]; skip: Set<string> }> {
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
  if (ev.error) throw new Error(ev.error.message);
  if (sp.error) throw new Error(sp.error.message);
  const rows = (ev.data ?? []) as EventRow[];
  const skip = new Set<string>(rows.map((r) => r.event_date));
  for (const r of (sp.data ?? []) as Array<{ date: string }>) skip.add(r.date);
  // One earnings release per reaction session, the first filed (load.ts).
  const seen = new Set<string>();
  const history: HistMove[] = [];
  for (const r of rows) {
    if (r.event_kind !== "earnings" || seen.has(r.event_date)) continue;
    seen.add(r.event_date);
    const h = historyMoveOf({ ticker: t, event_date: r.event_date, flags: r.flags, stock_return_d0: r.stock_return_d0 });
    if (h) history.push(h);
  }
  return { history, skip };
}

async function loadCloses(t: string, today: string): Promise<Array<{ date: string; close: number }>> {
  const res = await getSupabaseAdmin().from("prices_daily").select("date, close").eq("ticker", t).gte("date", addDays(today, -PRICE_DAYS)).order("date").limit(1000);
  if (res.error) throw new Error(res.error.message);
  return ((res.data ?? []) as Array<{ date: string; close: number | string }>).map((r) => ({ date: r.date, close: Number(r.close) }));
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
  const release = await loadRelease(ticker, today, signal);
  const base = { ticker, nowMs, release, straddle: null, closes: [], skipDays: new Set<string>(), history: [], params: EARNINGS_MOVE_PARAMS };
  // Nothing else is read unless the report is near.
  const early = buildEarningsCard(base);
  if (!release || early.reason !== "no straddle") return early;
  const [rows, ev, closes] = await Promise.all([readStraddleRows(ticker, today), loadEvents(ticker), loadCloses(ticker, today)]);
  return buildEarningsCard({ ...base, straddle: cardStraddleFrom(rows, release, nowMs), closes, skipDays: ev.skip, history: ev.history });
}

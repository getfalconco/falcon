/**
 * Live inputs for the ticker page's earnings card (lib/earnings-move.ts),
 * from the sources the backtest used:
 *
 *   next report    Yahoo's calendarEvents (desk earnings tool, nextEarnings)
 *   straddle       options_daily.metrics.earnings_straddle for this report
 *                  when the daily job has stored it (Databento, 15:45 of the
 *                  session before the reaction, the backtest's own input);
 *                  until then the same computation (engine earnings-straddle.ts)
 *                  on Yahoo's delayed chain, as falcon_options does
 *   s^2            prices_daily closes; reaction days from historical_events
 *                  (any event_kind) and split days from prices_splits skipped
 *   naive          historical_events earnings reactions (stock_return_d0)
 *   c, w, interval packages/engine/src/forecast/earnings-move.params.json,
 *                  refreshed by research/earnings-forecast/live_params.ts
 *
 * Server only (service role reads, Yahoo).
 */

import { historyMoveOf, type HistMove, type V2LiveParams } from "../../../packages/engine/src/forecast/earnings-move.ts";
import paramsJson from "../../../packages/engine/src/forecast/earnings-move.params.json";
import { earningsStraddle, straddleExpiry, type EarningsRelease, type StraddleRow } from "../../../packages/engine/src/options/earnings-straddle.ts";
import { addDays } from "../../../packages/engine/src/study/abnormal.ts";
import { nyDate } from "../../../packages/engine/src/study/earnings-events.ts";
import { nextEarnings } from "./desk/tools/earnings";
import { YAHOO_OPTIONS_DATASET, yahooInputs } from "./desk/tools/iv-fresh";
import { yahooOptions, yahooSummary } from "./desk/tools/yahoo";
import { CARD_WINDOW_DAYS, buildEarningsCard, quoteSession, type CardRelease, type CardResult, type CardStraddle } from "./earnings-move";
import { getSupabaseAdmin } from "./supabase-admin";

export const EARNINGS_MOVE_PARAMS: V2LiveParams = paramsJson as V2LiveParams;

/** Calendar days of closes read for s^2 (20 returns plus skipped days and holidays). */
const PRICE_DAYS = 75;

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

/** The straddle the daily job stored for this report, if any. */
async function storedStraddle(t: string, release: CardRelease, today: string): Promise<CardStraddle | null> {
  const res = await getSupabaseAdmin()
    .from("options_daily")
    .select("as_of, straddle:metrics->earnings_straddle")
    .eq("ticker", t)
    .gte("as_of", addDays(today, -CARD_WINDOW_DAYS))
    .not("metrics->earnings_straddle", "is", null)
    .order("as_of", { ascending: false })
    .limit(10);
  if (res.error) throw new Error(res.error.message);
  for (const r of (res.data ?? []) as unknown as Array<{ as_of: string; straddle: Record<string, unknown> | null }>) {
    const s = r.straddle;
    if (!s || s.earnings_date !== release.date) continue;
    const implied = Number(s.implied_move);
    const spot = Number(s.spot);
    if (!(implied > 0) || !(spot > 0) || typeof s.expiry !== "string") continue;
    return { implied, spot, expiry: s.expiry, session: r.as_of, earningsDate: release.date, source: "options_daily" };
  }
  return null;
}

/** The same straddle on Yahoo's delayed chain: the first expiry covering the reaction, the strike nearest spot. */
async function yahooStraddle(t: string, release: CardRelease, nowMs: number, signal: AbortSignal): Promise<CardStraddle | null> {
  const first = await yahooOptions(t, null, signal);
  if (!first?.expirationDates?.length) return null;
  const epochOf = new Map(first.expirationDates.map((e) => [new Date(e * 1000).toISOString().slice(0, 10), e]));
  const rel: EarningsRelease = { date: release.date, time: release.time };
  const expiry = straddleExpiry([...epochOf.keys()], rel);
  if (!expiry) return null;
  const epoch = epochOf.get(expiry)!;
  const chain = first.options?.[0]?.expirationDate === epoch ? first : await yahooOptions(t, epoch, signal);
  const inputs = chain ? yahooInputs(t, [chain], nowMs) : null;
  if (!inputs) return null;
  const rows: StraddleRow[] = inputs.definitions.map((d) => {
    const q = inputs.quotes.get(d.instrumentId);
    return { right: d.right, strike: d.strike, expiration: d.expiration, bid: q?.bid ?? null, ask: q?.ask ?? null };
  });
  const s = earningsStraddle(rows, inputs.spot, rel, { asOfMs: inputs.asOfMs, sourceMinute: "", source: YAHOO_OPTIONS_DATASET });
  if (!s) return null;
  return { implied: s.implied_move, spot: s.spot, expiry: s.expiry, session: quoteSession(inputs.asOfMs), earningsDate: release.date, source: "yahoo" };
}

/** The card for a ticker now, or null with the reason. Data errors become "no card", never a guess. */
export async function loadEarningsMoveCard(ticker: string, nowMs: number, signal: AbortSignal): Promise<CardResult> {
  const today = nyDate(nowMs);
  const release = await loadRelease(ticker, today, signal);
  const base = { ticker, nowMs, release, straddle: null, closes: [], skipDays: new Set<string>(), history: [], params: EARNINGS_MOVE_PARAMS };
  // Nothing else is read unless the report is near.
  const early = buildEarningsCard(base);
  if (!release || early.reason !== "no straddle") return early;
  const straddle = async () => (await storedStraddle(ticker, release, today)) ?? (await yahooStraddle(ticker, release, nowMs, signal));
  const [s, ev, closes] = await Promise.all([straddle(), loadEvents(ticker), loadCloses(ticker, today)]);
  return buildEarningsCard({ ...base, straddle: s, closes, skipDays: ev.skip, history: ev.history });
}

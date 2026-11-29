/**
 * The ticker page's earnings card: Falcon v2's expected move through the
 * next earnings report, its 50% range (the likely range) and 80% range and
 * the options market's event-only implied move, assembled from live inputs. The math is the backtest's own
 * (packages/engine/src/forecast/earnings-move.ts, validated in
 * research/earnings-forecast/report_v2.md); nothing here re-implements it.
 *
 *   snapshot  the session of the stored straddle: the daily options job's
 *             15:45 New York OPRA snapshot (Databento), the latest one stored
 *             for this report (options_daily.metrics.earnings_straddle_daily)
 *   T1        sessions after the snapshot up to and including the expiry
 *   s^2       daily variance of the 20 latest non-earnings returns ending at
 *             the session before the snapshot (at least 15)
 *   traders   event-only implied move (Method B; E^2 <= 0: the raw straddle)
 *   naive     median of the last 8 reaction moves before the snapshot (at least 4)
 *   expected  w (c x traders) + (1 - w) naive; 80% range x exp(qLo), x exp(qHi);
 *             50% range x exp(qLo50), x exp(qHi50)
 *
 * No card (null, with the reason) unless the report is within
 * CARD_WINDOW_SESSIONS NYSE sessions, its date is confirmed, its reaction has
 * not started, and every input is there (no stored straddle: no card). Pure:
 * the instant is a parameter.
 */

import { dailyVariance, eventImpliedB, naiveMove, sessionsTo, totalVar, v2Forecast, type V2LiveParams } from "../../../packages/engine/src/forecast/earnings-move.ts";
import { UPCOMING_SESSIONS, releaseSessions, sessionAfter, type EarningsTime } from "../../../packages/engine/src/options/earnings-straddle.ts";
import { addDays, isNyseSession, nyInstantMs } from "../../../packages/engine/src/study/abnormal.ts";
import { nyDate, prevSession } from "../../../packages/engine/src/study/earnings-events.ts";

/** NYSE sessions after today the card looks for a report in (the daily job's display window, earnings-straddle.ts). */
export const CARD_WINDOW_SESSIONS = UPCOMING_SESSIONS;
/** Where the straddle comes from, as the card and its API say it. */
export const STRADDLE_SOURCE = "OPRA via Databento";
/** The price series must reach within this many calendar days of the variance window's last session. */
const PRICE_STALE_DAYS = 7;
const DAY_MS = 86_400_000;
const OPEN_MIN = 9 * 60 + 30;

export type CardRelease = { date: string; time: EarningsTime; estimated: boolean };

export type CardStraddle = {
  /** (call mid + put mid) / spot. */
  implied: number;
  expiry: string;
  strike: number;
  callMid: number;
  putMid: number;
  spot: number;
  /** The session the quote belongs to. */
  session: string;
  /** The snapshot instant (ISO), 15:45 New York (12:45 on early-close days). */
  asOf: string;
  /** Sessions after the snapshot up to and including the expiry, as stored (computed when missing). */
  t1?: number;
  /** The release date the straddle was priced for. */
  earningsDate: string;
  source: typeof STRADDLE_SOURCE;
};

export type CardInputs = {
  ticker: string;
  nowMs: number;
  release: CardRelease | null;
  straddle: CardStraddle | null;
  /** The stock's daily closes, oldest first (prices_daily). */
  closes: ReadonlyArray<{ date: string; close: number }>;
  /** Reaction days (any Item 2.02 release) and split days, left out of s^2. */
  skipDays: ReadonlySet<string>;
  /** Past earnings reaction moves (absolute), oldest first. */
  history: ReadonlyArray<{ eventDate: string; move: number }>;
  params: V2LiveParams | null;
};

export type EarningsMoveCard = {
  ticker: string;
  date: string;
  time: EarningsTime;
  daysAway: number;
  /** "Thursday, after the close". */
  when: string;
  /** Fractions of spot. low / high: the 80% range (the track's light band); low50 / high50: the 50% range (the likely range). */
  expected: number;
  low: number;
  high: number;
  low50: number;
  high50: number;
  traders: number;
  /** The track's right end (a round percent above the 80% range and the traders' number). */
  trackMax: number;
  /** As shown: whole percents (movePct). low / high are the 50% range. */
  text: { expected: string; low: string; high: string; traders: string; trackMax: string; optionsAsOf: string };
  /** The raw inputs, for checking by hand. */
  inputs: {
    snapshot: string;
    /** The snapshot instant (ISO). */
    optionsAsOf: string;
    source: CardStraddle["source"];
    expiry: string;
    strike: number;
    callMid: number;
    putMid: number;
    t1: number;
    spot: number;
    straddle: number;
    v1: number;
    s2: number;
    s2Returns: number;
    e2: number;
    fallback: boolean;
    naive: number;
    naiveN: number;
    c: number;
    w: number;
    qLo: number;
    qHi: number;
    qLo50: number;
    qHi50: number;
    paramsAsOf: string;
  };
};

export type CardResult = { card: EarningsMoveCard | null; reason: string | null };

/** A move as text: a whole percent, "<1%" when it rounds to 0. Pure. */
export function movePct(x: number): string {
  const pct = Math.round(x * 100);
  return pct === 0 ? "<1%" : `${pct}%`;
}

/** The track's right end: 20% headroom over the largest value, rounded up to 2, 5 or 10 points (at least 4%). Pure. */
export function trackMaxOf(...xs: number[]): number {
  const m = Math.max(...xs.filter((x) => Number.isFinite(x)), 0) * 100 * 1.2;
  const step = m <= 20 ? 2 : m <= 50 ? 5 : 10;
  return Math.max(4, Math.ceil(m / step) * step) / 100;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const TIME_TEXT: Record<EarningsTime, string> = { before_open: "before the open", after_close: "after the close", during: "during the session", unknown: "time not confirmed" };

/** "Today, after the close", "Tomorrow, before the open", "Thursday, ...", from a week out "Wednesday, Dec 9, ...". Pure. */
export function whenText(date: string, time: EarningsTime, daysAway: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  const day = daysAway === 0 ? "Today" : daysAway === 1 ? "Tomorrow" : daysAway < 7 ? WEEKDAY.format(d) : `${WEEKDAY.format(d)}, ${MONTH_DAY.format(d)}`;
  return `${day}, ${TIME_TEXT[time]}`;
}

/** The session a quote taken at `ms` belongs to: that day's once it has opened, else the latest one before. Pure. */
export function quoteSession(ms: number): string {
  const d = nyDate(ms);
  return isNyseSession(d) && ms >= nyInstantMs(d, OPEN_MIN) ? d : prevSession(d);
}

const AS_OF = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

/** "Options as of Nov 25, 3:45 PM ET" from the snapshot instant; "" when it does not parse. Pure. */
export function optionsAsOfText(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? `Options as of ${AS_OF.format(ms)} ET` : "";
}

const none = (reason: string): CardResult => ({ card: null, reason });

/** The card from live inputs, or null with the reason. Pure. */
export function buildEarningsCard(i: CardInputs): CardResult {
  const r = i.release;
  if (!r) return none("no upcoming earnings date");
  const today = nyDate(i.nowMs);
  const daysAway = Math.round((Date.parse(`${r.date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY_MS);
  if (daysAway < 0 || r.date > sessionAfter(today, CARD_WINDOW_SESSIONS)) return none(`earnings ${r.date} are not within ${CARD_WINDOW_SESSIONS} trading days`);
  if (r.estimated) return none("the earnings date is an estimate");
  const { reactEarliest, reactLatest, snapshotSession } = releaseSessions(r);
  if (i.nowMs >= nyInstantMs(reactEarliest, OPEN_MIN)) return none("the reaction session has started");
  const s = i.straddle;
  if (!s || !(s.implied > 0) || !(s.spot > 0)) return none("no straddle");
  if (s.earningsDate !== r.date || s.expiry < reactLatest || s.session > snapshotSession) return none("the straddle does not cover this report");
  const p = i.params;
  if (!p) return none("no fitted parameters");

  const t1 = Math.max(1, s.t1 !== undefined && Number.isInteger(s.t1) && s.t1 > 0 ? s.t1 : sessionsTo(s.session, s.expiry));
  const lastSession = prevSession(s.session);
  const dv = dailyVariance(i.closes, prevSession, lastSession, i.skipDays);
  const newest = [...i.closes].reverse().find((c) => c.date <= lastSession)?.date ?? null;
  if (!dv || !newest || newest < addDays(lastSession, -PRICE_STALE_DAYS)) return none("not enough recent daily prices");
  const ie = eventImpliedB(s.implied, t1, dv.s2);
  const nv = naiveMove(i.history, s.session);
  if (nv.naive === null || !(nv.naive > 0)) return none(`only ${nv.n} past earnings reactions`);
  const f = v2Forecast(ie.move, nv.naive, p);
  if (!(f.v2 > 0)) return none("no forecast");
  const trackMax = trackMaxOf(f.hi, ie.move, f.v2);
  return {
    card: {
      ticker: i.ticker,
      date: r.date,
      time: r.time,
      daysAway,
      when: whenText(r.date, r.time, daysAway),
      expected: f.v2,
      low: f.lo,
      high: f.hi,
      low50: f.lo50,
      high50: f.hi50,
      traders: ie.move,
      trackMax,
      text: { expected: movePct(f.v2), low: movePct(f.lo50), high: movePct(f.hi50), traders: movePct(ie.move), trackMax: `${Math.round(trackMax * 100)}%`, optionsAsOf: optionsAsOfText(s.asOf) },
      inputs: {
        snapshot: s.session,
        optionsAsOf: s.asOf,
        source: s.source,
        expiry: s.expiry,
        strike: s.strike,
        callMid: s.callMid,
        putMid: s.putMid,
        t1,
        spot: s.spot,
        straddle: s.implied,
        v1: totalVar(s.implied),
        s2: dv.s2,
        s2Returns: dv.n,
        e2: ie.e2,
        fallback: ie.fallback,
        naive: nv.naive,
        naiveN: nv.n,
        c: p.c,
        w: p.w,
        qLo: p.qLo,
        qHi: p.qHi,
        qLo50: p.qLo50,
        qHi50: p.qHi50,
        paramsAsOf: p.asOf,
      },
    },
    reason: null,
  };
}

/**
 * News processing scores v1: the outcome of one claim or hypothesis of a
 * processed story (public.news_claims) once its window has closed, for the
 * engine CLI news-score (src/cli/news-score.ts) and the table
 * public.news_claim_scores (migration 20261212_news_claim_scores.sql).
 *
 *   - Anchor: the processing time (news_claims.starts_after). A story
 *     processed more than FOLLOW_UP_HOURS after its event is scored from the
 *     original event time instead (a follow-up's stored original time, or
 *     the earliest event time Process measured from), and is
 *     excluded (original_time_unknown) when that time is unknown.
 *   - Window: windowSessions NYSE sessions from the first regular open
 *     strictly after the anchor (holidays and half days from the NYSE
 *     calendar in study/abnormal.ts).
 *   - Return: the entry session's open to the exit session's close,
 *     unadjusted prices_daily bars for the stock and its SPDR sector ETF. A
 *     split of either inside the window excludes the score (split_in_window)
 *     rather than adjusting it.
 *   - Hit: the abnormal return (stock minus ETF) has the claimed sign; zero
 *     is a miss.
 *   - Missing bars: never written while they could still arrive. A gap is
 *     judged only once GRACE_SESSIONS more sessions have closed, and only on
 *     sessions where prices_daily holds the market (`marketDays`); a session
 *     the whole store lacks is a data gap and is retried.
 *
 * Pure: no I/O, no clock. No model is involved in any number here.
 */

import { addDays, entryIndex, nyseSessions } from "../study/abnormal.ts";
import type { DayBar, Listing, Split } from "./store.ts";

export const SCORE_METHOD_VERSION = "news-score-v1";
export const SCORE_PRICE_SOURCE = "prices_daily EQUS.SUMMARY unadjusted (stock and ETF); splits in window excluded";
/** A story processed later than this after its event is scored from the original event time. */
export const FOLLOW_UP_HOURS = 24;
/** Sessions that must close after the exit before a missing bar is written as missing. */
export const GRACE_SESSIONS = 3;

export type ScoreStatus = "ok" | "no_prices" | "missing_price" | "halted" | "delisted" | "listing_cut" | "split_in_window" | "no_etf_prices" | "original_time_unknown";

export type Anchor = { kind: "processing" | "original_event"; at: string } | { kind: "unknown"; at: null };

/** What a processing result stores about time (news_processing.result). */
export type TimeFacts = {
  /** news_claims.starts_after (the processing time). */
  startsAfter: string;
  /** result.processedAt. */
  processedAt?: string | null;
  /** result.market.measuredFrom: the earliest event time Process used. */
  measuredFrom?: string | null;
  /** result.story.eventAt. */
  eventAt?: string | null;
  /** result.followUp.at (a follow-up's original event, from step zero). */
  followUpAt?: string | null;
};

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** A story's recorded time correction (news_time_corrections): its stored time and the corrected one. */
export type TimeCorrection = { storedAt: string; correctedAt: string };

/**
 * The time facts measured from the corrected time: each of measuredFrom,
 * eventAt and followUpAt that is the story's stored time (the same instant)
 * becomes the corrected time; the rest stay. The processing time is never a
 * story time and stays. Pure.
 */
export function correctTimes(t: TimeFacts, c: TimeCorrection | null | undefined): TimeFacts {
  if (!c) return t;
  const stored = ms(c.storedAt);
  if (!Number.isFinite(stored)) return t;
  const fix = (x: string | null | undefined) => (x && ms(x) === stored ? c.correctedAt : x);
  return { ...t, measuredFrom: fix(t.measuredFrom), eventAt: fix(t.eventAt), followUpAt: fix(t.followUpAt) };
}

/**
 * The window's anchor. Processing time, unless the story came more than
 * FOLLOW_UP_HOURS after its event: then the original event time, or unknown.
 * Pure.
 */
export function anchorOf(t: TimeFacts): Anchor {
  const processed = Number.isFinite(ms(t.processedAt)) ? ms(t.processedAt) : ms(t.startsAfter);
  // The earliest stored time of the event itself.
  // (step zero's originalAt alone is not used: a story with new developments is news in its own right.)
  const known = [t.followUpAt, t.measuredFrom, t.eventAt].filter((x): x is string => !!x && Number.isFinite(ms(x)) && ms(x) <= processed);
  if (!known.length) return Number.isFinite(ms(t.measuredFrom)) || Number.isFinite(ms(t.eventAt)) ? { kind: "processing", at: t.startsAfter } : { kind: "unknown", at: null };
  const earliest = known.sort((a, b) => ms(a) - ms(b))[0]!;
  if (processed - ms(earliest) <= FOLLOW_UP_HOURS * 3_600_000) return { kind: "processing", at: t.startsAfter };
  const original = [t.followUpAt, t.measuredFrom].find((x): x is string => !!x && Number.isFinite(ms(x)));
  return original ? { kind: "original_event", at: original } : { kind: "unknown", at: null };
}

/** Entry and exit sessions of `n` sessions from the first open strictly after `atIso` (no limit on the calendar). Pure. */
export function windowOf(atIso: string, n: number): { entry: string; exit: string; sessions: string[] } | null {
  const at = ms(atIso);
  if (!Number.isFinite(at) || n < 1) return null;
  const from = new Date(at).toISOString().slice(0, 10);
  const sessions = nyseSessions(addDays(from, -1), addDays(from, 20 + n * 3));
  const i = entryIndex(sessions, at);
  if (i === null || !sessions[i + n - 1]) return null;
  const win = sessions.slice(i, i + n);
  return { entry: win[0]!, exit: win[win.length - 1]!, sessions: win };
}

/** Sessions strictly after `exit` up to and including `lastDate`. Pure. */
export function sessionsAfter(exit: string, lastDate: string): number {
  return lastDate > exit ? nyseSessions(addDays(exit, 1), lastDate).length : 0;
}

export type ScoreInput = {
  ticker: string;
  etf: string;
  direction: "positive" | "negative";
  windowSessions: number;
  anchor: Anchor;
  /** The latest date in prices_daily. */
  lastDate: string;
  /** Dates on which prices_daily holds the market (most of the universe). */
  marketDays: ReadonlySet<string>;
  /** The stock's bars from the entry session through lastDate (empty map: none in that span). */
  stock: ReadonlyMap<string, DayBar>;
  /** Whether the ticker has any row in prices_daily at all. */
  everPriced: boolean;
  etfBars: ReadonlyMap<string, DayBar>;
  splits: readonly Split[];
  listings: readonly Listing[];
};

export type ScoreRow = {
  anchor: Anchor["kind"];
  anchorAt: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  stockReturn: number | null;
  etfReturn: number | null;
  abnormalReturn: number | null;
  hit: boolean | null;
  status: ScoreStatus;
  reason: string | null;
};

export type ScoreResult = { kind: "pending"; reason: string } | { kind: "row"; row: ScoreRow };

const good = (b: DayBar | undefined): b is DayBar => !!b && b.open > 0 && b.close > 0;

/** Buy-and-hold from the entry's open to the exit's close, or null when a bar is missing. Pure. */
export function holdReturn(bars: ReadonlyMap<string, DayBar>, entry: string, exit: string): number | null {
  const a = bars.get(entry);
  const b = bars.get(exit);
  return good(a) && good(b) ? b.close / a.open - 1 : null;
}

/** Whether the abnormal return has the claimed sign (zero: a miss). Pure. */
export function isHit(abnormal: number, direction: "positive" | "negative"): boolean {
  return direction === "positive" ? abnormal > 0 : abnormal < 0;
}

/** The score of one claim, or pending while its window is open or a bar may still arrive. Pure. */
export function scoreClaimWindow(x: ScoreInput): ScoreResult {
  const row = (r: Partial<ScoreRow> & { status: ScoreStatus }): ScoreResult => ({
    kind: "row",
    row: { anchor: x.anchor.kind, anchorAt: x.anchor.at, windowStart: null, windowEnd: null, stockReturn: null, etfReturn: null, abnormalReturn: null, hit: null, reason: null, ...r },
  });
  if (x.anchor.kind === "unknown") return row({ status: "original_time_unknown", reason: "The story came more than 24 hours after its event and the original event time is not stored." });
  const w = windowOf(x.anchor.at, x.windowSessions);
  if (!w) return { kind: "pending", reason: "no window" };
  if (w.exit > x.lastDate) return { kind: "pending", reason: `window open until ${w.exit} (prices through ${x.lastDate})` };
  const span = { windowStart: w.entry, windowEnd: w.exit };
  // A session in the window the store lacks for the whole market: a data gap, retried.
  const gaps = w.sessions.filter((d) => !x.marketDays.has(d));
  if (gaps.length) return { kind: "pending", reason: `prices_daily has no market data on ${gaps.join(", ")}` };

  const cut = x.listings.find((l) => l.ticker === x.ticker && l.status === "cut" && w.entry < l.listedFrom);
  if (cut) return row({ ...span, status: "listing_cut", reason: `The ticker's current listing starts ${cut.listedFrom}, after the window starts.` });
  const splits = x.splits.filter((s) => (s.ticker === x.ticker || s.ticker === x.etf) && s.date > w.entry && s.date <= w.exit);
  if (splits.length) return row({ ...span, status: "split_in_window", reason: `Split inside the window: ${splits.map((s) => `${s.ticker} ${s.date} x${s.ratio}`).join(", ")}.` });
  if (!x.everPriced) return row({ ...span, status: "no_prices", reason: "The ticker is not in prices_daily (outside Falcon's price universe)." });

  const late = sessionsAfter(w.exit, x.lastDate) < GRACE_SESSIONS;
  const missing = w.sessions.filter((d) => !good(x.stock.get(d)));
  if (missing.length) {
    if (late) return { kind: "pending", reason: `no stock bar on ${missing.join(", ")} yet; waiting ${GRACE_SESSIONS} sessions for late bars` };
    const lastMissing = missing[missing.length - 1]!;
    const resumed = [...x.stock.keys()].filter((d) => d > lastMissing && d <= x.lastDate && good(x.stock.get(d))).sort()[0];
    // No bar after the gap through the latest date: it stopped trading.
    if (!resumed) return row({ ...span, status: "delisted", reason: `No bar from ${missing[0]} through ${x.lastDate} (stopped trading inside the window).` });
    // Only the first sessions are missing: it started trading inside the window.
    if (missing.every((d, i) => d === w.sessions[i])) return row({ ...span, status: "missing_price", reason: `No bar on the entry session ${w.entry}; its first bar is ${w.sessions[missing.length] ?? resumed} (listed later?).` });
    return row({ ...span, status: "halted", reason: `No bar on ${missing.join(", ")} while the market traded; trading resumed ${resumed}.` });
  }
  const stock = holdReturn(x.stock, w.entry, w.exit)!;
  const etf = holdReturn(x.etfBars, w.entry, w.exit);
  if (etf === null) {
    if (late) return { kind: "pending", reason: `no ${x.etf} bar on ${w.entry} or ${w.exit} yet` };
    return row({ ...span, stockReturn: stock, status: "no_etf_prices", reason: `No ${x.etf} bar on ${w.entry} or ${w.exit} in prices_daily.` });
  }
  const abnormal = stock - etf;
  return row({ ...span, stockReturn: stock, etfReturn: etf, abnormalReturn: abnormal, hit: isHit(abnormal, x.direction), status: "ok" });
}

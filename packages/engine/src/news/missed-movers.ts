/**
 * Classifier audit: stories labeled "low" or "mid" whose primary or linked
 * stocks then had a large abnormal move on the reaction session
 * (scripts/classifier-missed-movers.ts writes
 * research/classifier/missed-movers.md). Pure: no I/O, no clock, no model.
 *
 *   - Story time: the stored measure time with the recorded corrections
 *     (public.news_story_times when it exists). Until then Finnhub's
 *     Benzinga times, stored 4 hours early, get the same correction here
 *     (benzingaCorrected: as migration 20261217_news_time_corrections.sql).
 *   - Reaction session: the first NYSE session whose close comes after the
 *     story time (impact-rule.ts reactionDayOf, the impact rule's own).
 *   - Abnormal return (AR) of a session: the stock's close over the
 *     previous session's close, minus the same for its SPDR sector ETF (SPY
 *     when the sector is unknown), unadjusted prices_daily closes. A session
 *     is no sample when a close is missing, or when the stock or the ETF
 *     split on it (prices_splits).
 *   - Large: |AR| on the reaction session strictly above the 95th
 *     percentile of the stock's own daily |AR| over the TRAILING_SESSIONS
 *     NYSE sessions before the reaction session (all closed before the
 *     story: point in time), needing MIN_HISTORY samples; otherwise
 *     insufficient history. Percentile: linear interpolation between order
 *     statistics (Hyndman and Fan type 7, as numpy and percentile_cont).
 *   - Sigma: AR over the sample standard deviation of the same trailing ARs.
 */

import { reactionDayOf } from "./impact-rule.ts";

export const MISSED_MOVERS_METHOD = "missed-movers-v1";
export const TRAILING_SESSIONS = 250;
export const MIN_HISTORY = 120;
export const PERCENTILE = 0.95;
/** Finnhub's Benzinga times are this much early (apps/web/lib/news/store.ts BENZINGA_DATETIME_LAG_S). */
export const BENZINGA_LAG_MS = 4 * 3_600_000;

export { reactionDayOf };

export type StoredTimes = { kind: string; source: string | null; eventAt: string; eventAtBasis: string | null; publishedAt: string; ingestedAt: string | null };

/**
 * A story's measure time with the Benzinga correction, while
 * public.news_story_times is not in the database: a news story whose source
 * is Benzinga gets 4 hours on its publish time (and on its event time when
 * that is the publish time); the measure time is the earlier of the two.
 * Only rows stored before the ingestion fix are early: a row ingested less
 * than 4 hours after its stored time is taken as already corrected (no
 * Benzinga row stored before the fix was ingested sooner than 4.1 hours
 * after its stored time). Pure.
 */
export function benzingaCorrected(s: StoredTimes): { measureAt: string; corrected: boolean } {
  const ev = Date.parse(s.eventAt);
  const pub = Date.parse(s.publishedAt);
  const ingested = s.ingestedAt ? Date.parse(s.ingestedAt) : NaN;
  const early = s.kind === "news" && s.source === "Benzinga" && !(Number.isFinite(ingested) && ingested - pub < BENZINGA_LAG_MS);
  if (!early) return { measureAt: new Date(Math.min(ev, pub)).toISOString(), corrected: false };
  const pub2 = pub + BENZINGA_LAG_MS;
  const ev2 = s.eventAtBasis === "published_at" ? ev + BENZINGA_LAG_MS : ev;
  return { measureAt: new Date(Math.min(ev2, pub2)).toISOString(), corrected: true };
}

/** The q-quantile of ascending `sorted` (type 7: linear between order statistics). Pure. */
export function quantile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length || !(q >= 0 && q <= 1)) return null;
  const h = (sorted.length - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return sorted[lo]! + (h - lo) * (sorted[hi]! - sorted[lo]!);
}

/** Closes by date (YYYY-MM-DD), split dates, for one ticker. */
export type Series = { close: ReadonlyMap<string, number>; splits: ReadonlySet<string> };

/** AR of session `sessions[i]`: stock close-to-close minus ETF close-to-close, or null (a close missing or not positive, or a split on that session). Pure. */
export function sessionAbnormal(stock: Series, etf: Series, sessions: readonly string[], i: number): number | null {
  const a = sessions[i - 1];
  const b = sessions[i];
  if (i < 1 || !a || !b) return null;
  if (stock.splits.has(b) || etf.splits.has(b)) return null;
  const [sa, sb, ea, eb] = [stock.close.get(a), stock.close.get(b), etf.close.get(a), etf.close.get(b)];
  if (!(sa! > 0 && sb! > 0 && ea! > 0 && eb! > 0)) return null;
  return sb! / sa! - (eb! / ea!);
}

export type MoveStatus = "ok" | "insufficient_history" | "no_price" | "split" | "pending";

export type Move = {
  status: MoveStatus;
  ar: number | null;
  /** The 95th percentile of the trailing |AR| (null without enough history). */
  threshold: number | null;
  /** AR over the trailing AR's standard deviation. */
  sigma: number | null;
  /** Trailing samples used. */
  n: number;
  /** Share of the trailing |AR| strictly below this |AR| (null without enough history). */
  rank: number | null;
  large: boolean;
};

/**
 * The reaction-session move of one stock and whether it is large, against
 * its own trailing distribution (only sessions before `day`). `sessions`
 * must hold at least TRAILING_SESSIONS + 1 sessions before `day`, and
 * `lastDate` is the latest date prices_daily holds. Pure.
 */
export function reactionMove(stock: Series, etf: Series, sessions: readonly string[], day: string, lastDate: string, opts: { trailing?: number; minHistory?: number; percentile?: number } = {}): Move {
  const trailing = opts.trailing ?? TRAILING_SESSIONS;
  const minHistory = opts.minHistory ?? MIN_HISTORY;
  const none = (status: MoveStatus, ar: number | null = null, n = 0): Move => ({ status, ar, threshold: null, sigma: null, n, rank: null, large: false });
  if (day > lastDate) return none("pending");
  const i = sessions.indexOf(day);
  if (i < 0) return none("no_price");
  if (stock.splits.has(day) || etf.splits.has(day)) return none("split");
  const ar = sessionAbnormal(stock, etf, sessions, i);
  if (ar === null) return none("no_price");
  const xs: number[] = [];
  for (let k = Math.max(1, i - trailing); k < i; k++) {
    const v = sessionAbnormal(stock, etf, sessions, k);
    if (v !== null) xs.push(v);
  }
  if (xs.length < minHistory) return none("insufficient_history", ar, xs.length);
  const abs = xs.map(Math.abs).sort((a, b) => a - b);
  const threshold = quantile(abs, opts.percentile ?? PERCENTILE)!;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
  return { status: "ok", ar, threshold, sigma: sd > 0 ? ar / sd : null, n: xs.length, rank: abs.filter((x) => x < Math.abs(ar)).length / abs.length, large: Math.abs(ar) > threshold };
}

/** A rule's result against the audit list: stories promoted, of those the missed movers caught, precision and recall. Pure. */
export function ruleScore(promoted: ReadonlySet<string>, evaluable: ReadonlySet<string>, missed: ReadonlySet<string>, days: number): { promoted: number; perDay: number; evaluable: number; hits: number; extraPerDay: number; precision: number | null; recall: number | null } {
  let hits = 0;
  let ev = 0;
  for (const id of promoted) {
    if (evaluable.has(id)) ev++;
    if (missed.has(id)) hits++;
  }
  return {
    promoted: promoted.size,
    perDay: days ? promoted.size / days : 0,
    evaluable: ev,
    hits,
    extraPerDay: days ? (promoted.size - hits) / days : 0,
    precision: ev ? hits / ev : null,
    recall: missed.size ? hits / missed.size : null,
  };
}

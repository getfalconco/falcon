/**
 * The rows the options collector returns: one per ticker and session.
 *
 *   { ticker, date, metrics, skip }
 *
 * `metrics` (StoredMetrics, below) holds the summary block (`block`, with
 * `ivPct`), the numbers cards.ts needs to rebuild the block for any window
 * (`raw`, the term structure trimmed), and the IV percentile against the
 * ticker's own earlier rows. A row with `skip` set says why a chain was
 * unusable that session (no options listed, no quotes, poor chain). Its
 * metrics are null, or only the straddles (SkipMetrics: a chain too thin for
 * the block can still have the nearest-strike straddle): `earnings_straddle`
 * on the session before an earnings reaction, `earnings_straddle_daily` on
 * every session of the window before one.
 *
 * Nothing is stored. Rows of earlier runs come in as `previous`: a ticker
 * and session found there is not bought again, and its IV counts toward the
 * percentile, which needs MIN_IV_DAYS earlier sessions of a ticker.
 */

import { addDays } from "../../shared/abnormal.ts";
import type { DailyStraddle, EarningsStraddle } from "../../shared/earnings-straddle.ts";
import { optionsBlock, type TickerOptions } from "./cards.ts";
import type { KnownEntry } from "./chains.ts";
import type { OptionsBlock } from "./types.ts";

/** Earlier sessions needed before an IV percentile is given. */
export const MIN_IV_DAYS = 20;
/** Calendar days of earlier rows the IV percentile reads. */
export const IV_LOOKBACK_DAYS = 92;
/** Term points kept: every expiry up to this many days, plus the first one past it (covers any window up to 60 sessions). */
export const TERM_KEEP_DAYS = 120;

export type StoredRaw = {
  asOf: string;
  spot: number;
  spotSource: TickerOptions["spotSource"];
  /** ATM IV 30 days, fraction. */
  iv: number;
  skew: number | null;
  cp: number | null;
  beta: number | null;
  vix: number | null;
  /** [expiration, days, ATM IV fraction]. */
  term: Array<[string, number, number]>;
};

export type StoredMetrics = {
  v: 1;
  block: OptionsBlock;
  raw: StoredRaw;
  /** Percentile (0-100) of today's ATM IV among this ticker's stored days; null under MIN_IV_DAYS days. */
  ivPct: number | null;
  /** Stored days the percentile was taken over. */
  ivDays: number;
  /** On the session before an earnings reaction only: the ATM straddle (earnings-straddle.ts). */
  earnings_straddle?: EarningsStraddle;
  /**
   * On every session of the UPCOMING_SESSIONS window before a release: the same straddle with its session and T1
   * (earnings-straddle.ts DailyStraddle), for display only. Never scored.
   */
  earnings_straddle_daily?: DailyStraddle;
};

/** The metrics of a skip row: only the straddles, when the thin chain had them. */
export type SkipMetrics = { earnings_straddle?: EarningsStraddle; earnings_straddle_daily?: DailyStraddle };

type Straddles = { earningsStraddle?: EarningsStraddle; earningsStraddleDaily?: DailyStraddle };

/** The straddle fields of a stored metrics object as entry fields, only those present. Pure. */
function straddlesOf(m: { earnings_straddle?: EarningsStraddle; earnings_straddle_daily?: DailyStraddle } | null | undefined): Straddles {
  return {
    ...(m?.earnings_straddle ? { earningsStraddle: m.earnings_straddle } : {}),
    ...(m?.earnings_straddle_daily ? { earningsStraddleDaily: m.earnings_straddle_daily } : {}),
  };
}

/** A stored row back as a known entry: a record, or a skip (with its straddle when it kept one). Pure. */
export function knownFromRow(ticker: string, date: string, metrics: StoredMetrics | SkipMetrics | null, skip: string | null): KnownEntry {
  if (skip !== null || !metrics || !("raw" in metrics) || !metrics.raw) {
    return { skip: skip ?? "unusable", ...straddlesOf(metrics) };
  }
  return fromMetrics(ticker, date, metrics);
}

/** What a skip entry stores in metrics: its straddles, or nothing. Pure. */
export function skipMetrics(e: { skip: string } & Straddles): SkipMetrics | null {
  if (!e.earningsStraddle && !e.earningsStraddleDaily) return null;
  return { ...(e.earningsStraddle ? { earnings_straddle: e.earningsStraddle } : {}), ...(e.earningsStraddleDaily ? { earnings_straddle_daily: e.earningsStraddleDaily } : {}) };
}

const r4 = (x: number | null) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);

/** Expiries up to TERM_KEEP_DAYS, plus the first one past it. Pure. */
export function trimTerm<T extends { days: number }>(term: readonly T[]): T[] {
  const out: T[] = [];
  for (const p of term) {
    out.push(p);
    if (p.days > TERM_KEEP_DAYS) break;
  }
  return out;
}

/**
 * Percentile rank (0-100, rounded) of `x` among `history` (ties count half);
 * null with fewer than MIN_IV_DAYS values. Pure.
 */
export function ivPercentile(history: readonly number[], x: number): number | null {
  const h = history.filter((v) => Number.isFinite(v) && v > 0);
  if (h.length < MIN_IV_DAYS || !Number.isFinite(x)) return null;
  let below = 0;
  let equal = 0;
  for (const v of h) {
    if (v < x) below++;
    else if (v === x) equal++;
  }
  return Math.round((100 * (below + equal / 2)) / h.length);
}

/** The stored metrics of a record, with its IV percentile against `ivHistory` (earlier sessions' ATM IV, fractions). Pure. */
export function toMetrics(t: TickerOptions, ivHistory: readonly number[] = []): StoredMetrics {
  const ivPct = ivPercentile(ivHistory, t.atmIv30);
  const block = optionsBlock(t);
  if (ivPct !== null) block.ivPct = ivPct;
  return {
    v: 1,
    block,
    raw: {
      asOf: t.asOf,
      spot: Math.round(t.spot * 1e4) / 1e4,
      spotSource: t.spotSource,
      iv: r4(t.atmIv30)!,
      skew: r4(t.skew),
      cp: r4(t.cpSpread),
      beta: r4(t.beta),
      vix: r4(t.vix),
      term: trimTerm(t.term).map((p) => [p.expiration, p.days, p.iv]),
    },
    ivPct,
    ivDays: ivHistory.length,
    ...(t.earningsStraddle ? { earnings_straddle: t.earningsStraddle } : {}),
    ...(t.earningsStraddleDaily ? { earnings_straddle_daily: t.earningsStraddleDaily } : {}),
  };
}

/** The record back from a stored row (what cards.ts builds blocks from). Pure. */
export function fromMetrics(ticker: string, date: string, m: StoredMetrics): TickerOptions {
  const r = m.raw;
  return {
    ticker,
    date,
    asOf: r.asOf,
    spot: r.spot,
    spotSource: r.spotSource,
    atmIv30: r.iv,
    skew: r.skew,
    cpSpread: r.cp,
    beta: r.beta,
    vix: r.vix,
    term: r.term.map(([expiration, days, iv]) => ({ expiration, days, iv })),
    ...(m.ivPct !== null && m.ivPct !== undefined ? { ivPct: m.ivPct } : {}),
    ...straddlesOf(m),
  };
}

/** One ticker at one session. */
export type OptionsRow = { ticker: string; date: string; metrics: StoredMetrics | SkipMetrics | null; skip: string | null };

/** The rows of a run in memory: what earlier runs bought (`previous`) and what this one adds. */
export class OptionsRows {
  private rows = new Map<string, Map<string, OptionsRow>>();

  constructor(previous: Iterable<OptionsRow> = []) {
    for (const r of previous) this.put(r);
  }

  private put(r: OptionsRow): void {
    const by = this.rows.get(r.ticker) ?? new Map<string, OptionsRow>();
    by.set(r.date, r);
    this.rows.set(r.ticker, by);
  }

  /** What is already there for these tickers at a session. */
  known(date: string, tickers: readonly string[]): Map<string, KnownEntry> {
    const out = new Map<string, KnownEntry>();
    for (const t of tickers) {
      const r = this.rows.get(t)?.get(date);
      if (r) out.set(t, knownFromRow(t, date, r.metrics, r.skip));
    }
    return out;
  }

  /** ATM IVs of a ticker's sessions in the IV_LOOKBACK_DAYS before `date`. */
  private ivHistory(ticker: string, date: string): number[] {
    const from = addDays(date, -IV_LOOKBACK_DAYS);
    return [...(this.rows.get(ticker)?.values() ?? [])].flatMap((r) => (r.date >= from && r.date < date && r.skip === null && r.metrics && "raw" in r.metrics ? [r.metrics.raw.iv] : []));
  }

  /** Adds a batch priced for `date` and returns it as rows. */
  add(date: string, entries: ReadonlyMap<string, KnownEntry>): OptionsRow[] {
    return [...entries].map(([ticker, e]) => {
      const row: OptionsRow = "skip" in e ? { ticker, date, metrics: skipMetrics(e), skip: e.skip } : { ticker, date, metrics: toMetrics(e, this.ivHistory(ticker, date)), skip: null };
      this.put(row);
      return row;
    });
  }
}

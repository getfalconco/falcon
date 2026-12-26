/**
 * Yahoo Finance history: adjusted daily bars and past earnings.
 *
 * Prices: the v8 chart API, daily bars. Yahoo's open/high/low/close are split
 * adjusted only; `adjclose` is also dividend adjusted. Each bar is scaled by
 * adjclose / close so all four prices share the dividend-adjusted basis.
 *
 * Earnings: parsers for Yahoo's earnings calendar archive (the
 * `visualization` endpoint behind finance.yahoo.com/calendar/earnings), which
 * has EPS estimate, actual and release time back to about 2000.
 *
 * Yahoo only serves symbols that trade today; delisted names return nothing.
 */

import { BROWSER_USER_AGENT } from "./http.ts";
import { yahooFetcher, type PoliteFetcher } from "./polite-fetch.ts";

/** One daily bar, split- and dividend-adjusted (all four prices on the same basis). */
export type Bar = {
  /** Exchange-local trading date, YYYY-MM-DD. */
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Optional: the close as it printed that day (no split or dividend adjustment). */
  rawClose?: number;
  /** Optional: dollars traded that day (close x volume on the same split basis). */
  dollarVolume?: number;
};

/** One reported quarter. */
export type EarningsEvent = {
  /** Exchange-local calendar date of the release, YYYY-MM-DD. */
  date: string;
  /** When in the day it came out, if known. */
  time: "before_open" | "during" | "after_close" | "unknown";
  epsActual: number | null;
  epsEstimate: number | null;
  /** (actual - estimate) / |estimate| * 100. */
  surprisePct: number | null;
};

const HOUR = 3_600_000;
const toEpoch = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 1000);

function localDate(epochSec: number, gmtOffsetSec: number): string {
  return new Date((epochSec + gmtOffsetSec) * 1000).toISOString().slice(0, 10);
}

type ChartJson = {
  chart?: {
    result?: Array<{
      meta?: {
        gmtoffset?: number;
        currentTradingPeriod?: { regular?: { start?: number; end?: number } };
      };
      timestamp?: number[];
      events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> };
      indicators?: {
        quote?: Array<{ open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }>;
        adjclose?: Array<{ adjclose?: (number | null)[] }>;
      };
    }> | null;
    error?: unknown;
  };
};

const good = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * Adjusted daily bars from a chart answer, oldest first. With `raw`, each
 * bar also carries the close as printed (rawClose) and dollar volume. Drops rows with a
 * missing or non-positive price, keeps the last row of a repeated date, and
 * drops today's bar while the session is still open (its "close" is not final).
 * Pure.
 */
export function parseChart(json: unknown, nowSec = Math.floor(Date.now() / 1000), opts: { raw?: boolean } = {}): Bar[] {
  const r = (json as ChartJson)?.chart?.result?.[0];
  const ts = r?.timestamp;
  const q = r?.indicators?.quote?.[0];
  if (!r || !Array.isArray(ts) || !q) return [];
  const adj = r.indicators?.adjclose?.[0]?.adjclose;
  const off = r.meta?.gmtoffset ?? -5 * 3600;
  // Yahoo's OHLC are split-adjusted. The price that printed on a day is the
  // split-adjusted one times every split ratio that happened after it.
  const splits = Object.values(r.events?.splits ?? {})
    .filter((x) => good(x.date) && good(x.numerator) && good(x.denominator))
    .map((x) => ({ date: localDate(x.date!, off), ratio: x.numerator! / x.denominator! }));
  const byDate = new Map<string, Bar>();
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    if (!good(o) || !good(h) || !good(l) || !good(c)) continue;
    const a = adj?.[i];
    const f = good(a) ? a / c : 1;
    const date = localDate(ts[i]!, off);
    let later = 1;
    for (const sp of splits) if (sp.date > date) later *= sp.ratio;
    const vol = q.volume?.[i] ?? 0;
    const extra = opts.raw ? { rawClose: c * later, dollarVolume: c * vol } : {};
    byDate.set(date, {
      date,
      open: o * f,
      // Yahoo occasionally prints an open outside the day's range; keep the bar self-consistent.
      high: Math.max(h, o, c) * f,
      low: Math.min(l, o, c) * f,
      close: c * f,
      volume: vol,
      ...extra,
    });
  }
  const bars = Array.from(byDate.values()).sort((x, y) => (x.date < y.date ? -1 : 1));
  const regular = r.meta?.currentTradingPeriod?.regular;
  if (bars.length && regular?.start && regular.end && nowSec < regular.end + 15 * 60) {
    if (bars[bars.length - 1]!.date === localDate(regular.start, off)) bars.pop();
  }
  return bars;
}

/** Daily bars per ticker. A ticker asked for again in the same run is served from memory. */
export class YahooPriceSource {
  readonly name = "Yahoo Finance (adjusted daily bars)";
  private seen = new Map<string, { from: string; bars: Bar[] }>();

  constructor(private http: PoliteFetcher = yahooFetcher) {}

  /** Bars covering [from, to] (inclusive), oldest first. Empty when Yahoo does not know the ticker. */
  async dailyBars(ticker: string, from: string, to: string, signal?: AbortSignal): Promise<Bar[]> {
    let hit = this.seen.get(ticker);
    if (!hit || hit.from > from) {
      const url =
        `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}` +
        `?period1=${toEpoch(from)}&period2=${Math.floor(Date.now() / 1000) + 86_400}&interval=1d&events=div%2Csplits&includeAdjustedClose=true`;
      const res = await this.http.fetch(url, { headers: { "User-Agent": BROWSER_USER_AGENT, Accept: "application/json" } }, signal);
      if (res.status !== 404 && !res.ok) throw new Error(`Yahoo chart ${ticker}: HTTP ${res.status}`);
      hit = { from, bars: res.status === 404 ? [] : parseChart(await res.json(), undefined, { raw: true }) };
      this.seen.set(ticker, hit);
    }
    return hit.bars.filter((b) => b.date >= from && b.date <= to);
  }
}

// ---------------------------------------------------------------------------
// Earnings

export function surprisePct(actual: number | null, estimate: number | null): number | null {
  if (actual === null || estimate === null || estimate === 0) return null;
  return Math.round(((actual - estimate) / Math.abs(estimate)) * 10_000) / 100;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function timeOfDay(localMinutes: number): EarningsEvent["time"] {
  if (localMinutes === 0) return "unknown"; // midnight means Yahoo has no time
  if (localMinutes < 9 * 60 + 30) return "before_open";
  if (localMinutes >= 16 * 60) return "after_close";
  return "during";
}

/** Reported quarters from a `visualization` (earnings calendar) answer, oldest first. Pure. */
export function parseEarningsCalendar(json: unknown): EarningsEvent[] {
  const doc = (json as { finance?: { result?: Array<{ documents?: Array<{ columns?: { id: string }[]; rows?: unknown[][] }> }> } })
    ?.finance?.result?.[0]?.documents?.[0];
  if (!doc?.columns || !Array.isArray(doc.rows)) return [];
  const col = new Map(doc.columns.map((c, i) => [c.id, i]));
  const get = (row: unknown[], id: string) => {
    const i = col.get(id);
    return i === undefined ? undefined : row[i];
  };
  const out: EarningsEvent[] = [];
  for (const row of doc.rows) {
    if (!Array.isArray(row)) continue;
    const start = get(row, "startdatetime");
    if (typeof start !== "string") continue;
    const eventName = get(row, "eventname");
    if (typeof eventName === "string" && eventName.trim()) continue; // shareholder meetings and the like
    const epsActual = num(get(row, "epsactual"));
    const epsEstimate = num(get(row, "epsestimate"));
    if (epsActual === null) continue; // not reported yet
    const offMs = num(get(row, "gmtOffsetMilliSeconds")) ?? -5 * HOUR;
    const local = new Date(Date.parse(start) + offMs);
    if (Number.isNaN(local.getTime())) continue;
    const given = num(get(row, "epssurprisepct"));
    out.push({
      date: local.toISOString().slice(0, 10),
      time: timeOfDay(local.getUTCHours() * 60 + local.getUTCMinutes()),
      epsActual,
      epsEstimate,
      surprisePct: surprisePct(epsActual, epsEstimate) ?? given,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Calendar rows win; a quote-summary row within 5 days of one is the same quarter. Pure. */
export function mergeEarnings(calendar: EarningsEvent[], recent: EarningsEvent[]): EarningsEvent[] {
  const out = [...calendar];
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  for (const r of recent) {
    if (!out.some((c) => Math.abs(day(c.date) - day(r.date)) <= 5)) out.push(r);
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

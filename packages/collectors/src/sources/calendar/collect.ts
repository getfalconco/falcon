/**
 * The market calendar: every type of event from its source (sources.ts), cut
 * to its window and sorted.
 *
 * Windows: earnings from 3 days back to EARNINGS_DAYS ahead, dividends to
 * DIVIDEND_DAYS ahead, macro as far as the agencies publish, lock-ups of the
 * IPOs of the last 380 days, PDUFA dates from filings of the last 200 days,
 * index changes from the news passed in, options expirations computed for
 * EARNINGS_DAYS ahead. A source that fails leaves a line in `problems`; the
 * others still come back.
 */

import { addDays } from "../../shared/abnormal.ts";
import { nyDate } from "../../shared/earnings-events.ts";
import { loadGraph } from "../../shared/graph.ts";
import { universeTickers } from "../../shared/tickers.ts";
import { CALENDAR_TYPES, compareEvents, type CalendarType, type MarketEvent } from "./events.ts";
import type { IndexNews } from "./index-changes.ts";
import { opexEvents } from "./opex.ts";
import { SCOPED_TYPES, sp500 } from "./scope.ts";
import { fetchDividends, fetchEarnings, fetchLockups, fetchMacro, fetchPdufa, indexChanges, type KnownFiling, type SourceResult } from "./sources.ts";

export const EARNINGS_DAYS = 75;
export const DIVIDEND_DAYS = 60;
/** Events kept from this many days back (a month view of the current month is complete). */
export const KEEP_BACK_DAYS = 31;

export type CalendarOptions = {
  types?: readonly CalendarType[];
  /** New York date the windows start from (default: today). */
  today?: string;
  /** Ends every window early, YYYY-MM-DD. */
  until?: string;
  /** Earnings of these tickers and dividends and lock-ups of these alone (default: every company the sources list). */
  tickers?: readonly string[];
  /** Adds Finnhub's IPO list to EDGAR's for the lock-ups. */
  finnhubKey?: string | null;
  /** Articles to read index changes from (the news collector's rows). */
  news?: readonly IndexNews[];
  /** Filings to read for FDA dates besides EDGAR's search (the filings collector's rows). */
  filings?: readonly KnownFiling[];
  /** Most filings read for the FDA dates, and most filers for the lock-ups. */
  limit?: number;
  log?: (line: string) => void;
};

export type CalendarReport = { type: CalendarType; from: string; to: string; events: number; counts: Record<string, number>; problems: string[] };

export async function collectCalendar(opts: CalendarOptions = {}): Promise<{ events: MarketEvent[]; reports: CalendarReport[] }> {
  const today = opts.today ?? nyDate(Date.now());
  const log = opts.log ?? (() => undefined);
  const tickers = opts.tickers?.length ? opts.tickers : null;
  const only = tickers ? new Set(tickers) : null;
  const windows: Record<CalendarType, { from: string; to: string }> = {
    earnings: { from: addDays(today, -3), to: addDays(today, EARNINGS_DAYS) },
    dividend: { from: addDays(today, -3), to: addDays(today, DIVIDEND_DAYS) },
    macro: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    lockup: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    fda: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    index: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    opex: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, EARNINGS_DAYS) },
  };
  if (opts.until) for (const w of Object.values(windows)) if (opts.until < w.to) w.to = opts.until;
  const run: Record<CalendarType, () => SourceResult | Promise<SourceResult>> = {
    macro: fetchMacro,
    dividend: () => fetchDividends(windows.dividend.from, windows.dividend.to),
    fda: () => fetchPdufa(today, opts.filings, opts.limit),
    lockup: () => fetchLockups(today, opts.finnhubKey ?? null, tickers, opts.limit),
    earnings: () => fetchEarnings(tickers ?? [...new Set([...sp500(), ...universeTickers(loadGraph())])].sort(), windows.earnings.from, windows.earnings.to),
    index: () => (opts.news ? indexChanges(opts.news) : { events: [], problems: ["index: no news passed in"], counts: {} }),
    opex: () => ({ events: opexEvents(windows.opex.from, windows.opex.to), problems: [], counts: {} }),
  };

  const all: MarketEvent[] = [];
  const reports: CalendarReport[] = [];
  for (const type of opts.types ?? CALENDAR_TYPES) {
    const started = Date.now();
    let got: SourceResult;
    try {
      got = await run[type]();
    } catch (err) {
      got = { events: [], problems: [`${type}: ${err instanceof Error ? err.message : String(err)}`], counts: {} };
    }
    const w = windows[type];
    // One event per id, the last wins.
    const events = [...new Map(got.events.filter((e) => e.date >= w.from && e.date <= w.to && (!only || !SCOPED_TYPES.has(type) || only.has(e.ticker ?? ""))).map((e) => [e.id, e])).values()].sort(compareEvents);
    all.push(...events);
    reports.push({ type, ...w, events: events.length, counts: got.counts, problems: got.problems });
    const counts = Object.entries(got.counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
    log(`${type}: ${events.length} events in ${w.from}..${w.to}${counts ? ` (${counts})` : ""}; ${((Date.now() - started) / 1000).toFixed(1)}s${got.problems.length ? `; problems: ${got.problems.slice(0, 3).join("; ")}` : ""}`);
  }
  return { events: all, reports };
}

/** Reads Yahoo's and Nasdaq's earnings dates and reconciles them into one entry per release (earnings-calendar.ts has the rules). */

import { nasdaqCalendar, nasdaqCompanies } from "./nasdaq.ts";
import { yahooEarningsReads } from "./yahoo-earnings.ts";
import { datesBetween, mergeCalendarRow, mergeSourceReads, reconcileReads, type CalendarEntry, type CalendarRow, type SourceRead } from "./earnings-calendar.ts";

export type CalendarSources = {
  yahoo: (tickers: readonly string[], from: string, to: string) => Promise<{ reads: Map<string, SourceRead[]>; problems: string[] }>;
  nasdaqCalendar: (dates: readonly string[]) => Promise<{ reads: Array<SourceRead & { ticker: string }>; problems: string[] }>;
  nasdaqCompanies: (tickers: readonly string[]) => Promise<{ reads: Map<string, SourceRead>; problems: string[] }>;
};

export const LIVE_SOURCES: CalendarSources = { yahoo: yahooEarningsReads, nasdaqCalendar, nasdaqCompanies: (t) => nasdaqCompanies(t) };

/** Per-company Nasdaq lookups at most per run. */
export const MAX_COMPANY_LOOKUPS = 600;

/**
 * Whether a ticker's window reads already settle its release without
 * Nasdaq's per-company status: Yahoo's quote confirms a date with a known
 * time and Nasdaq's calendar lists the same date and time. Pure.
 */
export function settledWithoutCompany(reads: readonly SourceRead[]): boolean {
  const y = reads.find((r) => r.source === "yahoo" && r.via === "quote" && r.status === "confirmed" && r.time !== "unknown");
  return !!y && reads.some((r) => r.source === "nasdaq" && r.date === y.date && r.time === y.time);
}

/** Entries whose date is between `from` and `to`, per ticker, from every read. Pure. */
export function entriesFromReads(byTicker: ReadonlyMap<string, readonly SourceRead[]>, from: string, to: string): CalendarEntry[] {
  const out: CalendarEntry[] = [];
  for (const [t, reads] of byTicker) for (const e of reconcileReads(t, reads)) if (e.date >= from && e.date <= to) out.push(e);
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ticker < b.ticker ? -1 : 1));
}

/**
 * Reads both sources for `tickers` (Yahoo's quote) and every name either
 * calendar lists from `from` to `to`, asks Nasdaq per company for the names not
 * already settled, and reconciles. Never throws.
 */
export async function fetchEarningsCalendar(tickers: readonly string[], from: string, to: string, src: CalendarSources = LIVE_SOURCES): Promise<{ entries: CalendarEntry[]; problems: string[]; counts: Record<string, number> }> {
  const problems: string[] = [];
  const safe = async <T>(label: string, f: () => Promise<T>, empty: T): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      problems.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
      return empty;
    }
  };
  const [y, n] = await Promise.all([
    safe("yahoo", () => src.yahoo(tickers, from, to), { reads: new Map<string, SourceRead[]>(), problems: [] }),
    safe("nasdaq calendar", () => src.nasdaqCalendar(datesBetween(from, to)), { reads: [] as Array<SourceRead & { ticker: string }>, problems: [] }),
  ]);
  problems.push(...y.problems, ...n.problems.slice(0, 3));
  const byTicker = new Map<string, SourceRead[]>();
  for (const [t, rs] of y.reads) byTicker.set(t, [...rs]);
  for (const { ticker, ...r } of n.reads) byTicker.set(ticker, [...(byTicker.get(ticker) ?? []), r]);
  const inWindow = (rs: readonly SourceRead[]) => rs.some((r) => r.date >= from && r.date <= to);
  const ask = [...byTicker].filter(([, rs]) => inWindow(rs) && !settledWithoutCompany(rs)).map(([t]) => t).sort().slice(0, MAX_COMPANY_LOOKUPS);
  const c = ask.length ? await safe("nasdaq per-company", () => src.nasdaqCompanies(ask), { reads: new Map<string, SourceRead>(), problems: [] }) : { reads: new Map<string, SourceRead>(), problems: [] };
  problems.push(...c.problems.slice(0, 3));
  for (const [t, company] of c.reads) {
    const rs = byTicker.get(t) ?? [];
    const cal = rs.find((r) => r.source === "nasdaq" && r.date === company.date) ?? null;
    const merged = mergeSourceReads(cal, company)!;
    byTicker.set(t, [...rs.filter((r) => r !== cal), merged]);
  }
  const entries = entriesFromReads(byTicker, from, to);
  const counts = {
    entries: entries.length,
    confirmed: entries.filter((e) => e.status === "confirmed").length,
    estimated: entries.filter((e) => e.status === "estimated").length,
    conflict: entries.filter((e) => e.conflict).length,
    timeKnown: entries.filter((e) => e.time !== "unknown").length,
    nasdaqLookups: ask.length,
  };
  return { entries, problems, counts };
}

/**
 * The entries of one fetch as rows, carrying first_seen_at and lockable_since
 * over from the rows of earlier fetches (`previous`). Pure.
 */
export function mergeCalendar(previous: readonly CalendarRow[], entries: readonly CalendarEntry[], fetchedAtMs: number): CalendarRow[] {
  const byKey = new Map(previous.map((r) => [`${r.ticker}|${r.report_date}`, r]));
  return entries.map((e) => mergeCalendarRow(byKey.get(`${e.ticker}|${e.date}`) ?? null, e, fetchedAtMs));
}

/** One log line of a calendar fetch. Pure. */
export function calendarLine(counts: Record<string, number>, problems: readonly string[]): string {
  return `earnings calendar: ${counts.entries ?? 0} releases (${counts.confirmed ?? 0} confirmed, ${counts.estimated ?? 0} estimated, ${counts.conflict ?? 0} disputed, ${counts.timeKnown ?? 0} with a time), ${counts.nasdaqLookups ?? 0} Nasdaq company lookups${problems.length ? `; problems: ${problems.slice(0, 3).join("; ")}` : ""}`;
}

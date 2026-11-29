/**
 * The earnings calendar's fetch and store (options/earnings-calendar.ts has
 * the rules): Yahoo and Nasdaq read, reconciled per release, and upserted
 * into public.earnings_calendar (migration
 * apps/web/supabase/migrations/20261202_earnings_calendar.sql) on every
 * options-daily run (cli/options-daily.ts), which then prices straddles for
 * the confirmed dates only. The forecast lock (forecast/earnings-lock-store.ts)
 * and the website's earnings card read the table.
 *
 * Writes merge with the stored row (mergeCalendarRow: first_seen_at and
 * lockable_since carried over), one row per (ticker, report_date). Rows are
 * never deleted: a moved date leaves its old row behind with an older
 * fetched_at, which the readers skip. A missing table (migration not
 * applied) is reported, never thrown.
 */

import { nasdaqCalendar, nasdaqCompanies } from "../nasdaq.ts";
import { yahooEarningsReads } from "../yahoo.ts";
import { datesBetween, mergeCalendarRow, mergeSourceReads, reconcileReads, type CalendarEntry, type CalendarRow, type SourceRead } from "./earnings-calendar.ts";

/** What the store needs of a pg client (pg.Client fits). */
export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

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

/* ------------------------------------------------------------------ the table */

export const CALENDAR_COLUMNS = ["ticker", "report_date", "report_time", "status", "conflict", "source", "sources", "first_seen_at", "lockable_since", "fetched_at"] as const satisfies ReadonlyArray<keyof CalendarRow>;

const isMissingTable = (err: unknown) => (err as { code?: string })?.code === "42P01";
const ymd = (v: unknown): string => {
  // node-postgres reads a `date` as local midnight: its local calendar day is the stored one.
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v ?? "").slice(0, 10);
};
const isoOf = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

/** Stored rows of `tickers`; null when the table does not exist. */
export async function readCalendarRows(db: Queryable, tickers: readonly string[]): Promise<CalendarRow[] | null> {
  if (!tickers.length) return [];
  try {
    const res = await db.query(
      `select ticker, report_date::text as report_date, report_time, status, conflict, source, sources, first_seen_at, lockable_since, fetched_at from public.earnings_calendar where ticker = any($1::text[])`,
      [tickers],
    );
    return res.rows.map((r) => ({
      ticker: String(r.ticker),
      report_date: ymd(r.report_date),
      report_time: r.report_time,
      status: r.status,
      conflict: r.conflict === true,
      source: r.source,
      sources: Array.isArray(r.sources) ? r.sources : [],
      first_seen_at: isoOf(r.first_seen_at)!,
      lockable_since: isoOf(r.lockable_since),
      fetched_at: isoOf(r.fetched_at)!,
    }));
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** The upsert of `n` rows (every column replaced: the merge happened in mergeCalendarRow). Pure. */
export function upsertCalendarSql(n: number): string {
  const k = CALENDAR_COLUMNS.length;
  const tuples = Array.from({ length: n }, (_, j) => `(${CALENDAR_COLUMNS.map((c, i) => `$${j * k + i + 1}${c === "sources" ? "::jsonb" : ""}`).join(", ")})`);
  const set = CALENDAR_COLUMNS.filter((c) => c !== "ticker" && c !== "report_date")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");
  return `insert into public.earnings_calendar (${CALENDAR_COLUMNS.join(", ")}) values ${tuples.join(", ")} on conflict (ticker, report_date) do update set ${set}`;
}

/** Stores the entries of one fetch at `fetchedAtMs`. `{ stored: false }` when the table does not exist. */
export async function writeCalendar(db: Queryable, entries: readonly CalendarEntry[], fetchedAtMs: number): Promise<{ stored: boolean; rows: number }> {
  const prev = await readCalendarRows(db, [...new Set(entries.map((e) => e.ticker))]);
  if (prev === null) return { stored: false, rows: 0 };
  const key = (t: string, d: string) => `${t}|${d}`;
  const byKey = new Map(prev.map((r) => [key(r.ticker, r.report_date), r]));
  const rows = entries.map((e) => mergeCalendarRow(byKey.get(key(e.ticker, e.date)) ?? null, e, fetchedAtMs));
  try {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const vals: unknown[] = [];
      for (const r of chunk) for (const c of CALENDAR_COLUMNS) vals.push(c === "sources" ? JSON.stringify(r[c]) : r[c]);
      await db.query(upsertCalendarSql(chunk.length), vals);
    }
  } catch (err) {
    if (isMissingTable(err)) return { stored: false, rows: 0 };
    throw err;
  }
  return { stored: true, rows: rows.length };
}

/** One log line of a calendar refresh. Pure. */
export function calendarLine(counts: Record<string, number>, stored: { stored: boolean; rows: number } | { error: string }, problems: readonly string[]): string {
  const where = "error" in stored ? `not stored (${stored.error})` : stored.stored ? `${stored.rows} rows stored` : "not stored (public.earnings_calendar does not exist; apply the migration)";
  return `earnings-calendar: ${counts.entries ?? 0} releases (${counts.confirmed ?? 0} confirmed, ${counts.estimated ?? 0} estimated, ${counts.conflict ?? 0} disputed, ${counts.timeKnown ?? 0} with a time), ${counts.nasdaqLookups ?? 0} Nasdaq company lookups; ${where}${problems.length ? `; problems: ${problems.slice(0, 3).join("; ")}` : ""}`;
}

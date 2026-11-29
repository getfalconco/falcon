/**
 * The earnings calendar: upcoming (and just-past) release dates per ticker,
 * read from two free sources, reconciled into one entry per release with a
 * status, and stored in public.earnings_calendar (migration
 * apps/web/supabase/migrations/20261202_earnings_calendar.sql) by the daily
 * options job (cli/options-daily.ts, earnings-calendar-store.ts).
 *
 *   Yahoo    v7 quote per universe name: earningsTimestamp (the latest
 *            release, reported or next) and earningsTimestampStart/End (the
 *            next one) with isEarningsDateEstimate; plus Yahoo's calendar by
 *            date (visualization) for names outside the universe, which has
 *            no estimate flag.
 *   Nasdaq   the calendar by date (api.nasdaq.com/api/calendar/earnings:
 *            time-pre-market / time-after-hours / time-not-supplied, no
 *            status), and per company (api/analyst/{sym}/earnings-date, Zacks):
 *            "is expected* to report" for a date the company confirmed, "is
 *            estimated to report ... derived from an algorithm" otherwise.
 *
 * Reconciliation (reconcileReads), per ticker and release (reads within
 * CLUSTER_DAYS of each other are one release; one read per source):
 *   date     the first company-confirmed read (Yahoo, then Nasdaq), else the
 *            first read. Status "confirmed" only when that read is confirmed
 *            by its own source's flag; a read without a flag never confirms.
 *   conflict a read that is not an estimate gives another date, or two reads
 *            of the chosen date give different known times. An estimated
 *            read never overrides or disputes a confirmed date.
 *   time     the known time the reads of the chosen date agree on; unknown
 *            when none gives one or they disagree.
 *
 * Lock rule (calendarLockRefusal): Falcon v2 is locked only for a release
 * whose calendar entry is confirmed, undisputed, has a known time equal to the
 * straddle's, is the ticker's latest listing of that release, and has been so
 * without a break since a fetch at or before the lock session's snapshot
 * (lockable_since, mergeCalendarRow).
 *
 * Pure: no fs, no network, no clock.
 */

import { addDays, isNyseEarlyClose, nyInstantMs } from "../study/abnormal.ts";
import { timeOfDayAt, type EarningsRelease, type EarningsTime } from "./earnings-straddle.ts";

export type CalendarStatus = "confirmed" | "estimated";
export type CalendarSource = "yahoo" | "nasdaq";

/** One source's read of one release. `status` null: the source gives no confirmed/estimated flag. */
export type SourceRead = { source: CalendarSource; date: string; time: EarningsTime; status: CalendarStatus | null; via: string };

/** One reconciled release. */
export type CalendarEntry = {
  ticker: string;
  date: string;
  time: EarningsTime;
  status: CalendarStatus;
  /** Sources disagree on the date (reads that are not estimates) or on the time of the chosen date. */
  conflict: boolean;
  /** The read the date comes from. */
  source: CalendarSource;
  reads: SourceRead[];
};

/** Reads this many calendar days apart or less are the same release. */
export const CLUSTER_DAYS = 20;
const SOURCE_ORDER: readonly CalendarSource[] = ["yahoo", "nasdaq"];
const DAY_MS = 86_400_000;

/* ------------------------------------------------------------------ parsing */

const NY_PARTS = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** A Yahoo epoch second as a New York date and time of day; midnight UTC exactly means a date without a time. Pure. */
export function yahooInstant(sec: number): { date: string; time: EarningsTime } | null {
  if (!Number.isFinite(sec) || sec <= 0) return null;
  const ms = sec * 1000;
  if (sec % 86_400 === 0) return { date: new Date(ms).toISOString().slice(0, 10), time: "unknown" };
  const p = NY_PARTS.formatToParts(new Date(ms));
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return { date, time: timeOfDayAt(date, Number(get("hour")) * 60 + Number(get("minute"))) };
}

/**
 * The reads of a Yahoo v7 quote row. The next release (earningsTimestampStart,
 * a window when End differs) carries isEarningsDateEstimate; an estimated or
 * windowed date has no time. earningsTimestamp, when it is another date, is
 * the latest reported release: confirmed (it happened). Pure.
 */
export function yahooQuoteReads(row: Record<string, unknown>): SourceRead[] {
  const num = (k: string) => (typeof row[k] === "number" ? (row[k] as number) : NaN);
  const out: SourceRead[] = [];
  const start = yahooInstant(num("earningsTimestampStart"));
  const end = yahooInstant(num("earningsTimestampEnd"));
  const window = !!start && !!end && end.date !== start.date;
  const flagged = row.isEarningsDateEstimate === true || row.isEarningsDateEstimate === false;
  const estimated = row.isEarningsDateEstimate === true || window;
  if (start) out.push({ source: "yahoo", date: start.date, time: estimated ? "unknown" : start.time, status: estimated ? "estimated" : flagged ? "confirmed" : null, via: "quote" });
  const latest = yahooInstant(num("earningsTimestamp"));
  if (latest && latest.date !== start?.date) out.push({ source: "yahoo", date: latest.date, time: latest.time, status: "confirmed", via: "quote latest" });
  return out;
}

/** Yahoo calendar-by-date rows (visualization) as reads: US offsets and US-style symbols only, no estimate flag. Pure. */
export function yahooCalendarReads(columns: ReadonlyArray<{ id: string }>, rows: ReadonlyArray<readonly unknown[]>): Array<SourceRead & { ticker: string }> {
  const col = new Map(columns.map((c, i) => [c.id, i]));
  const out: Array<SourceRead & { ticker: string }> = [];
  for (const row of rows) {
    const get = (id: string) => row[col.get(id) ?? -1];
    const t = String(get("ticker") ?? "").toUpperCase();
    const start = get("startdatetime");
    const off = Number(get("gmtOffsetMilliSeconds"));
    const name = get("eventname");
    if (!/^[A-Z]{1,5}(-[A-Z])?$/.test(t) || typeof start !== "string" || (off !== -14_400_000 && off !== -18_000_000) || (typeof name === "string" && name.trim())) continue;
    const local = new Date(Date.parse(start) + off);
    if (Number.isNaN(local.getTime())) continue;
    const date = local.toISOString().slice(0, 10);
    const time = get("startdatetimetype") === "TAS" ? timeOfDayAt(date, local.getUTCHours() * 60 + local.getUTCMinutes()) : "unknown";
    out.push({ ticker: t, source: "yahoo", date, time, status: null, via: "calendar" });
  }
  return out;
}

/** The repo's ticker spelling of a source symbol: BRK.B, BRK/B and BRK-B are all BRK-B (the graph's and options_daily's). Pure. */
export const canonTicker = (sym: string) => sym.trim().toUpperCase().replace(/[./]/g, "-");

const NASDAQ_TIME: Record<string, EarningsTime> = { "time-pre-market": "before_open", "time-after-hours": "after_close" };

/** Nasdaq calendar rows of one date (data.rows) as reads, without a status (the list has none). Pure. */
export function nasdaqCalendarReads(date: string, json: unknown): Array<SourceRead & { ticker: string }> {
  const rows = (json as { data?: { rows?: unknown } })?.data?.rows;
  if (!Array.isArray(rows)) return [];
  const out: Array<SourceRead & { ticker: string }> = [];
  for (const r of rows as Array<Record<string, unknown>>) {
    const sym = typeof r.symbol === "string" ? canonTicker(r.symbol) : "";
    if (!/^[A-Z]{1,5}(-[A-Z]{1,2})?$/.test(sym)) continue;
    out.push({ ticker: sym, source: "nasdaq", date, time: NASDAQ_TIME[String(r.time)] ?? "unknown", status: null, via: "calendar" });
  }
  return out;
}

/**
 * Nasdaq's per-company answer (data.reportText): "is expected* to report
 * earnings on 12/03/2026 before market open" is confirmed, "is estimated to
 * report earnings on 12/08/2026" estimated; null when it names no date. Pure.
 */
export function nasdaqCompanyRead(json: unknown): SourceRead | null {
  const text = (json as { data?: { reportText?: unknown } })?.data?.reportText;
  if (typeof text !== "string") return null;
  const m = text.match(/is (expected|estimated)\*? to report earnings on\s+(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!m) return null;
  const date = `${m[4]}-${m[2]}-${m[3]}`;
  const confirmed = m[1]!.toLowerCase() === "expected";
  const time: EarningsTime = !confirmed ? "unknown" : /before market open/i.test(text) ? "before_open" : /after market close/i.test(text) ? "after_close" : "unknown";
  return { source: "nasdaq", date, time, status: confirmed ? "confirmed" : "estimated", via: "company" };
}

/** A source's calendar read and its company read of the same release, as one read (the company's status, the calendar's time when the company gives none). Pure. */
export function mergeSourceReads(calendar: SourceRead | null, company: SourceRead | null): SourceRead | null {
  if (!company) return calendar;
  if (!calendar || calendar.date !== company.date) return company;
  return { ...company, time: company.time !== "unknown" ? company.time : company.status === "estimated" ? "unknown" : calendar.time, via: "company+calendar" };
}

/* ------------------------------------------------------------------ reconciliation */

const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / DAY_MS;
const rank = (r: SourceRead) => SOURCE_ORDER.indexOf(r.source) * 10 + (r.via === "quote" || r.via.startsWith("company") ? 0 : r.via === "quote latest" ? 1 : 2);

/** One release from its reads (one or more per source; the best of each source is used). Pure. */
export function reconcileRelease(ticker: string, reads: readonly SourceRead[]): CalendarEntry | null {
  if (!reads.length) return null;
  // One read per source: the quote or company read over a calendar listing.
  const best = new Map<CalendarSource, SourceRead>();
  for (const r of [...reads].sort((a, b) => rank(a) - rank(b))) if (!best.has(r.source)) best.set(r.source, r);
  const own = SOURCE_ORDER.map((s) => best.get(s)).filter((r): r is SourceRead => !!r);
  const chosen = own.find((r) => r.status === "confirmed") ?? own[0]!;
  const dateConflict = own.some((r) => r !== chosen && r.status !== "estimated" && r.date !== chosen.date);
  const times = [...new Set(own.filter((r) => r.date === chosen.date && r.time !== "unknown").map((r) => r.time))];
  const timeConflict = times.length > 1;
  return {
    ticker,
    date: chosen.date,
    time: times.length === 1 ? times[0]! : "unknown",
    status: chosen.status === "confirmed" ? "confirmed" : "estimated",
    conflict: dateConflict || timeConflict,
    source: chosen.source,
    reads: [...reads].sort((a, b) => rank(a) - rank(b) || (a.date < b.date ? -1 : 1)),
  };
}

/** Every release of a ticker from all its reads, grouped by CLUSTER_DAYS, oldest first. Pure. */
export function reconcileReads(ticker: string, reads: readonly SourceRead[]): CalendarEntry[] {
  const sorted = [...reads].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const groups: SourceRead[][] = [];
  for (const r of sorted) {
    const g = groups[groups.length - 1];
    if (g && dayGap(g[0]!.date, r.date) <= CLUSTER_DAYS) g.push(r);
    else groups.push([r]);
  }
  return groups.map((g) => reconcileRelease(ticker, g)).filter((e): e is CalendarEntry => !!e);
}

/** A confirmed, undisputed date with a known time: the only kind the forecast lock may use. Pure. */
export const isLockable = (e: { status: CalendarStatus; conflict: boolean; time: EarningsTime }) => e.status === "confirmed" && !e.conflict && e.time !== "unknown";

/**
 * The releases the options job prices straddles for: confirmed dates only
 * (disputed and unknown-time ones included: the card and the lock apply their
 * own rules), per ticker. Estimated dates are left out. Pure.
 */
export function releasesForStraddles(entries: Iterable<CalendarEntry>): Map<string, EarningsRelease[]> {
  const out = new Map<string, EarningsRelease[]>();
  for (const e of entries) {
    if (e.status !== "confirmed") continue;
    out.set(e.ticker, [...(out.get(e.ticker) ?? []), { date: e.date, time: e.time }]);
  }
  return out;
}

/* ------------------------------------------------------------------ the stored row */

/** public.earnings_calendar as code reads and writes it (ISO instants). */
export type CalendarRow = {
  ticker: string;
  report_date: string;
  report_time: EarningsTime;
  status: CalendarStatus;
  conflict: boolean;
  source: CalendarSource;
  sources: SourceRead[];
  first_seen_at: string;
  /** Start of the current unbroken stretch in which the row was lockable with this time; null when it is not lockable. */
  lockable_since: string | null;
  fetched_at: string;
};

/**
 * The row to store for an entry fetched at `fetchedAtMs`, given the stored
 * one (or null): first_seen_at kept; lockable_since kept while the row stays
 * lockable with the same time, set to this fetch when it becomes lockable
 * (or its time changes), cleared when it stops being lockable. Pure.
 */
export function mergeCalendarRow(prev: CalendarRow | null, e: CalendarEntry, fetchedAtMs: number): CalendarRow {
  const at = new Date(fetchedAtMs).toISOString();
  const lockable = isLockable(e);
  const keep = lockable && prev?.lockable_since && isLockable({ status: prev.status, conflict: prev.conflict, time: prev.report_time }) && prev.report_time === e.time;
  return {
    ticker: e.ticker,
    report_date: e.date,
    report_time: e.time,
    status: e.status,
    conflict: e.conflict,
    source: e.source,
    sources: e.reads,
    first_seen_at: prev?.first_seen_at ?? at,
    lockable_since: lockable ? (keep ? prev!.lockable_since : at) : null,
    fetched_at: at,
  };
}

/* ------------------------------------------------------------------ the lock rule */

/** The snapshot instant of a lock session: 15:45 New York, 12:45 on early-close days. Pure. */
export const lockSnapshotMs = (session: string) => nyInstantMs(session, isNyseEarlyClose(session) ? 12 * 60 + 45 : 15 * 60 + 45);

/**
 * Why a release may not be locked at session `session`'s snapshot, or null
 * when it may. `rows` are the ticker's stored calendar rows (any order); the
 * ticker's latest fetch is the newest fetched_at among them. Pure.
 */
export function calendarLockRefusal(rows: readonly Pick<CalendarRow, "ticker" | "report_date" | "report_time" | "status" | "conflict" | "lockable_since" | "fetched_at">[], release: { ticker: string; date: string; time: EarningsTime }, session: string): string | null {
  if (release.time === "unknown") return "time of day unknown";
  const mine = rows.filter((r) => r.ticker === release.ticker);
  const row = mine.find((r) => r.report_date === release.date);
  if (!row) return "not in the earnings calendar";
  if (row.status !== "confirmed") return "estimated date";
  if (row.conflict) return "sources disagree";
  if (row.report_time === "unknown") return "time of day unknown";
  if (row.report_time !== release.time) return "time differs from the calendar";
  const latest = Math.max(...mine.map((r) => Date.parse(r.fetched_at)));
  if (Date.parse(row.fetched_at) < latest) return "date no longer listed";
  if (!row.lockable_since || Date.parse(row.lockable_since) > lockSnapshotMs(session)) return "not confirmed by the snapshot";
  return null;
}

/** New York dates from `from` to `to` inclusive (every calendar day). Pure. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

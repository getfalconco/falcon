/**
 * Chokepoint transit statistics from IMF PortWatch's Daily_Chokepoints_Data
 * (one row per chokepoint and day: transit calls by vessel type). Pure; the
 * route (app/api/chokepoints/route.ts) fetches the rows; the chokepoint
 * popup on the Database workspace's Vessels map shows the result. Safe in
 * the browser.
 *
 * Windows, all in calendar days ending on a chokepoint's last complete day
 * (the "anchor"):
 *   - last day:  the anchor's total transit calls;
 *   - 7-day:     mean daily total over the 7 days ending on the anchor;
 *   - 1-year:    mean daily total over the 365 days ending on the anchor;
 *   - tankers vs 1 year: the 7-day tanker mean against the 1-year tanker
 *     mean, as a % change.
 * A day missing from the source is left out of the mean (not counted as 0).
 *
 * PortWatch's newest day is often incomplete (AIS arrives late): the
 * Bosporus showed 1 transit on 29 Nov 2026 against about 50 a day before.
 * isPartialDay() flags a newest day far below the days before it; the
 * anchor is then the day before, and the partial day is returned on its own
 * so the card can say so. A route that really is near zero (Hormuz in late
 * 2026, 0 to 4 a day) is not flagged, because the days before it are low too.
 */

export type DailyRow = { date: string; total: number; tanker: number };

export type ChokepointStats = {
  /** The last complete day (YYYY-MM-DD) and its counts; null with no rows. */
  lastDay: { date: string; total: number; tanker: number } | null;
  /** The newest day when it looks incomplete in the source (left out of every number). */
  partial: { date: string; total: number } | null;
  avg7: number | null;
  avg365: number | null;
  tanker7: number | null;
  tanker365: number | null;
  /** (tanker7 / tanker365 - 1) * 100; null when the 1-year tanker mean is 0 or missing. */
  tankerVsYearPct: number | null;
  /**
   * Daily totals for the `seriesDays` ending on the anchor, oldest first; null for a day the source lacks.
   * `tankers` (the same days' tanker transits) is for the server's own use; GET /api/chokepoints leaves it out.
   */
  series: { from: string; totals: (number | null)[]; tankers?: (number | null)[] };
};

export const RECENT_DAYS = 7;
export const YEAR_DAYS = 365;
/** The newest day is partial when it is under this share of the median of the days before it... */
export const PARTIAL_SHARE = 0.25;
/** ...and that median is at least this many transits (so quiet routes are never flagged). */
export const PARTIAL_MIN_MEDIAN = 8;

const DAY_MS = 86_400_000;
export const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
export const dayString = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => dayString(dayNumber(date) + days);

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * True when the newest row looks incomplete: under PARTIAL_SHARE of the
 * median of the RECENT_DAYS rows before it, with that median at least
 * PARTIAL_MIN_MEDIAN. `rows` sorted by date, oldest first.
 */
export function isPartialDay(rows: DailyRow[]): boolean {
  if (rows.length < 4) return false;
  const last = rows[rows.length - 1]!;
  const before = rows.slice(-1 - RECENT_DAYS, -1).map((r) => r.total);
  const m = median(before);
  return m >= PARTIAL_MIN_MEDIAN && last.total < m * PARTIAL_SHARE;
}

/** Rows sorted by date with one row per date (the later one wins). */
export function normalizeRows(rows: DailyRow[]): DailyRow[] {
  const byDate = new Map<string, DailyRow>();
  for (const r of rows) if (/^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.total)) byDate.set(r.date, r);
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function mean(rows: DailyRow[], pick: (r: DailyRow) => number): number | null {
  if (!rows.length) return null;
  let sum = 0;
  for (const r of rows) sum += pick(r);
  return sum / rows.length;
}

/** The statistics for one chokepoint from its daily rows (any order). */
export function chokepointStats(input: DailyRow[], seriesDays = 90): ChokepointStats {
  const rows = normalizeRows(input);
  const empty: ChokepointStats = { lastDay: null, partial: null, avg7: null, avg365: null, tanker7: null, tanker365: null, tankerVsYearPct: null, series: { from: "", totals: [] } };
  if (!rows.length) return empty;

  const partialRow = isPartialDay(rows) ? rows[rows.length - 1]! : null;
  const complete = partialRow ? rows.slice(0, -1) : rows;
  const anchor = complete[complete.length - 1]!;
  const end = dayNumber(anchor.date);
  const inWindow = (days: number) => complete.filter((r) => dayNumber(r.date) > end - days);

  const recent = inWindow(RECENT_DAYS);
  const year = inWindow(YEAR_DAYS);
  const tanker7 = mean(recent, (r) => r.tanker);
  const tanker365 = mean(year, (r) => r.tanker);

  const byDay = new Map(complete.map((r) => [dayNumber(r.date), r]));
  const n = Math.max(0, Math.floor(seriesDays));
  const totals: (number | null)[] = [];
  const tankers: (number | null)[] = [];
  for (let d = end - n + 1; d <= end; d++) {
    const r = byDay.get(d);
    totals.push(r ? r.total : null);
    tankers.push(r ? r.tanker : null);
  }

  return {
    lastDay: { date: anchor.date, total: anchor.total, tanker: anchor.tanker },
    partial: partialRow ? { date: partialRow.date, total: partialRow.total } : null,
    avg7: mean(recent, (r) => r.total),
    avg365: mean(year, (r) => r.total),
    tanker7,
    tanker365,
    tankerVsYearPct: tanker7 !== null && tanker365 ? (tanker7 / tanker365 - 1) * 100 : null,
    series: { from: n ? dayString(end - n + 1) : anchor.date, totals, tankers },
  };
}

/* ---------------------------------------------------------------- response + display */

export type Chokepoint = ChokepointStats & {
  /** PortWatch's id, e.g. "chokepoint6". */
  id: string;
  name: string;
  lat: number | null;
  lon: number | null;
  /** One of the routes shown first (Hormuz, Bosporus, Suez, Bab el-Mandeb, Panama, Malacca). */
  key: boolean;
};

export type ChokepointsResponse = {
  /** The newest date in the PortWatch layer (it may be a partial day). */
  dataThrough: string | null;
  recentDays: number;
  yearDays: number;
  seriesDays: number;
  chokepoints: Chokepoint[];
  source: { name: string; url: string; terms: string; layer: string };
  fetchedAt: string;
};

/** PortWatch ids shown first, in this order; the rest follow by id. */
export const KEY_CHOKEPOINTS = ["chokepoint6", "chokepoint3", "chokepoint1", "chokepoint4", "chokepoint2", "chokepoint5"];

export function chokepointOrder(a: string, b: string): number {
  const ka = KEY_CHOKEPOINTS.indexOf(a);
  const kb = KEY_CHOKEPOINTS.indexOf(b);
  if (ka !== -1 || kb !== -1) return (ka === -1 ? 99 : ka) - (kb === -1 ? 99 : kb);
  const na = Number(a.replace(/\D/g, ""));
  const nb = Number(b.replace(/\D/g, ""));
  return na - nb || a.localeCompare(b);
}

/** "+12%", "−29%" (U+2212 minus), "0%"; "" for null. */
export function signedPct(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return "";
  const r = Math.round(p);
  return r > 0 ? `+${r}%` : r < 0 ? `−${-r}%` : "0%";
}

/** One decimal under 100 ("43.4"), whole numbers above ("1,204"). */
export function avgText(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "";
  return v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString("en-US");
}

const SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const LONG = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
/** "29 Nov" */
export const shortDate = (date: string) => SHORT.format(dayNumber(date) * DAY_MS);
/** "29 Nov 2026" */
export const longDate = (date: string) => LONG.format(dayNumber(date) * DAY_MS);

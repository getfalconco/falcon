/**
 * Power and travel (Database > Power and travel): the comparison
 * math behind GET /api/power-passengers, shared with the page for the year
 * chart. Pure; no I/O.
 *
 * Definitions (the page's footer says the same):
 *   day          electricity: EIA's own daily demand, a day in Eastern time
 *                (America/New_York with daylight saving); air: the TSA day.
 *   a day        the average day over the last 7.
 *   7 / 28 days  the last 7 (28) days against the same days 52 weeks (364
 *                days) earlier, so weekdays line up.
 *   year to date 1 Jan to the latest day against the same calendar days a
 *                year earlier.
 *   3-year avg   the last 7 days against the average of the same 7 days 52,
 *                104 and 156 weeks earlier.
 *   52 weeks     the lowest and highest day of the last 364.
 *   air, a day   the latest day against the same weekday a year earlier.
 */

export type Daily = { from: string; v: (number | null)[] };
export type SeriesKind = "power" | "air";

export const LAG = 364;
export const WEEKS = 52;
export const HOURLY_DAYS = 14;
export const SMOOTHING = [1, 7, 28] as const;
export type Smoothing = (typeof SMOOTHING)[number];

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
export const addHours = (hour: string, n: number) => new Date(Date.parse(hour) + n * HOUR_MS).toISOString().slice(0, 13) + ":00:00Z";
export const hourDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / HOUR_MS);
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Value on `day`, or null outside the series. */
export function valueOn(d: Daily, day: string): number | null {
  const i = dayDiff(d.from, day);
  return i >= 0 && i < d.v.length ? d.v[i] ?? null : null;
}

/** The last day with a value. */
export function lastDay(d: Daily): string | null {
  for (let i = d.v.length - 1; i >= 0; i--) if (d.v[i] !== null && d.v[i] !== undefined) return addDays(d.from, i);
  return null;
}

/* ------------------------------------------------------------------- days */

/** Daily rows (EIA daily demand, TSA) as a series from the first to the last day; days with no row are null. */
export function dailyFromRows(rows: readonly { day: string; value: number }[]): Daily | null {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : 1));
  const from = sorted[0]!.day;
  const v: (number | null)[] = new Array(dayDiff(from, sorted[sorted.length - 1]!.day) + 1).fill(null);
  for (const r of sorted) v[dayDiff(from, r.day)] = r.value;
  return { from, v };
}

/* ----------------------------------------------------------------- changes */

/**
 * The `n` days ending at index `end` against the mean of the same days
 * `lags` days earlier, over the days where all are present (at least 80% of
 * them). Null when there is not enough history.
 */
export function pairedChange(v: readonly (number | null)[], end: number, n: number, lags: readonly number[]): number | null {
  let cur = 0;
  let base = 0;
  let pairs = 0;
  for (let i = end - n + 1; i <= end; i++) {
    const x = v[i];
    if (i < 0 || x === null || x === undefined) continue;
    let sum = 0;
    let ok = true;
    for (const lag of lags) {
      const y = v[i - lag];
      if (i - lag < 0 || y === null || y === undefined) {
        ok = false;
        break;
      }
      sum += y;
    }
    if (!ok) continue;
    cur += x;
    base += sum / lags.length;
    pairs++;
  }
  if (pairs < Math.ceil(n * 0.8) || base <= 0) return null;
  return cur / base - 1;
}

/** The last `n` days against the same days 52 weeks earlier. */
export const changeOnYear = (d: Daily, endDay: string, n: number) => pairedChange(d.v, dayDiff(d.from, endDay), n, [LAG]);
/** The last `n` days against the average of the same days 52, 104 and 156 weeks earlier. */
export const changeOn3Years = (d: Daily, endDay: string, n = 7) => pairedChange(d.v, dayDiff(d.from, endDay), n, [LAG, 2 * LAG, 3 * LAG]);

/** Total over the days `a`..`b` from the mean of the days present (at least 90% of them), or null. */
function rangeTotal(d: Daily, a: string, b: string): number | null {
  const len = dayDiff(a, b) + 1;
  let sum = 0;
  let n = 0;
  for (let k = 0; k < len; k++) {
    const x = valueOn(d, addDays(a, k));
    if (x === null) continue;
    sum += x;
    n++;
  }
  if (!len || n < Math.ceil(len * 0.9)) return null;
  return (sum / n) * len;
}

/** The same calendar day a year earlier (29 Feb becomes 28 Feb). */
export function sameDayLastYear(day: string): string {
  const y = Number(day.slice(0, 4)) - 1;
  const md = day.slice(5);
  return md === "02-29" && !isLeap(y) ? `${y}-02-28` : `${y}-${md}`;
}

/** 1 Jan to `endDay` against the same calendar days a year earlier. */
export function yearToDate(d: Daily, endDay: string): { total: number | null; change: number | null } {
  const total = rangeTotal(d, `${endDay.slice(0, 4)}-01-01`, endDay);
  const prevEnd = sameDayLastYear(endDay);
  const prev = rangeTotal(d, `${prevEnd.slice(0, 4)}-01-01`, prevEnd);
  return { total, change: total !== null && prev ? total / prev - 1 : null };
}

/** Lowest and highest day of the 364 ending at `endDay`. */
export function range52(d: Daily, endDay: string): { low: number; lowDay: string; high: number; highDay: string; now: number | null } | null {
  let low: { v: number; day: string } | null = null;
  let high: { v: number; day: string } | null = null;
  for (let k = LAG - 1; k >= 0; k--) {
    const day = addDays(endDay, -k);
    const x = valueOn(d, day);
    if (x === null) continue;
    if (!low || x < low.v) low = { v: x, day };
    if (!high || x > high.v) high = { v: x, day };
  }
  if (!low || !high) return null;
  return { low: low.v, lowDay: low.day, high: high.v, highDay: high.day, now: valueOn(d, endDay) };
}

/** Mean of the `n` days ending at `endDay` (days present). */
export function meanOf(d: Daily, endDay: string, n: number): number | null {
  let sum = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const x = valueOn(d, addDays(endDay, -i));
    if (x === null) continue;
    sum += x;
    k++;
  }
  return k ? sum / k : null;
}

/** The 52 week-ending days, oldest first, the last one `anchor`. */
export const weekEnds = (anchor: string) => Array.from({ length: WEEKS }, (_, w) => addDays(anchor, -7 * (WEEKS - 1 - w)));

/* ------------------------------------------------------------------ hourly */

export type HourStats = {
  from: string;
  mw: (number | null)[];
  high: { mw: number; hour: string } | null;
  low: { mw: number; hour: string } | null;
  mean: number | null;
  last: { hour: string; mw: number; h1: number | null; h24: number | null; h168: number | null } | null;
};

/** The last `days` x 24 hours up to the latest hour with a value: high, low, mean, the latest hour and its changes. */
export function hourStats(from: string, mw: readonly (number | null)[], days = HOURLY_DAYS): HourStats | null {
  let li = mw.length - 1;
  while (li >= 0 && (mw[li] === null || mw[li] === undefined)) li--;
  if (li < 0) return null;
  const n = days * 24;
  const start = li - n + 1;
  const win: (number | null)[] = [];
  for (let i = start; i <= li; i++) win.push(i >= 0 ? mw[i] ?? null : null);
  const winFrom = addHours(from, start);
  let high: HourStats["high"] = null;
  let low: HourStats["low"] = null;
  let sum = 0;
  let k = 0;
  win.forEach((x, i) => {
    if (x === null) return;
    const hour = addHours(winFrom, i);
    if (!high || x > high.mw) high = { mw: x, hour };
    if (!low || x < low.mw) low = { mw: x, hour };
    sum += x;
    k++;
  });
  const lastMw = mw[li]!;
  const vs = (lag: number) => {
    const y = li - lag >= 0 ? mw[li - lag] : null;
    return y ? lastMw / y - 1 : null;
  };
  return { from: winFrom, mw: win, high, low, mean: k ? sum / k : null, last: { hour: addHours(from, li), mw: lastMw, h1: vs(1), h24: vs(24), h168: vs(168) } };
}

/* -------------------------------------------------------------- the answer */

export type SeriesStats = {
  id: string;
  label: string;
  kind: SeriesKind;
  /** Latest complete day. */
  end: string | null;
  /** Its value: MWh (power) or people screened (air). */
  day: number | null;
  /** The latest day against the same weekday 52 weeks earlier. */
  dayOnYear: number | null;
  avg7: number | null;
  d7: number | null;
  d28: number | null;
  ytd: number | null;
  ytdTotal: number | null;
  avg3: number | null;
  range: ReturnType<typeof range52>;
  /** Per week of the grid (weekEnds), the 7 days ending then against the same days 52 weeks earlier. */
  weeks: (number | null)[];
  /** Daily values from the first day kept to `end`, rounded. */
  daily: Daily;
  hourly: HourStats | null;
};

export type PowerPassengersResponse = {
  asOf: { power: string | null; air: string | null; hour: string | null };
  weekEnds: string[];
  series: SeriesStats[];
  source: "stored" | "cache" | "live" | "none";
  notes: string[];
  fetchedAt: string;
};

export type SeriesInput = { id: string; label: string; kind: SeriesKind; daily: Daily | null; hourly: { from: string; mw: (number | null)[] } | null };

/** Every series' numbers and the shared week grid. */
export function buildResponse(input: readonly SeriesInput[], meta: { source: PowerPassengersResponse["source"]; notes: string[]; fetchedAt: string }): PowerPassengersResponse {
  const ends = input.map((s) => (s.daily ? lastDay(s.daily) : null));
  const anchor = ends.filter((e): e is string => !!e).sort().pop() ?? null;
  const grid = anchor ? weekEnds(anchor) : [];
  const series: SeriesStats[] = input.map((s, i) => {
    const end = ends[i] ?? null;
    const d = s.daily;
    const hourly = s.hourly ? hourStats(s.hourly.from, s.hourly.mw) : null;
    if (!d || !end) {
      return { id: s.id, label: s.label, kind: s.kind, end: null, day: null, dayOnYear: null, avg7: null, d7: null, d28: null, ytd: null, ytdTotal: null, avg3: null, range: null, weeks: grid.map(() => null), daily: { from: end ?? "", v: [] }, hourly };
    }
    const ytd = yearToDate(d, end);
    const trimmed = d.v.slice(0, dayDiff(d.from, end) + 1).map((x) => (x === null ? null : Math.round(x)));
    return {
      id: s.id,
      label: s.label,
      kind: s.kind,
      end,
      day: valueOn(d, end),
      dayOnYear: changeOnYear(d, end, 1),
      avg7: meanOf(d, end, 7),
      d7: changeOnYear(d, end, 7),
      d28: changeOnYear(d, end, 28),
      ytd: ytd.change,
      ytdTotal: ytd.total,
      avg3: changeOn3Years(d, end, 7),
      range: range52(d, end),
      weeks: grid.map((w) => (w <= end ? changeOnYear(d, w, 7) : null)),
      daily: { from: d.from, v: trimmed },
      hourly,
    };
  });
  const power = series.find((s) => s.id === "US48");
  const air = series.find((s) => s.kind === "air");
  return { asOf: { power: power?.end ?? null, air: air?.end ?? null, hour: power?.hourly?.last?.hour ?? null }, weekEnds: grid, series, ...meta };
}

/* --------------------------------------------------------------- year chart */

/** Position of a day in a 366-day year: 1 Mar is always 60, 29 Feb is 59. */
export function dayOfYear(day: string): number {
  const y = Number(day.slice(0, 4));
  const i = dayDiff(`${y}-01-01`, day);
  return !isLeap(y) && i >= 59 ? i + 1 : i;
}

/** Trailing mean over `n` days (at least 80% of them present). */
export function smooth(v: readonly (number | null)[], n: number): (number | null)[] {
  if (n <= 1) return [...v];
  const out: (number | null)[] = new Array(v.length).fill(null);
  let sum = 0;
  let k = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x !== null && x !== undefined) {
      sum += x;
      k++;
    }
    const drop = i - n >= 0 ? v[i - n] : null;
    if (drop !== null && drop !== undefined) {
      sum -= drop;
      k--;
    }
    if (i >= n - 1 && k >= Math.ceil(n * 0.8)) out[i] = sum / k;
  }
  return out;
}

export type YearLines = {
  year: number;
  /** Per year, 366 values by dayOfYear: the current year, then the three before. */
  lines: { year: number; v: (number | null)[] }[];
  /** Lowest and highest of the earlier years per dayOfYear. */
  band: { lo: (number | null)[]; hi: (number | null)[] };
  /** The current year against 52 weeks earlier, per dayOfYear. */
  onYear: (number | null)[];
};

/** The year chart: the year of `endDay` and the three before, smoothed over `n` days. */
export function yearLines(d: Daily, endDay: string, n: Smoothing): YearLines {
  const year = Number(endDay.slice(0, 4));
  const s = smooth(d.v, n);
  const lines = [year, year - 1, year - 2, year - 3].map((y) => {
    const v: (number | null)[] = new Array(366).fill(null);
    const last = y === year ? endDay : `${y}-12-31`;
    for (let day = `${y}-01-01`; day <= last; day = addDays(day, 1)) {
      const i = dayDiff(d.from, day);
      if (i >= 0 && i < s.length) v[dayOfYear(day)] = s[i] ?? null;
    }
    return { year: y, v };
  });
  const lo: (number | null)[] = new Array(366).fill(null);
  const hi: (number | null)[] = new Array(366).fill(null);
  for (let k = 0; k < 366; k++) {
    for (const l of lines.slice(1)) {
      const x = l.v[k];
      if (x === null || x === undefined) continue;
      lo[k] = lo[k] === null ? x : Math.min(lo[k]!, x);
      hi[k] = hi[k] === null ? x : Math.max(hi[k]!, x);
    }
  }
  const onYear: (number | null)[] = new Array(366).fill(null);
  for (let day = `${year}-01-01`; day <= endDay; day = addDays(day, 1)) {
    const i = dayDiff(d.from, day);
    const x = s[i];
    const y = i - LAG >= 0 ? s[i - LAG] : null;
    if (x !== null && x !== undefined && y) onYear[dayOfYear(day)] = x / y - 1;
  }
  return { year, lines, band: { lo, hi }, onYear };
}

/* ------------------------------------------------------------------ format */

const MINUS = "−";
/** "+3.0%", "−2.3%". */
export function formatPct(x: number | null, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return "";
  const p = x * 100;
  const t = Math.abs(p).toFixed(digits);
  if (Number(t) === 0) return `${(0).toFixed(digits)}%`;
  return `${p > 0 ? "+" : MINUS}${t}%`;
}

/** MWh as "11.09 TWh" or "2,231 GWh". */
export function formatEnergy(mwh: number | null): string {
  if (mwh === null) return "";
  if (mwh >= 1_000_000) return `${(mwh / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TWh`;
  return `${Math.round(mwh / 1000).toLocaleString("en-US")} GWh`;
}

/** People as "2.21M" or "826M". */
export function formatPeople(n: number | null): string {
  if (n === null) return "";
  if (n >= 100_000_000) return `${Math.round(n / 1_000_000).toLocaleString("en-US")}M`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

/** MW as "492.9 GW". */
export const formatGw = (mw: number | null) => (mw === null ? "" : `${(mw / 1000).toFixed(1)} GW`);

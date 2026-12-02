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
 *     mean, as a % change;
 *   - seasonal: the 7-day and 28-day means against the same weeks one year
 *     earlier (52 weeks, 364 days back, so weekdays line up) and against the
 *     mean of the same weeks in the three years before, totals and tankers.
 *     Traffic has seasons (the Bosporus shuts in winter fog and storms), so
 *     "unusual" means unusual for the time of year; the 1-year average is
 *     context only.
 * A day missing from the source is left out of the mean (not counted as 0);
 * a seasonal window needs SEASON_MIN_SHARE of its days.
 *
 * PortWatch's newest day is often incomplete (AIS arrives late): the
 * Bosporus showed 1 transit on 29 Nov 2026 against about 50 a day before.
 * isPartialDay() flags a newest day far below the days before it; the
 * anchor is then the day before, and the partial day is returned on its own
 * so the card can say so. A route that really is near zero (Hormuz in late
 * 2026, 0 to 4 a day) is not flagged, because the days before it are low too.
 *
 * Nowcast: for the days after PortWatch's last complete day (up to
 * yesterday), Falcon's own count from live AIS, calibrated to PortWatch
 * (packages/engine/src/chokepoint-ais, lib/chokepoints/nowcast.ts), fills in
 * as preliminary days: they join the last day, the averages and the series
 * (series.preliminaryFrom marks where they start). PortWatch always wins: a
 * nowcast day only counts while PortWatch has no complete row for it, so a
 * day PortWatch publishes later replaces it on the next read. PortWatch's
 * partial newest day is replaced by the nowcast for that date when there is
 * one. `official` keeps the PortWatch-only numbers.
 */

export type DailyRow = { date: string; total: number; tanker: number };

/** One day of Falcon's AIS count for a chokepoint (stored by the GitHub Actions job). */
export type NowcastDay = {
  date: string;
  /** Commercial ships (cargo and tankers) seen crossing the gate in AIS: an undercount. */
  raw: number;
  rawTanker: number;
  /** raw scaled by the chokepoint's PortWatch calibration; null when coverage is insufficient or the day was not fully watched. */
  estimate: number | null;
  tankerEstimate: number | null;
  factor: number | null;
  status: "ok" | "insufficient" | "incomplete";
};

/** What the nowcast says for a chokepoint's days after PortWatch's last complete day. */
export type NowcastInfo = {
  /** ok: calibrated estimates fill those days; insufficient: AIS coverage too thin to estimate; none: no AIS count for them. */
  status: "ok" | "insufficient" | "none";
  /** The AIS days after PortWatch's last complete day up to yesterday, raw counts kept. */
  days: NowcastDay[];
  factor: number | null;
  /** Days both PortWatch and the AIS count had, behind the factor. */
  overlapDays: number | null;
  /** The share of PortWatch's traffic the AIS count sees (1 / factor). */
  share: number | null;
  /** Why coverage is insufficient, in plain words. */
  reason: string;
};

export type ChokepointStats = {
  /** The last complete day (YYYY-MM-DD) and its counts; null with no rows. `preliminary`: from the AIS nowcast, not PortWatch. */
  lastDay: { date: string; total: number; tanker: number; preliminary?: boolean } | null;
  /** The newest day when it looks incomplete in the source (left out of every number). */
  partial: { date: string; total: number } | null;
  avg7: number | null;
  avg365: number | null;
  tanker7: number | null;
  tanker365: number | null;
  /** (tanker7 / tanker365 - 1) * 100; null when the 1-year tanker mean is 0 or missing. */
  tankerVsYearPct: number | null;
  /** Against the same weeks in earlier years; null with no rows. */
  seasonal: Seasonal | null;
  /**
   * Daily totals for the `seriesDays` ending on the anchor, oldest first; null for a day the source lacks.
   * `tankers` (the same days' tanker transits) is for the server's own use; GET /api/chokepoints leaves it out.
   */
  series: { from: string; totals: (number | null)[]; tankers?: (number | null)[]; preliminaryFrom?: string | null };
};

export const RECENT_DAYS = 7;
export const YEAR_DAYS = 365;
/** Same weeks one year back: 52 weeks, so a Monday compares with a Monday. */
export const SEASON_LAG_DAYS = 364;
export const SEASON_WINDOW_DAYS = 28;
export const SEASON_YEARS = 3;
/** A window's mean needs at least this share of its days in the source. */
export const SEASON_MIN_SHARE = 0.7;
/** Days of history the seasonal numbers need behind the anchor (three years of weeks and a 28-day window), plus one. */
export const HISTORY_DAYS = SEASON_YEARS * SEASON_LAG_DAYS + SEASON_WINDOW_DAYS + 1;

/**
 * The recent 7- and 28-day windows against the same weeks earlier. `*LastYear`:
 * 364 days back; `*Prior3y`: the mean of the same windows 1, 2 and 3 years
 * (of 52 weeks) back, over the years with enough days (`years3y` of them).
 * Percentages are (recent / earlier - 1) * 100.
 */
export type Seasonal = {
  /** The last-year 7-day window's last day (the anchor minus 364 days). */
  lastYearTo: string;
  avg28: number | null;
  tanker28: number | null;
  avg7LastYear: number | null;
  avg28LastYear: number | null;
  tanker7LastYear: number | null;
  tanker28LastYear: number | null;
  vsLastYear7Pct: number | null;
  vsLastYear28Pct: number | null;
  tankerVsLastYear7Pct: number | null;
  tankerVsLastYear28Pct: number | null;
  avg7Prior3y: number | null;
  avg28Prior3y: number | null;
  tanker7Prior3y: number | null;
  tanker28Prior3y: number | null;
  vsPrior3y7Pct: number | null;
  vsPrior3y28Pct: number | null;
  tankerVsPrior3y7Pct: number | null;
  tankerVsPrior3y28Pct: number | null;
  years3y: number;
};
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

const pctVs = (a: number | null, b: number | null) => (a !== null && b ? (a / b - 1) * 100 : null);

/**
 * The seasonal comparison for windows ending on `anchor` from rows keyed by
 * day number (see Seasonal). Pure.
 */
export function seasonalStats(byDay: Map<number, DailyRow>, anchor: string): Seasonal {
  const end = dayNumber(anchor);
  const windowMean = (last: number, days: number, pick: (r: DailyRow) => number): number | null => {
    let sum = 0;
    let n = 0;
    for (let d = last - days + 1; d <= last; d++) {
      const r = byDay.get(d);
      if (!r) continue;
      sum += pick(r);
      n++;
    }
    return n >= Math.ceil(days * SEASON_MIN_SHARE) ? sum / n : null;
  };
  const total = (r: DailyRow) => r.total;
  const tanker = (r: DailyRow) => r.tanker;
  const now = { t7: windowMean(end, 7, total), t28: windowMean(end, SEASON_WINDOW_DAYS, total), k7: windowMean(end, 7, tanker), k28: windowMean(end, SEASON_WINDOW_DAYS, tanker) };
  const back = (years: number) => {
    const last = end - years * SEASON_LAG_DAYS;
    return { t7: windowMean(last, 7, total), t28: windowMean(last, SEASON_WINDOW_DAYS, total), k7: windowMean(last, 7, tanker), k28: windowMean(last, SEASON_WINDOW_DAYS, tanker) };
  };
  const ly = back(1);
  const prior = Array.from({ length: SEASON_YEARS }, (_, i) => back(i + 1));
  const avgOf = (key: keyof typeof ly) => {
    const xs = prior.map((p) => p[key]).filter((x): x is number => x !== null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const p3 = { t7: avgOf("t7"), t28: avgOf("t28"), k7: avgOf("k7"), k28: avgOf("k28") };
  return {
    lastYearTo: dayString(end - SEASON_LAG_DAYS),
    avg28: now.t28,
    tanker28: now.k28,
    avg7LastYear: ly.t7,
    avg28LastYear: ly.t28,
    tanker7LastYear: ly.k7,
    tanker28LastYear: ly.k28,
    vsLastYear7Pct: pctVs(now.t7, ly.t7),
    vsLastYear28Pct: pctVs(now.t28, ly.t28),
    tankerVsLastYear7Pct: pctVs(now.k7, ly.k7),
    tankerVsLastYear28Pct: pctVs(now.k28, ly.k28),
    avg7Prior3y: p3.t7,
    avg28Prior3y: p3.t28,
    tanker7Prior3y: p3.k7,
    tanker28Prior3y: p3.k28,
    vsPrior3y7Pct: pctVs(now.t7, p3.t7),
    vsPrior3y28Pct: pctVs(now.t28, p3.t28),
    tankerVsPrior3y7Pct: pctVs(now.k7, p3.k7),
    tankerVsPrior3y28Pct: pctVs(now.k28, p3.k28),
    years3y: prior.filter((p) => p.t7 !== null).length,
  };
}

/** PortWatch's last complete day: the newest row, or the one before it when the newest is partial. */
export function lastCompleteDate(input: DailyRow[]): string | null {
  const rows = normalizeRows(input);
  const complete = isPartialDay(rows) ? rows.slice(0, -1) : rows;
  return complete[complete.length - 1]?.date ?? null;
}

/** The nowcast days that count: after PortWatch's last complete day, up to `through`, with an estimate. */
export function preliminaryDays(nowcast: NowcastDay[], lastFinal: string | null, through: string | null): NowcastDay[] {
  return nowcast
    .filter((d) => (!lastFinal || d.date > lastFinal) && (!through || d.date <= through) && d.status === "ok" && d.estimate !== null)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * The statistics for one chokepoint from its PortWatch daily rows (any
 * order), with Falcon's AIS nowcast days (up to `through`) filling in after
 * PortWatch's last complete day.
 */
export function chokepointStats(input: DailyRow[], seriesDays = 90, nowcast: NowcastDay[] = [], through: string | null = null): ChokepointStats {
  const rows = normalizeRows(input);
  const empty: ChokepointStats = { lastDay: null, partial: null, avg7: null, avg365: null, tanker7: null, tanker365: null, tankerVsYearPct: null, seasonal: null, series: { from: "", totals: [] } };
  if (!rows.length) return empty;

  let partialRow = isPartialDay(rows) ? rows[rows.length - 1]! : null;
  const finals = partialRow ? rows.slice(0, -1) : rows;
  const prelim = preliminaryDays(nowcast, finals[finals.length - 1]?.date ?? null, through);
  // The nowcast's number for PortWatch's partial day replaces it.
  if (partialRow && prelim.some((p) => p.date === partialRow!.date)) partialRow = null;
  const complete: (DailyRow & { preliminary?: boolean })[] = [...finals, ...prelim.map((p) => ({ date: p.date, total: p.estimate!, tanker: p.tankerEstimate ?? 0, preliminary: true }))];
  if (!complete.length) return { ...empty, partial: partialRow ? { date: partialRow.date, total: partialRow.total } : null };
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

  const prelimFrom = prelim[0]?.date ?? null;
  return {
    lastDay: { date: anchor.date, total: anchor.total, tanker: anchor.tanker, ...(anchor.preliminary ? { preliminary: true } : {}) },
    partial: partialRow ? { date: partialRow.date, total: partialRow.total } : null,
    avg7: mean(recent, (r) => r.total),
    avg365: mean(year, (r) => r.total),
    tanker7,
    tanker365,
    tankerVsYearPct: tanker7 !== null && tanker365 ? (tanker7 / tanker365 - 1) * 100 : null,
    seasonal: seasonalStats(byDay, anchor.date),
    series: { from: n ? dayString(end - n + 1) : anchor.date, totals, tankers, ...(prelimFrom ? { preliminaryFrom: prelimFrom } : {}) },
  };
}

/**
 * The nowcast summary for a chokepoint: its AIS days after PortWatch's last
 * complete day up to `through`, and whether they carry estimates.
 */
export function nowcastInfo(
  nowcast: NowcastDay[],
  lastFinal: string | null,
  through: string | null,
  calibration: { factor: number | null; overlapDays: number | null; share: number | null; reason: string } | null,
): NowcastInfo {
  const days = nowcast.filter((d) => (!lastFinal || d.date > lastFinal) && (!through || d.date <= through)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const usable = days.filter((d) => d.status === "ok" && d.estimate !== null);
  const status: NowcastInfo["status"] = usable.length ? "ok" : days.some((d) => d.status === "insufficient") ? "insufficient" : "none";
  return {
    status,
    days,
    factor: calibration?.factor ?? null,
    overlapDays: calibration?.overlapDays ?? null,
    share: calibration?.share ?? null,
    reason: status === "insufficient" ? calibration?.reason || "AIS coverage too thin" : "",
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
  /** PortWatch's own numbers, without the nowcast days (the stats above include them). */
  official?: Pick<ChokepointStats, "lastDay" | "partial" | "avg7" | "avg365" | "tanker7" | "tanker365" | "tankerVsYearPct" | "seasonal">;
  /** Falcon's AIS nowcast for the days after PortWatch's last complete day. */
  nowcast?: NowcastInfo;
};

export type ChokepointsResponse = {
  /** The newest date in the PortWatch layer (it may be a partial day). */
  dataThrough: string | null;
  recentDays: number;
  yearDays: number;
  seriesDays: number;
  chokepoints: Chokepoint[];
  source: { name: string; url: string; terms: string; layer: string };
  /** Falcon's own preliminary count for the recent days PortWatch has not published (absent when there is none). */
  nowcastSource?: { name: string; basedOn: string; url: string; through: string | null; computedAt: string | null; note: string };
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

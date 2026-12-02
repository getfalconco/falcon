/**
 * The series on the Power and travel page (Database > Power and
 * travel): electricity demand per EIA-930 respondent (the Hourly
 * Electric Grid Monitor) and TSA checkpoint travel numbers. Pure.
 *
 * Respondent codes are EIA's: US48 and CAL are EIA's own regional sums
 * (Lower 48, California), the rest are balancing authorities.
 */

export type SeriesKind = "power" | "air";
export type SeriesDef = { id: string; label: string; kind: SeriesKind };

export const POWER_SERIES: readonly SeriesDef[] = [
  { id: "US48", label: "Lower 48 states", kind: "power" },
  { id: "PJM", label: "PJM Mid-Atlantic", kind: "power" },
  { id: "ERCO", label: "ERCOT Texas", kind: "power" },
  { id: "MISO", label: "MISO Midwest", kind: "power" },
  { id: "CAL", label: "California", kind: "power" },
  { id: "SWPP", label: "Southwest Power Pool", kind: "power" },
  { id: "NYIS", label: "New York", kind: "power" },
  { id: "ISNE", label: "New England", kind: "power" },
  { id: "SOCO", label: "Southern Company", kind: "power" },
  { id: "TVA", label: "Tennessee Valley", kind: "power" },
];

export const AIR_SERIES: SeriesDef = { id: "TSA", label: "Air passengers", kind: "air" };

export const ALL_SERIES: readonly SeriesDef[] = [...POWER_SERIES, AIR_SERIES];

export const RESPONDENTS: readonly string[] = POWER_SERIES.map((s) => s.id);

/** First day kept: three full years before the current one, for the 3-year average and the year chart. */
export const HISTORY_FROM = "2023-01-01";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
export const addUtcDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** Whole days from `a` to `b` (UTC dates). */
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
/** "2026-12-02T14:00:00Z" + n hours. */
export const addHours = (hour: string, n: number) => new Date(Date.parse(hour) + n * HOUR_MS).toISOString().slice(0, 13) + ":00:00Z";
/** Whole hours from `a` to `b`. */
export const hourDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / HOUR_MS);

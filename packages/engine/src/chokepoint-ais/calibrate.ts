/**
 * From Falcon's own AIS crossings to a daily nowcast per chokepoint. Pure.
 *
 * Open Waters hears only part of the world's AIS traffic, and unevenly
 * (dense at Dover and Malacca, nothing at Hormuz or Suez in late 2026), so
 * raw counts undercount. Each chokepoint gets a scale factor from the days
 * where both our count and IMF PortWatch's exist:
 *
 *   factor(D) = median over overlap days d of PortWatch(d) / ours(d)
 *
 * with overlap days in the CALIBRATION_DAYS before D (point in time: never D
 * itself or later), only days PortWatch has complete and days our job
 * watched for at least MIN_OBSERVED_HOURS. The nowcast for D is
 * round(ours(D) * factor(D)). The factor is refused, and the day marked
 * "insufficient", when:
 *   - fewer than MIN_OVERLAP_DAYS overlap days;
 *   - our median daily count over them is under MIN_RAW_MEDIAN (a ratio of
 *     small counts is noise: Hormuz at 2 a day);
 *   - more than MAX_ZERO_SHARE of them have 0 from us while PortWatch has
 *     traffic (coverage drops out);
 *   - the ratios scatter: (q3 - q1) / median above MAX_DISPERSION;
 *   - the factor is above MAX_FACTOR (we see under a tenth of the traffic).
 * A day we watched for less than MIN_OBSERVED_HOURS is "incomplete" (today,
 * or a job outage) and gets no estimate.
 *
 * PortWatch counts commercial ships only (container, dry bulk, general
 * cargo, ro-ro, tanker), so "ours" is AIS ship types 70 to 89 (cargo and
 * tanker); other types are kept as n_other and not compared.
 */

export const CALIBRATION_DAYS = 28;
export const MIN_OVERLAP_DAYS = 7;
export const MIN_RAW_MEDIAN = 4;
export const MAX_ZERO_SHARE = 0.2;
export const MAX_DISPERSION = 0.6;
export const MAX_FACTOR = 10;
export const MIN_OBSERVED_HOURS = 20;

export type OurDay = { date: string; raw: number; rawTanker: number; observedHours: number };
export type PortWatchDay = { date: string; total: number; tanker: number };

export type Calibration = {
  factor: number | null;
  status: "ok" | "insufficient";
  /** Why it was refused, in plain words; empty when ok. */
  reason: string;
  overlapDays: number;
  rawMedian: number | null;
  ratioMedian: number | null;
  ratioQ1: number | null;
  ratioQ3: number | null;
  dispersion: number | null;
  zeroDays: number;
  /** 1 / factor: the share of PortWatch's traffic our AIS sees. */
  share: number | null;
};

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const dayStr = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => dayStr(dayNum(d) + n);

export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * The factor for `target` from the days before it. `ours` and `pw` keyed by
 * date; `pwThrough` is PortWatch's last complete day (days after it are not
 * used even when a row exists, since PortWatch's newest day is often partial).
 */
export function calibrate(target: string, ours: Map<string, OurDay>, pw: Map<string, PortWatchDay>, pwThrough: string | null): Calibration {
  const ratios: number[] = [];
  const raws: number[] = [];
  let zeroDays = 0;
  let overlap = 0;
  for (let d = addDays(target, -CALIBRATION_DAYS); d < target; d = addDays(d, 1)) {
    if (!pwThrough || d > pwThrough) break;
    const o = ours.get(d);
    const p = pw.get(d);
    if (!o || !p || o.observedHours < MIN_OBSERVED_HOURS) continue;
    overlap++;
    raws.push(o.raw);
    if (o.raw === 0) {
      if (p.total > 0) zeroDays++;
      continue;
    }
    ratios.push(p.total / o.raw);
  }
  ratios.sort((a, b) => a - b);
  raws.sort((a, b) => a - b);
  const rawMedian = raws.length ? quantile(raws, 0.5) : null;
  const med = ratios.length ? quantile(ratios, 0.5) : null;
  const q1 = ratios.length ? quantile(ratios, 0.25) : null;
  const q3 = ratios.length ? quantile(ratios, 0.75) : null;
  const dispersion = med && q1 !== null && q3 !== null ? (q3 - q1) / med : null;
  const base = {
    overlapDays: overlap,
    rawMedian,
    ratioMedian: med === null ? null : r3(med),
    ratioQ1: q1 === null ? null : r3(q1),
    ratioQ3: q3 === null ? null : r3(q3),
    dispersion: dispersion === null ? null : r3(dispersion),
    zeroDays,
  };
  const refuse = (reason: string): Calibration => ({ ...base, factor: null, status: "insufficient", reason, share: null });
  if (overlap < MIN_OVERLAP_DAYS) return refuse(`${overlap} overlap days with PortWatch, need ${MIN_OVERLAP_DAYS}`);
  if (rawMedian === null || rawMedian < MIN_RAW_MEDIAN) return refuse(`AIS sees a median of ${rawMedian ?? 0} transits a day, need ${MIN_RAW_MEDIAN}`);
  if (zeroDays / overlap > MAX_ZERO_SHARE) return refuse(`AIS saw nothing on ${zeroDays} of ${overlap} days PortWatch had traffic`);
  if (med === null || dispersion === null) return refuse("no usable days");
  if (dispersion > MAX_DISPERSION) return refuse(`daily ratio too unstable (spread ${dispersion.toFixed(2)})`);
  if (med > MAX_FACTOR) return refuse(`AIS sees only ${Math.round(100 / med)}% of PortWatch's count`);
  return { ...base, factor: r3(med), status: "ok", reason: "", share: r3(1 / med) };
}

export type NowcastRow = {
  chokepointId: string;
  date: string;
  raw: number;
  rawTanker: number;
  rawCargo: number;
  rawOther: number;
  /** Commercial crossings by direction label. */
  byDirection: Record<string, number>;
  /** Commercial crossings by length class. */
  bySize: Record<string, number>;
  observedHours: number;
  calibrated: number | null;
  calibratedTanker: number | null;
  factor: number | null;
  status: "ok" | "insufficient" | "incomplete";
  coverage: Calibration;
};

export type DayCounts = Omit<NowcastRow, "calibrated" | "calibratedTanker" | "factor" | "status" | "coverage">;

/** The nowcast row for one chokepoint and day from its counts and calibration. */
export function nowcastRow(c: DayCounts, cal: Calibration): NowcastRow {
  if (c.observedHours < MIN_OBSERVED_HOURS)
    return { ...c, calibrated: null, calibratedTanker: null, factor: cal.factor, status: "incomplete", coverage: cal };
  if (cal.status !== "ok" || cal.factor === null)
    return { ...c, calibrated: null, calibratedTanker: null, factor: null, status: "insufficient", coverage: cal };
  return { ...c, calibrated: Math.round(c.raw * cal.factor), calibratedTanker: Math.round(c.rawTanker * cal.factor), factor: cal.factor, status: "ok", coverage: cal };
}

/* ---------------------------------------------------------------- observed hours */

/** Hours of `[from, to)` (epoch ms) windows falling on each UTC day, overlaps merged. */
export function observedHoursByDay(windows: { from: number; to: number }[]): Map<string, number> {
  const sorted = windows.filter((w) => w.to > w.from).sort((a, b) => a.from - b.from);
  const merged: { from: number; to: number }[] = [];
  for (const w of sorted) {
    const last = merged[merged.length - 1];
    if (last && w.from <= last.to) last.to = Math.max(last.to, w.to);
    else merged.push({ ...w });
  }
  const out = new Map<string, number>();
  for (const w of merged) {
    for (let d = Math.floor(w.from / DAY_MS); d * DAY_MS < w.to; d++) {
      const lo = Math.max(w.from, d * DAY_MS);
      const hi = Math.min(w.to, (d + 1) * DAY_MS);
      if (hi > lo) out.set(dayStr(d), (out.get(dayStr(d)) ?? 0) + (hi - lo) / 3_600_000);
    }
  }
  return out;
}

/* ---------------------------------------------------------------- categories */

export type Category = "tanker" | "cargo" | "other";

/** AIS ship type to PortWatch's split: 80-89 tanker, 70-79 cargo (container, bulk, general cargo, ro-ro), else other. */
export function categoryOf(type: number | null): Category {
  if (type !== null && type >= 80 && type <= 89) return "tanker";
  if (type !== null && type >= 70 && type <= 79) return "cargo";
  return "other";
}

export function sizeClass(lengthM: number | null): string {
  if (!lengthM || lengthM <= 0) return "unknown";
  if (lengthM < 150) return "under 150 m";
  if (lengthM < 250) return "150 to 250 m";
  return "250 m and over";
}

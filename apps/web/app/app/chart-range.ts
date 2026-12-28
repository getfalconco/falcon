/** The performance chart in numbers, without any drawing: its periods, and the range picked on it. */

import { closes, type Point } from "./portfolio";

export const PERIODS = ["1D", "7D", "1M", "6M", "YTD", "1Y", "MAX"] as const;
export type Period = (typeof PERIODS)[number];

/** At each open and close, or at the closes alone. There are no prices from during the day. */
export type Step = "half" | "day";

/** The finer one first. */
const STEPS: { step: Step; pick: (points: Point[]) => Point[] }[] = [
  { step: "half", pick: (points) => points.filter((p, i) => p.time === "09:30" || p.date !== points[i + 1]?.date) },
  { step: "day", pick: closes },
];

/** Where a period begins in a list of closes, or null when they do not reach back that far. */
function startOf(period: Period, days: string[]): number | null {
  if (period === "1D") return days.length > 1 ? days.length - 2 : null;
  const last = days[days.length - 1];
  const before = (date: string) => days.findLastIndex((d) => d <= date);
  if (period === "YTD") return Math.max(0, before(`${Number(last.slice(0, 4)) - 1}-12-31`));
  const from = new Date(last);
  if (period === "7D") from.setUTCDate(from.getUTCDate() - 7);
  else {
    const day = from.getUTCDate();
    from.setUTCMonth(from.getUTCMonth() - { "1M": 1, "6M": 6, "1Y": 12, MAX: 0 }[period]);
    // A month without that day, like February 31, ends on its last one.
    if (from.getUTCDate() !== day) from.setUTCDate(0);
  }
  const start = before(from.toISOString().slice(0, 10));
  return start >= 0 ? start : null;
}

/**
 * The points of a period, or null when there are not enough. It starts from a close: for 1D the one before the last
 * trading day, for the others that of the last trading day on or before the same date a week, a month or a year
 * earlier. When nothing lies that far back, YTD and MAX start from the very first point.
 *
 * Every period has a point at each open and close; where no open is known, at the closes. 1D is then three points: the
 * close before, the open and the close. Without the open there is no chart in it.
 */
export function pointsOf(period: Period, points: Point[]): { points: Point[]; step: Step } | null {
  if (points.length < 2) return null;
  const days = closes(points);
  const start = period === "MAX" ? 0 : startOf(period, days.map((d) => d.date));
  if (start === null) return null;
  const fromTheFirst = period === "MAX" || (period === "YTD" && start === 0 && days[0].date.slice(0, 4) === points[points.length - 1].date.slice(0, 4));
  const inside = fromTheFirst ? points : points.slice(points.indexOf(days[start]));
  for (const [i, { step, pick }] of STEPS.entries()) {
    const picked = pick(inside);
    // A step counts only if it shows more than the next longer one.
    if (STEPS[i + 1]?.pick(inside).length === picked.length) continue;
    return picked.length < 2 || (period === "1D" && step === "day") ? null : { points: picked, step };
  }
  return null;
}

/** Two points of the chart by their place in the data: where the drag began, and the end that moves. */
export type Range = { from: number; to: number };

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/** The point nearest to a place on the plot. The first one is drawn one pixel in. */
export const indexAt = (x: number, perPoint: number, last: number) => clamp(Math.round((x - 1) / perPoint), 0, last);

/** Left to right, whichever way it was dragged. */
export const inOrder = ({ from, to }: Range): Range => ({ from: Math.min(from, to), to: Math.max(from, to) });

/** The range at the same two moments in other data, or null when one of them is gone. */
export function sameRange({ from, to }: Range, before: string[], after: string[]): Range | null {
  const range = { from: after.indexOf(before[from]), to: after.indexOf(before[to]) };
  return range.from < 0 || range.to < 0 ? null : range;
}

/** The range with the grabbed end as the one that moves, or null when neither end is within reach. */
export function grab(range: Range, x: number, place: (index: number) => number, reach: number): Range | null {
  const from = Math.abs(place(range.from) - x);
  const to = Math.abs(place(range.to) - x);
  if (Math.min(from, to) > reach) return null;
  return from < to ? { from: range.to, to: range.from } : range;
}

/** Where the bar over a range sits: a box centered on each end, never narrower than `least`, never outside the plot. */
export function barOver(left: number, right: number, box: number, least: number, plotWidth: number) {
  const start = Math.max(0, left - box / 2);
  const end = Math.min(plotWidth, right + box / 2);
  const width = Math.min(plotWidth, Math.max(least, end - start));
  return { left: width > end - start ? clamp((left + right - width) / 2, 0, plotWidth - width) : start, width };
}

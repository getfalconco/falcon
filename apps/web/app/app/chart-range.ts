/** The ranges of the chart on the Portfolio page, and the sentence that goes with one. No drawing here. */
import { direction, longDate, money, percent, ratio } from "./portfolio";

export const RANGES = ["1W", "1M", "6M", "All"] as const;
export type Range = (typeof RANGES)[number];

/** What the portfolio was worth at the close of a trading day. */
export type DayValue = { date: string; value: number };

/** The same date some months earlier. A month without that day, like February 31, ends on its last one. */
export function monthsBefore(day: string, months: number): string {
  const from = new Date(`${day}T00:00:00Z`);
  const date = from.getUTCDate();
  from.setUTCMonth(from.getUTCMonth() - months);
  if (from.getUTCDate() !== date) from.setUTCDate(0);
  return from.toISOString().slice(0, 10);
}

/** The days of a range, oldest first. It begins on the same date a week or some months earlier, or on the next trading day; with a shorter history, on the first day there is. */
export function daysIn(range: Range, days: DayValue[]): DayValue[] {
  if (range === "All" || days.length === 0) return days;
  const last = days[days.length - 1].date;
  const first = range === "1W" ? new Date(Date.parse(last) - 7 * 86_400_000).toISOString().slice(0, 10) : monthsBefore(last, { "1M": 1, "6M": 6 }[range]);
  return days.filter((d) => d.date >= first);
}

/** "Up 1.21%", "since June 22. Last day" and "+$188.92", each with the color of its number. What rounds to zero is no change. */
export function summaryOf(days: DayValue[], lastDay: number) {
  const [first, last] = [days[0], days[days.length - 1]];
  const change = percent(ratio(last.value - first.value, first.value));
  const tone = direction(change);
  const today = money(lastDay, { plus: true });
  const year = first.date.slice(0, 4);
  return {
    change: tone === "flat" ? "No change" : `${tone === "gain" ? "Up" : "Down"} ${change.replace("-", "")}`,
    tone,
    since: `since ${longDate(first.date)}${year === last.date.slice(0, 4) ? "" : `, ${year}`}. Last day`,
    lastDay: today,
    lastTone: direction(today),
  } as const;
}

/** The point nearest to a place on the plot. The first one is drawn one pixel in. */
export const indexAt = (x: number, perPoint: number, last: number) => Math.max(0, Math.min(last, Math.round((x - 1) / perPoint)));

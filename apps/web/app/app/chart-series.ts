/** The line on the performance chart, whatever it stands for. */
import { ratio, type Holding, type Point } from "./portfolio";

export type SeriesPoint = {
  date: string;
  time: string;
  at: string;
  /** In dollars, against any fixed level: only its changes are shown. Null before there is anything to show. */
  profit: number | null;
  /** What a change from this point on is a share of. */
  base: number;
};

const moment = ({ date, time, at }: Point) => ({ date, time, at });

/** The portfolio itself: a change is measured against its value where the change begins, so it is the real return. */
export const portfolioSeries = (points: Point[]): SeriesPoint[] => points.map((p) => ({ ...moment(p), profit: p.value, base: p.value }));

/** Of points of a portfolio, their places among all of them. */
export const placesIn = (all: Point[]) => {
  const places = new Map(all.map((p, i) => [p, i]));
  return (p: Point) => places.get(p)!;
};

/** A holding's profit at a point of the portfolio, by its place among all of them. */
export const profitAt = ({ from, profits }: Holding, index: number) => (index < from ? null : profits[Math.min(profits.length - 1, index - from)]);

/**
 * What one holding earned: a change is measured against what its shares were worth where the change begins, so over
 * its whole life against what was put in, and over a day like today's P&L in the table. Money from a trim stays in
 * the profit. It begins at zero, at the last point before it was opened.
 */
export const holdingSeries = (points: Point[], all: Point[], holding: Holding): SeriesPoint[] => {
  const place = placesIn(all);
  return points.map((p) => {
    const i = place(p);
    return { ...moment(p), profit: profitAt(holding, i), base: holding.worth[i - holding.from] ?? 0 };
  });
};

/**
 * What some of the holdings earned together. A change is measured against the whole portfolio where it begins, so it is
 * their part of the portfolio's own return, and the parts of all holdings add up to it.
 */
export const selectionSeries = (points: Point[], all: Point[], holdings: Holding[]): SeriesPoint[] => {
  const place = placesIn(all);
  return points.map((p) => ({ ...moment(p), profit: holdings.reduce((sum, h) => sum + (profitAt(h, place(p)) ?? 0), 0), base: p.value }));
};

/** The change between two points of a series, in dollars or as a share. */
export function changeOf(series: SeriesPoint[], unit: "usd" | "percent", from: number, to: number): number {
  const change = (series[to].profit ?? 0) - (series[from].profit ?? 0);
  return unit === "usd" ? change : ratio(change, series[from].base);
}

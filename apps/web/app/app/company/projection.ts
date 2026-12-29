/**
 * The Falcon projection on a company's page: how wide the prices of the next months may lie, in words and as a fan. From
 * prices, so only for those who may see them. The model and its test are in research/projection/REPORT.md.
 *
 * It is a width and not a direction, and the words have to stay that way: no target, nothing that a price "will" do.
 */
import { newShares, type Splits } from "@/lib/falcon/financials";
import { monthsBefore } from "../chart-range";
import { fullDate } from "../portfolio";
import type { Points, Projection } from "../projection/read";
import { about, stepOf } from "./bars";
import type { Closes } from "./prices";

/** What was locked for one company, in the shares of its day. `none`: why there is no projection. */
export type Locked = Pick<Projection, "day" | "close" | "late" | "months3" | "months12"> | { none: string };
export type { Points };

/**
 * The final test of version 2, once and on days it had never seen (research/projection/final.json, company.test.ts compares).
 * `better`: than a range made from the stock's own past moves alone.
 */
export const TESTED = { half: 0.48, most: 0.79, outcomes: 175_795, better: 0.01 };

export const inWords = (when: string, p: Points) => `In ${when}: middle ${about(p.p50)}. Half of the outcomes lie between ${about(p.p25)} and ${about(p.p75)}, 8 of 10 between ${about(p.p10)} and ${about(p.p90)}.`;

/** The same in the shares of the last day of the prices, or null when a split since then is not known. */
export function inTodaysShares(locked: Extract<Locked, { close: number }>, splits: Splits) {
  const n = newShares(splits, locked.day, splits.days[splits.days.length - 1]);
  if (n === null) return null;
  const by = (p: Points): Points => ({ p10: p.p10 / n, p25: p.p25 / n, p50: p.p50 / n, p75: p.p75 / n, p90: p.p90 / n });
  return { ...locked, close: locked.close / n, months3: by(locked.months3), months12: by(locked.months12) };
}

const [SHORT, LONG] = [63, 252];
/** The fan is not drawn higher than so many times the close: with a few tiny stocks nothing else could be seen. */
export const CAP = 5;

/** All places in percent of the box, from the left and from the top. */
export type Fan = {
  day: string;
  /** The line of the last year up to its day, and of the days since. */
  before: string;
  since: string | null;
  most: string;
  half: string;
  middle: string;
  now: number;
  months3: number;
  levels: { at: number; value: number }[];
  /** Where the year before begins, and its closes for whoever points at them. */
  from: string;
  past: { at: number; day: string; close: number }[];
  /** From where on it is not drawn, when it is cut off. */
  capped: number | null;
  ends: { months3: Points; months12: Points; close: number };
};

/** Drawn between today, 3 and 12 months as widths grow with time: fast at first, then slower. Only those two are projected. */
const grown = (close: number, short: number, long: number, sessions: number) => {
  const [a, b] = [Math.log(short / close), Math.log(long / close)];
  const root = Math.sqrt(sessions);
  return close * Math.exp(sessions <= SHORT ? (a * root) / Math.sqrt(SHORT) : a + ((b - a) * (root - Math.sqrt(SHORT))) / (Math.sqrt(LONG) - Math.sqrt(SHORT)));
};

/** Null when there are no closes up to its day. */
export function fanOf(all: Closes, locked: NonNullable<ReturnType<typeof inTodaysShares>>): Fan | null {
  const end = all.days.findLastIndex((d) => d <= locked.day);
  if (end < 1) return null;
  const year = Math.max(0, all.days.findIndex((d) => d >= monthsBefore(locked.day, 12)));
  const start = Math.max(year, ...all.cuts.filter((c) => c <= end));
  const line = all.closes.map((close, i) => ({ i, close })).filter((p): p is { i: number; close: number } => p.close !== null && p.i >= start);
  const [before, since] = [line.filter((p) => p.i <= end), line.filter((p) => p.i >= end)];
  if (before.length === 0) return null;
  const { close, months3, months12 } = locked;
  const closes = line.map((p) => p.close);
  const highest = Math.max(months3.p90, months12.p90);
  const top = Math.max(...closes, close, Math.min(highest, close * CAP));
  const low = Math.min(...closes, months3.p10, months12.p10);
  const step = stepOf(top - low || top);
  const [from, to] = [Math.max(0, Math.floor(low / step)), Math.ceil(top / step - 1e-9)];
  const sessions = LONG + Math.max(1, end - start);
  const x = (i: number) => (100 * (i - start)) / sessions;
  const y = (n: number) => Math.max(0, 100 * (1 - (n / step - from) / (to - from)));
  const spot = (i: number, n: number) => `${x(i).toFixed(2)} ${y(n).toFixed(2)}`;
  const path = (points: string[]) => (points.length > 0 ? `M${points.join("L")}` : "");
  const times = Array.from({ length: 43 }, (_, i) => i * 6);
  const edge = (p: keyof Points) => times.map((t) => spot(end + t, grown(close, months3[p], months12[p], t)));
  const band = (lower: keyof Points, upper: keyof Points) => `${path([...edge(upper), ...edge(lower).reverse()])}Z`;
  return {
    day: locked.day,
    before: path(before.map((p) => spot(p.i, p.close))),
    since: since.length > 1 ? path(since.map((p) => spot(p.i, p.close))) : null,
    most: band("p10", "p90"),
    half: band("p25", "p75"),
    middle: path(edge("p50")),
    now: x(end),
    months3: x(end + SHORT),
    levels: Array.from({ length: to - from + 1 }, (_, i) => ({ at: y((from + i) * step), value: (from + i) * step })),
    from: all.days[start],
    past: line.map((p) => ({ at: x(p.i), day: all.days[p.i], close: p.close })),
    capped: highest > to * step ? to * step : null,
    ends: { months3, months12, close },
  };
}

export type Projected = { none: string } | { day: string; late: boolean; words: [string, string]; fan: Fan | null };
export function projectedOf(locked: Locked | null, all: Closes | null, splits: Splits): Projected {
  if (!locked) return { none: "There is no projection for this company yet. Falcon locks new ones once a week." };
  if ("none" in locked) return { none: /projection/i.test(locked.none) ? locked.none : `There is no projection. ${locked.none}` };
  const now = inTodaysShares(locked, splits);
  if (!now) return { none: `The projection of ${fullDate(locked.day)} cannot be shown: there was a split since then that Falcon is not sure of.` };
  return { day: locked.day, late: locked.late, words: [inWords("3 months", now.months3), inWords("12 months", now.months12)], fan: all && fanOf(all, now) };
}

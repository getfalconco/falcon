/** Where bars and lines stand in a chart. For the browser too, so nothing here reads anything. */

import { money } from "../portfolio";

/** Below a dollar two digits are not enough. */
export const price = (n: number) => money(n, { decimals: n < 1 ? 4 : 2 });
/** A number of a scale, with as many digits as its steps need. */
export const level = (n: number, step: number) => money(n, { decimals: Number.isInteger(step) ? 0 : Math.abs(step * 100 - Math.round(step * 100)) < 1e-6 ? 2 : 4 });

/** "Sep 2026", for a quarter and a year alike: many years do not end in December. */
export const endName = (end: string) => new Date(`${end}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** The first round step (1, 2, 2.5 or 5 times a power of ten) that splits a range into at most `parts`. */
export function stepOf(range: number, parts = 4) {
  const power = 10 ** Math.floor(Math.log10(range / parts));
  return [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n * parts >= range * 0.999)!;
}

export type Point = { x: number; y: number };
/**
 * Squares that would lie on each other are drawn as one: each of `all`, from the left, joins the first one that is nearer
 * than `apart` in both directions, else it is one of its own. All in pixels. So no two that are drawn touch each other.
 */
export function squaresOf<T>(all: readonly T[], place: (one: T) => Point, apart: number): (Point & { of: T[] })[] {
  const squares: (Point & { of: T[] })[] = [];
  for (const one of all) {
    const { x, y } = place(one);
    const near = squares.find((s) => Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) < apart);
    if (near) near.of.push(one);
    else squares.push({ x, y, of: [one] });
  }
  return squares;
}

/** The lowest of the days that something so wide covers when it stands in the middle of day `i`. `slot`: how wide a day is. */
export const lowUnder = (lows: readonly number[], i: number, wide: number, slot: number) => {
  const beside = Math.max(0, Math.ceil((wide / slot - 1) / 2));
  return Math.min(...lows.slice(Math.max(0, i - beside), i + beside + 1));
};

export type Bars = { /** From the top, in percent of the height. */ zero: number; levels: { at: number; value: number }[]; bars: ({ top: number; height: number; below: boolean } | null)[] };
/** Bars from zero up, or down for less than zero. Null when nothing is known. */
export function barsOf(values: (number | null)[]): Bars | null {
  const there = values.filter((v): v is number => v !== null);
  if (there.length === 0) return null;
  const [low, high] = [Math.min(0, ...there), Math.max(0, ...there)];
  const step = stepOf(high - low || 1, 3);
  const [from, to] = [Math.floor(low / step + 1e-9), Math.max(Math.ceil(high / step - 1e-9), low < 0 ? 0 : 1)];
  const y = (v: number) => 100 * (1 - (v / step - from) / (to - from));
  return {
    zero: y(0),
    levels: Array.from({ length: to - from + 1 }, (_, i) => ({ at: y((from + i) * step), value: (from + i) * step })),
    bars: values.map((v) => (v === null ? null : { top: Math.min(y(v), y(0)), height: Math.abs(y(v) - y(0)), below: v < 0 })),
  };
}

const UNITS = [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]] as const;
/** The unit in which numbers up to this size are read: [1e9, "billion"], or [1, ""]. */
export const unitOf = (most: number): readonly [by: number, word: string] => UNITS.find(([by]) => Math.abs(most) >= by) ?? [1, ""];
/** "$24.4 billion", "$245 thousand", "EUR 1.2 million" */
export function amount(n: number, currency = "USD") {
  // What rounds up to a thousand of a unit is one of the next.
  const [by, word] = unitOf(Number(n.toPrecision(3)));
  const shown = Math.abs(n) / by;
  return `${n < 0 ? "-" : ""}${currency === "USD" ? "$" : `${currency} `}${shown.toLocaleString("en-US", { maximumFractionDigits: shown < 100 && by >= 1e6 ? 1 : 0 })}${word && ` ${word}`}`;
}

/** The most digits behind the point that a small number gets. */
const MOST_DIGITS = 3;
/**
 * A number with so many digits behind the point. One that is not zero never reads as zero: it gets more digits, up to
 * three, and below that "<0.001". Zero has no minus.
 */
export function legible(n: number, digits: number, { after = "", plus = false } = {}): string {
  const most = Math.max(digits, MOST_DIGITS);
  for (let d = digits; d <= most; d++) {
    const text = (n || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    if (n === 0 || /[1-9]/.test(text)) return `${plus && n > 0 ? "+" : ""}${text}${after}`;
  }
  return `${n < 0 ? ">-" : "<"}${(10 ** -most).toFixed(most)}${after}`;
}

/** A price of the forecast, as its table counts them (../forecast): in whole dollars for a share from $50 on, in cents below. `close`: that of the day it starts from. */
export const priceAt = (close: number) => (n: number) => money(n, { decimals: close >= 50 ? 0 : close < 1 ? 4 : 2 });

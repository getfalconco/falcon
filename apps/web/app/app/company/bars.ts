/** Where bars and lines stand in a chart. For the browser too, so nothing here reads anything. */

import { money } from "../portfolio";

/** Below a dollar two digits are not enough. */
export const price = (n: number) => money(n, { decimals: n < 1 ? 4 : 2 });
/** Nobody knows a range to a hundredth of a cent. */
export const about = (n: number) => money(n, { decimals: n < 0.1 ? 4 : 2 });
export const level = (n: number, step: number) => money(n, { decimals: Number.isInteger(step) ? 0 : step > 0.1 ? 2 : 4 });

/** "Sep 2026", for a quarter and a year alike: many years do not end in December. */
export const endName = (end: string) => new Date(`${end}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** The first round step (1, 2, 2.5 or 5 times a power of ten) that splits a range into at most `parts`. */
export function stepOf(range: number, parts = 4) {
  const power = 10 ** Math.floor(Math.log10(range / parts));
  return [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n * parts >= range * 0.999)!;
}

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

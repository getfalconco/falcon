/**
 * numbers.json, one more file of the pack: what count.ts counted once a day and read.ts reads. It is worked out from
 * prices, so it stays on the server like the pack itself.
 */

export const NUMBERS = "numbers.json";

/** In the order of the page. */
export const KEYS = ["average200", "average50", "trend", "rsi", "volatility", "volume", "fall", "officers"] as const;
export type Key = (typeof KEYS)[number];

/** Of one group of stocks, 20 trading days later. `middle`: a fraction, after costs and against similar companies, or null with too few cases. */
export type Group = { cases: number; middle: number | null; clear: "ahead" | "behind" | null };
export type Counted = {
  /** By company, null when it is not known: the value, how many other stocks were below it that day, and how many had the same one. */
  value: (number | null)[];
  below: (number | null)[];
  same: (number | null)[];
  /** The stocks that had one that day. */
  stocks: number;
  /** The place in `groups` of the stocks like this one. */
  group: (number | null)[];
  groups: Group[];
};
export type NumbersFile = {
  /** The same as in pack.json: company numbers of two builds do not match. */
  built: string;
  /** The day of the values. */
  day: string;
  readings: Record<Key, Counted>;
};

const numbers = (list: unknown, length: number) => Array.isArray(list) && list.length === length && list.every((n) => n === null || Number.isFinite(n));
export function isNumbers(f: NumbersFile, companies: number): boolean {
  return KEYS.every((key) => {
    const r = f.readings?.[key];
    if (!r || ![r.value, r.below, r.same, r.group].every((list) => numbers(list, companies))) return false;
    const groups = Array.isArray(r.groups) && r.groups.every((g) => Number.isInteger(g.cases) && (g.middle === null || Number.isFinite(g.middle)) && [null, "ahead", "behind"].includes(g.clear));
    return groups && r.value.every((v, i) => (v === null) === (r.group[i] === null) && (v === null || (r.groups[r.group[i]!] !== undefined && r.below[i]! + r.same[i]! < r.stocks)));
  });
}

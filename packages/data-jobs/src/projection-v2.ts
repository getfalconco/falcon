/**
 * Version 2 of the projection: version 1 with a middle that is moved a little, by what a stock's trend, its figures,
 * its insiders and its last results said about others before. One penalised regression over all stocks. It counts only
 * if it earned its place in the test (research/projection/PLAN.md, section 9).
 */

import fs from "node:fs";
import { movesOf, ownWidth, projectWith, pulled, type Inputs, type Model, type Params } from "./projection.ts";

export const FEATURES = ["trend", "valuation", "sales growth", "margin change", "net cash", "insider buying", "last results"] as const;
export type Feature = (typeof FEATURES)[number];

/** A company's figures as they were filed before a moment, in dollars. Null: not known. */
export type Figures = {
  /** Of the last four quarters, and of the four before them. */
  sales: number | null;
  salesBefore: number | null;
  operatingIncome: number | null;
  operatingIncomeBefore: number | null;
  netIncome: number | null;
  /** Of the last balance sheet. */
  cash: number | null;
  debt: number | null;
};
/** `at`: a UTC instant in seconds. Only filings that SEC had accepted by then count. */
export type Financials = (cik: number, at: number) => Figures | null;

const over = (a: number | null, b: number | null): number | null => (a !== null && b !== null && b > 0 ? a / b : null);
const minus = (a: number | null, b: number | null): number | null => (a !== null && b !== null ? a - b : null);

/** The four features that need the company's figures. `value`: its market value that day. Pure. */
export function figureFeatures(f: Figures | null, value: number | null): Pick<Record<Feature, number | null>, "valuation" | "sales growth" | "margin change" | "net cash"> {
  if (!f) return { valuation: null, "sales growth": null, "margin change": null, "net cash": null };
  const growth = over(f.sales, f.salesBefore);
  return {
    valuation: over(f.netIncome, value),
    "sales growth": growth === null ? null : growth - 1,
    "margin change": minus(over(f.operatingIncome, f.sales), over(f.operatingIncomeBefore, f.salesBefore)),
    "net cash": over(minus(f.cash, f.debt), value),
  };
}

const [MONTH, FEWEST] = [21, 60];
/** The log move of the last year without the last month. Pure. */
export const trendOf = (moves: readonly number[]): number | null => (moves.length - MONTH >= FEWEST ? moves.slice(0, -MONTH).reduce((a, r) => a + r, 0) : null);

/** By company, oldest first. */
export type Trades = ReadonlyMap<number, ReadonlyArray<{ at: number; value: number }>>;
/** What insiders bought from one moment to another, over the company's value. Pure. */
export const insidersOf = (bought: Trades, company: number, from: number, to: number, value: number | null): number | null =>
  value ? (bought.get(company) ?? []).reduce((sum, t) => (t.at > from && t.at <= to ? sum + t.value : sum), 0) / value : null;

/**
 * The move over the session that a release moved first and the one after, less SPY's, in daily widths. `closes`: the
 * exchange's closing instants up to the start day. `moves`, `market`: daily moves that end on the start day. Pure.
 */
export function reactionOf(releases: readonly number[], closes: readonly number[], moves: readonly number[], market: readonly number[], width: number): number | null {
  const last = closes.length - 1;
  for (let k = releases.length - 1; k >= 0; k--) {
    let first = last + 1;
    while (first > 0 && closes[first - 1]! >= releases[k]!) first--;
    if (first + 1 > last) continue;
    const ago = last - first;
    if (ago > 100 || ago >= moves.length || ago >= market.length) return null;
    const sum = (v: readonly number[]) => v[v.length - 1 - ago]! + v[v.length - ago]!;
    return (sum(moves) - sum(market)) / width;
  }
  return null;
}

/** Each value's rank from -0.5 to 0.5; equal values share the middle one, unknown is 0. Pure. */
export function ranksOf(values: ReadonlyArray<number | null>): number[] {
  const known = values.flatMap((v, i) => (v !== null && Number.isFinite(v) ? [[v, i] as const] : [])).sort((a, b) => a[0] - b[0]);
  const out = values.map(() => 0);
  if (known.length < 2) return out;
  for (let from = 0, to = 0; from < known.length; from = to) {
    while (to < known.length && known[to]![0] === known[from]![0]) to++;
    for (let k = from; k < to; k++) out[known[k]![1]] = (from + to - 1) / 2 / (known.length - 1) - 0.5;
  }
  return out;
}

/** Least mean square error plus `penalty` times the sum of the squared weights. `x` row after row. Pure. */
export function ridge(x: ArrayLike<number>, y: ArrayLike<number>, columns: number, penalty: number, use: (row: number) => boolean = () => true): number[] {
  const a = Array.from({ length: columns }, () => new Array<number>(columns + 1).fill(0));
  let n = 0;
  for (let i = 0; i < y.length; i++) {
    if (!use(i)) continue;
    n++;
    for (let r = 0; r < columns; r++) {
      const v = x[i * columns + r]!;
      for (let c = 0; c < columns; c++) a[r]![c]! += v * x[i * columns + c]!;
      a[r]![columns]! += v * y[i]!;
    }
  }
  if (!n) return new Array<number>(columns).fill(0);
  a.forEach((row, r) => {
    row.forEach((_, c) => (row[c]! /= n));
    row[r]! += penalty;
  });
  for (let r = 0; r < columns; r++) {
    // The penalty keeps the matrix positive definite: no pivot is ever 0.
    for (let below = r + 1; below < columns; below++) {
      const f = a[below]![r]! / a[r]![r]!;
      for (let c = r; c <= columns; c++) a[below]![c]! -= f * a[r]![c]!;
    }
  }
  const out = new Array<number>(columns).fill(0);
  for (let r = columns - 1; r >= 0; r--) out[r] = (a[r]![columns]! - out.reduce((sum, b, c) => (c > r ? sum + b * a[r]![c]! : sum), 0)) / a[r]![r]!;
  return out;
}

export type Weights = Record<Feature, number>;
/** At most half a width, up or down. */
const FARTHEST = 0.5;
export const shiftOf = (weights: Weights, ranks: Readonly<Record<string, number>>): number => Math.min(FARTHEST, Math.max(-FARTHEST, FEATURES.reduce((sum, f) => sum + weights[f] * (ranks[f] ?? 0), 0)));

/** The daily width of version 1, for whoever needs it before a projection. */
export function widthOf(p: Params, i: Inputs): number {
  const moves = movesOf(i.closes, i.splits);
  return pulled(ownWidth(moves, p), i.usual!, moves.length, p.pull);
}

export const moved = (p: Params, weights: Weights): Model => ({
  name: "falcon-projection",
  version: "2",
  project(i) {
    if (!i.ranks) throw new Error(`${i.ticker}: version 2 needs the ranks of the day`);
    return projectWith(p, i, shiftOf(weights, i.ranks));
  },
});

export const readWeights = (): Weights => (JSON.parse(fs.readFileSync(new URL("../data/projection-v2.params.json", import.meta.url), "utf8")) as { weights: Weights }).weights;

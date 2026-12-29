/**
 * Version 2 of the projection: version 1 with a middle that is moved a little, by what a stock's trend, its figures,
 * its insiders and its last results said about others before. One penalised regression over all stocks. It counts only
 * if it earned its place in the test (research/projection/PLAN.md, section 9).
 */

import fs from "node:fs";
import path from "node:path";
import type { Shares } from "./buyback.ts";
import { FINANCIALS } from "./financials.ts";
import type { Firm, Market } from "./market.ts";
import { movesOf, ownWidth, projectWith, reasonFor, sizeOn, type Inputs, type Model, type Params } from "./projection.ts";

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

/** A row and a report as apps/web/lib/falcon/financials.ts gives them, of what is needed here. Moments in milliseconds. */
export type FigureRow = { figure: string; end: string; months: number; value: number; currency: string; at: number };
export type Filings = { foreign: boolean; rows: readonly FigureRow[]; reports: ReadonlyArray<{ at: number; end: string }> };
/** That file's own `known`: the one way to ask for a day in the past. It is handed in, so that there is no second one. */
export type Known = (rows: readonly FigureRow[], figure: string, months: 0 | 3 | 12, moment: number) => FigureRow[];

/** The last day of the month so many months earlier. */
const monthsBefore = (end: string, n: number) => new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - n, 0)).toISOString().slice(0, 10);
/** Figures of a quarter that ended longer ago than this are old: the next report is missing. */
const FRESH_DAYS = 200;

/**
 * What was known of a company at `at` (seconds), all of it as of its last report: a figure that report does not have is
 * not known. Companies abroad and those in another currency are left out, for their price can be of another paper. Pure.
 */
export function figuresAt(f: Filings | null, at: number, known: Known): Figures | null {
  const moment = at * 1000;
  const end = f?.reports.reduce((m, r) => (r.at < moment && r.end > m ? r.end : m), "");
  if (!f || f.foreign || !end || moment - Date.parse(end) > FRESH_DAYS * 86_400_000) return null;
  const memory = new Map<string, Map<string, number>>();
  const values = (figure: string, months: 0 | 3 | 12) => {
    const key = `${figure} ${months}`;
    if (!memory.has(key)) memory.set(key, new Map(known(f.rows, figure, months, moment).flatMap((r) => (r.currency === "USD" ? [[r.end, r.value]] : []))));
    return memory.get(key)!;
  };
  /** Four quarters up to a day: each of them, or the year that ends there. */
  const year = (figure: string, last: string): number | null => {
    const quarters = [0, 3, 6, 9].map((n) => values(figure, 3).get(monthsBefore(last, n)));
    return quarters.every((v) => v !== undefined) ? quarters.reduce((a, v) => a + v, 0) : (values(figure, 12).get(last) ?? null);
  };
  const before = monthsBefore(end, 12);
  return {
    sales: year("revenue", end), salesBefore: year("revenue", before), operatingIncome: year("operatingIncome", end), operatingIncomeBefore: year("operatingIncome", before),
    netIncome: year("netIncome", end), cash: values("cash", 0).get(end) ?? null, debt: values("debt", 0).get(end) ?? null,
  };
}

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

/** What version 2 looks at besides prices. `closes`: the exchange's closing instants, `releases`: of earnings, oldest first; all in seconds, by company. */
export type Signals = { financials: Financials; bought: Trades; releases: ReadonlyMap<number, readonly number[]>; closes: readonly number[] };

/** The seven features of a stock after the close of a day. Null: not known. Pure. */
export function featuresOn(m: Market, f: Firm, day: number, i: Inputs, moves: readonly number[], shares: Shares, s: Signals): Record<Feature, number | null> {
  const now = s.closes[day]!;
  const { value } = sizeOn(m, f, day, i.closes.findLast((c) => c !== null)!, shares);
  const plain = ownWidth(moves, { measure: "square", half: 1, recent: 0 });
  return {
    ...figureFeatures(s.financials(f.cik, now), value),
    trend: trendOf(moves),
    "insider buying": insidersOf(s.bought, f.cik, s.closes[Math.max(0, day - 126)]!, now, value),
    "last results": reactionOf((s.releases.get(f.cik) ?? []).filter((t) => t <= now), s.closes.slice(0, day + 1), moves, movesOf(i.market), plain),
  };
}

/** The inputs of all stocks of a day (freezeDay) with their ranks among those that get a projection. Pure. */
export function withRanks(m: Market, day: number, inputs: readonly Inputs[], shares: Shares, s: Signals): Inputs[] {
  const firms = new Map(m.firms.map((f) => [f.cik, f]));
  const features = inputs.map((i) => {
    const moves = movesOf(i.closes, i.splits);
    return reasonFor(i, moves) ? null : featuresOn(m, firms.get(i.cik)!, day, i, moves, shares, s);
  });
  const known = features.filter((f) => f !== null);
  const ranks = new Map(FEATURES.map((x) => [x, ranksOf(known.map((f) => f[x]))]));
  let at = 0;
  return inputs.map((i, k) => {
    if (!features[k]) return { ...i, ranks: {} };
    const own = Object.fromEntries(FEATURES.map((x) => [x, ranks.get(x)![at]!]));
    at++;
    return { ...i, ranks: own };
  });
}

/**
 * The companies' figures as they were filed, by the site's own reader and its `known`: the one file of the site that is
 * in the jobs' image too (Dockerfile). It is loaded when it is needed and not checked with this package.
 */
export async function readFigures(file: string, ciks: readonly number[]): Promise<Financials> {
  const site = (await import(new URL("../../../apps/web/lib/falcon/financials.ts", import.meta.url).href)) as { readFinancials: (file: string, cik: number) => Promise<Filings | null>; known: Known };
  const all = new Map<number, Filings>();
  const [figures, months] = [new Set(["revenue", "operatingIncome", "netIncome", "cash", "debt"]), new Set([0, 3, 12])];
  for (const cik of ciks) {
    const f = await site.readFinancials(file, cik);
    // Without the addresses, or it would not fit into the memory.
    if (f) all.set(cik, { foreign: f.foreign, reports: f.reports.map(({ at, end }) => ({ at, end })), rows: f.rows.flatMap(({ figure, end, months: m, value, currency, at }) => (figures.has(figure) && months.has(m) ? [{ figure, end, months: m, value, currency, at }] : [])) });
  }
  return (cik, at) => figuresAt(all.get(cik) ?? null, at, site.known);
}

/** From the files of a pack. Throws without the figures: a projection made without them would be another one under the same name. */
export async function readSignals(dir: string, figures = path.join(dir, FINANCIALS)): Promise<Signals> {
  const json = <T>(name: string): T => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as T;
  const { closes, companies } = json<{ closes: number[]; companies: { cik: number[] } }>("pack.json");
  const [bought, releases] = [new Map<number, Array<{ at: number; value: number }>>(), new Map<number, number[]>()];
  const put = <T>(map: Map<number, T[]>, cik: number, v: T) => void (map.get(cik)?.push(v) ?? map.set(cik, [v]));
  const insider = json<{ company: number[]; at: number[]; side: number[]; value: number[] }>("insider.json");
  insider.company.forEach((c, i) => insider.side[i] === 0 && put(bought, companies.cik[c]!, { at: insider.at[i]!, value: insider.value[i]! }));
  const upcoming = json<{ company: number[]; at: number[] }>("upcoming.json");
  upcoming.company.forEach((c, i) => put(releases, companies.cik[c]!, upcoming.at[i]!));
  return { financials: await readFigures(figures, companies.cik), bought, releases, closes };
}

export const moved = (p: Params, weights: Weights): Model => ({
  name: "falcon-projection",
  version: "2",
  project(i) {
    if (!i.ranks) throw new Error(`${i.ticker}: version 2 needs the ranks of the day`);
    return projectWith(p, i, shiftOf(weights, i.ranks));
  },
});

/** Version 2 took the place of version 1 in the final test (research/projection/REPORT.md): the one that is shown. Version 1 is still locked next to it. */
export const SHOWN = "2";

export const readWeights = (): Weights => (JSON.parse(fs.readFileSync(new URL("../data/projection-v2.params.json", import.meta.url), "utf8")) as { weights: Weights }).weights;

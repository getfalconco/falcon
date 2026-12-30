/**
 * Where a US stock could be in 3 and in 12 months: a middle and a range, never one price. The plan of its test and the
 * reasons for every formula: research/projection/PLAN.md.
 *
 * A model gets the frozen inputs of one stock and one day and gives points or a reason for none. Version 1 is the first
 * one. A later one gets its own name, is locked next to it on the same days, and never changes an old row.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { outstandingOn, type Shares } from "./buyback.ts";
import { printed, splitsBetween, type Firm, type Market } from "./market.ts";
import { rateBefore, type Rates } from "./treasury.ts";

export const MONTHS_3 = 63;
export const MONTHS_12 = 252;
export const LEVELS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;
const YEAR = 252;
/** Aswath Damodaran's implied equity risk premium of the S&P 500 on 1 January 2025. One number, never fitted. */
export const PREMIUM = 0.0433;
const FEWEST_SESSIONS = 120;
const CHEAPEST = 1;

export const SIZES = ["large", "mid", "small", "tiny"] as const;
export type Size = (typeof SIZES)[number];
/** From so many dollars of market value on; where the number of shares is not known, from so many dollars traded a day. */
const VALUE_FROM = [10e9, 2e9, 300e6, 0];
const TRADED_FROM = [100e6, 20e6, 2e6, 0];

/** Everything a model may know, as it was after the close of `day`. Prices are the ones printed on their own days. */
export type Inputs = {
  cik: number;
  ticker: string;
  kind: "company" | "fund" | "shell";
  day: string;
  /** The last sessions up to `day`, oldest first, at most 253 and none from before a day that cannot be compared. Null: no trade. */
  closes: Array<number | null>;
  /** The place in `closes` of the first session after a split, and the new shares for an old one. */
  splits: Array<[number, number]>;
  /** The closes begin where they do because of an unclear split. */
  broken: boolean;
  /** SPY's over the same sessions. */
  market: Array<number | null>;
  size: Size;
  sector: string;
  /** The usual width of its size and sector that day, one day long. Null while the widths are being gathered. */
  usual: number | null;
  /** The Treasury's yields of the day before, a year. */
  rates: { months3: number; year1: number };
  /** Only for a model that asks for it: where the stock stands among all others that day, from -0.5 to 0.5 (projection-v2.ts). */
  ranks?: Record<string, number>;
};
export type Points = { p10: number; p25: number; p50: number; p75: number; p90: number; /** The chance that the price is above the close of the day. */ above: number };
export type Reason = "fund" | "shell" | "not traded" | "below a dollar" | "too few sessions" | "unclear split" | "takeover";
export const REASONS: Readonly<Record<Reason, string>> = {
  fund: "It is a fund, or SEC lists no industry for it.",
  shell: "This is a shell company without a business of its own.",
  "not traded": "It has not traded in the last 5 sessions.",
  "below a dollar": "It costs less than $1.",
  "too few sessions": "It has traded for fewer than 120 sessions.",
  "unclear split": "Its share count changed in the last year and the ratio is not certain.",
  takeover: "Its price hardly moves, as after a signed takeover.",
};
export type Answer = { months3: Points; months12: Points } | { none: Reason };
export type Model = { name: string; version: string; project: (inputs: Inputs) => Answer };
export type Projection = { model: string; version: string; cik: number; ticker: string; /** The day of the data. */ day: string; /** Of the inputs. */ hash: string } & Answer;

/** The same inputs have the same one, whatever order their fields come in. */
export function hashOf(inputs: Inputs): string {
  const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
  return crypto.createHash("sha256").update(JSON.stringify(sorted(inputs))).digest("hex");
}

export const run = (model: Model, inputs: Inputs): Projection => ({ model: model.name, version: model.version, cik: inputs.cik, ticker: inputs.ticker, day: inputs.day, hash: hashOf(inputs), ...model.project(inputs) });

/* ------------------------------------------------------------------ what a day knew */

const SHELL = /\bacquisition\b.*\b(?:corp|corporation|co|company|ltd|limited|inc|plc|[ivx]+|\d+)\b|(?<!de-)\bspac\b|\bblank check\b/i;
export const FUND = /\b(?:etf|funds?)\b/i;
export const kindOf = (f: Firm): Inputs["kind"] => (f.sic === 6770 || SHELL.test(f.name) ? "shell" : f.sector === "Unknown" || FUND.test(f.name) ? "fund" : "company");

/** The group a company belonged to on a day, and its value where the number of shares was public. */
export function sizeOn(m: Market, f: Firm, day: number, close: number, shares: Shares): { size: Size; value: number | null } {
  const place = (d: string) => m.days.findLastIndex((x) => x <= d);
  const n = outstandingOn(shares, f.cik, m.days[day]!, (from, to) => (f.splits.length ? splitsBetween(f, place(from), place(to)) : 1));
  if (n) return { size: SIZES[VALUE_FROM.findIndex((v) => n * close >= v)]!, value: n * close };
  let traded = NaN;
  // Unknown for the first sessions after a company took over a ticker.
  for (let d = day; d >= f.first && d > day - FEWEST_SESSIONS && !(traded >= 0); d--) traded = m.typical[f.start + d - f.first]!;
  return { size: SIZES[TRADED_FROM.findIndex((v) => traded >= v)] ?? "tiny", value: null };
}

/** SPY's closes, the same for thousands of stocks of a day. */
const spyRows = new WeakMap<Market, Map<string, Array<number | null>>>();
const closesOf = (m: Market, f: Firm, from: number, day: number) => Array.from({ length: day - from + 1 }, (_, k) => ((v) => (v > 0 ? v : null))(printed(m, f, from + k)));
function spyCloses(m: Market, from: number, day: number): Array<number | null> {
  if (!spyRows.has(m)) spyRows.set(m, new Map());
  const known = spyRows.get(m)!;
  const key = `${from} ${day}`;
  if (!known.has(key)) known.set(key, closesOf(m, m.firms[m.spy]!, from, day));
  return known.get(key)!;
}

/** The inputs of one stock on one day, still without its group's usual width. Null when it is not listed that day. */
export function freeze(m: Market, f: Firm, day: number, shares: Shares, rates: Rates): Inputs | null {
  if (day < f.first || (f.left !== null && f.left < day)) return null;
  const rate = rateBefore(rates, m.days[day]!);
  if (!rate) throw new Error(`no Treasury yield is known before ${m.days[day]}`);
  const cut = f.breaks.findLast((d) => d <= day && d > day - YEAR);
  const from = Math.max(f.first, day - YEAR, cut ?? 0);
  const closes = closesOf(m, f, from, day);
  const last = closes.findLast((c) => c !== null) ?? 0;
  return {
    cik: f.cik, ticker: f.ticker, kind: kindOf(f), day: m.days[day]!, closes,
    splits: f.splits.flatMap(([d, ratio]) => (d > from && d <= day ? [[d - from, ratio] as [number, number]] : [])),
    broken: cut !== undefined && cut > f.first, market: spyCloses(m, from, day),
    size: sizeOn(m, f, day, last, shares).size, sector: f.sector, usual: null, rates: { months3: rate.months3, year1: rate.year1 },
  };
}

/** Daily log moves, oldest first, one for each session after the first with a close. A session without a trade did not move. Pure. */
export function movesOf(closes: ReadonlyArray<number | null>, splits: Inputs["splits"] = []): number[] {
  const out: number[] = [];
  const ratios = new Map(splits);
  let last: number | null = null;
  for (let i = 0; i < closes.length; i++) {
    const ratio = ratios.get(i);
    if (last !== null && ratio) last /= ratio;
    const now = closes[i] ?? null;
    if (last !== null) out.push(now === null ? 0 : Math.log(now / last));
    if (now !== null) last = now;
  }
  return out;
}

const middleOf = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : NaN;
};

/**
 * A signed deal, told from the price alone: a jump up and hardly a move since, or hardly a move for a month. Our events
 * read merger agreements only since December 2026.
 */
export function looksSigned(moves: readonly number[]): boolean {
  const [JUMP, SINCE, LARGEST, USUAL, STILL] = [0.1, 10, 0.015, 0.004, 0.003];
  const month = moves.slice(-20);
  if (month.length === 20) {
    const mean = month.reduce((a, r) => a + r, 0) / 20;
    if (Math.sqrt(month.reduce((a, r) => a + (r - mean) ** 2, 0) / 20) < STILL) return true;
  }
  let quiet = 0;
  while (quiet < moves.length && Math.abs(moves[moves.length - 1 - quiet]!) <= LARGEST) quiet++;
  const jump = moves[moves.length - 1 - quiet];
  return quiet >= SINCE && jump !== undefined && jump >= Math.log(1 + JUMP) && middleOf(moves.slice(-quiet).map(Math.abs)) <= USUAL;
}

/** Why there is no projection, for every model. Pure. */
export function reasonFor(i: Inputs, moves: readonly number[] = movesOf(i.closes, i.splits)): Reason | null {
  if (i.kind !== "company") return i.kind;
  if (!i.closes.slice(-5).some((c) => c !== null)) return "not traded";
  if (i.closes.findLast((c) => c !== null)! < CHEAPEST) return "below a dollar";
  if (i.closes.filter((c) => c !== null).length < FEWEST_SESSIONS) return i.broken ? "unclear split" : "too few sessions";
  return looksSigned(moves) ? "takeover" : null;
}

/* ------------------------------------------------------------------ version 1 */

/** What was decided on the development period and then frozen. */
export type Params = {
  measure: "square" | "size";
  /** Sessions in which the weight of a recent move halves, and the share of the weight that these moves have. */
  half: number;
  recent: number;
  /** So many moves count as much as the group's usual width. */
  pull: number;
  middle: "formula" | "close";
  /** The 1 to 99 percent points of the standardised moves less their median: one row for all, or one for each size. */
  shape: { all: number[] } | Record<Size, number[]>;
};

const NARROWEST = 0.002;
const weights = new Map<string, number[]>();
/** By age, the newest first, sum 1. */
function weightsOf(n: number, half: number, recent: number): number[] {
  const key = `${n} ${half} ${recent}`;
  const known = weights.get(key);
  if (known) return known;
  const w = Array.from({ length: n }, (_, k) => 0.5 ** (k / half));
  const sum = w.reduce((a, b) => a + b, 0);
  const out = w.map((x) => (recent * x) / sum + (1 - recent) / n);
  weights.set(key, out);
  return out;
}

/** The stock's own width of one day. Pure. */
export function ownWidth(moves: readonly number[], p: Pick<Params, "measure" | "half" | "recent">): number {
  const w = weightsOf(moves.length, p.half, p.recent);
  let sum = 0;
  const n = moves.length;
  if (p.measure === "square") for (let k = 0; k < n; k++) sum += w[k]! * moves[n - 1 - k]! ** 2;
  else for (let k = 0; k < n; k++) sum += w[k]! * Math.abs(moves[n - 1 - k]!);
  return Math.max(NARROWEST, p.measure === "square" ? Math.sqrt(sum) : sum * Math.sqrt(Math.PI / 2));
}

/** The plain root of the mean square of its last year: method (b) of the plan, which every model is compared with. Pure. */
export const plainWidth = (moves: readonly number[]): number => ownWidth(moves, { measure: "square", half: 1, recent: 0 });

/** The width of one day, pulled towards the usual one of the group. Pure. */
export const pulled = (own: number, usual: number, n: number, pull: number): number => Math.exp((n * Math.log(own) + pull * Math.log(usual)) / (n + pull));

const FEWEST_IN_GROUP = 20;
/** The middle width of each size and sector, or of the size where fewer than 20 are in it. Pure. */
export function usualWidths(rows: ReadonlyArray<{ size: Size; sector: string; own: number }>): (size: Size, sector: string) => number {
  const groups = new Map<string, number[]>();
  for (const r of rows)
    for (const key of [`${r.size} ${r.sector}`, r.size]) {
      const list = groups.get(key);
      if (list) list.push(r.own);
      else groups.set(key, [r.own]);
    }
  const middles = new Map([...groups].map(([k, v]) => [k, { n: v.length, middle: middleOf(v) }]));
  const all = middleOf(rows.map((r) => r.own));
  return (size, sector) => {
    const group = middles.get(`${size} ${sector}`);
    return group && group.n >= FEWEST_IN_GROUP ? group.middle : (middles.get(size)?.middle ?? all);
  };
}

/** How much the stock moves with the market, pulled towards 1. Both over the same sessions. Pure. */
export function betaOf(moves: readonly number[], market: readonly number[]): number {
  const n = Math.min(moves.length, market.length);
  if (n < 60) return 1;
  let [x, y, xy, xx] = [0, 0, 0, 0];
  for (let k = 1; k <= n; k++) {
    const [a, b] = [market[market.length - k]!, moves[moves.length - k]!];
    x += a;
    y += b;
    xy += a * b;
    xx += a * a;
  }
  const slope = (xy - (x * y) / n) / (xx - (x * x) / n);
  return Number.isFinite(slope) ? Math.min(2.5, Math.max(0, 1 + ((slope - 1) * n) / (n + 126))) : 1;
}

/** The middle of the log move over `sessions`: what a holder is paid for waiting and for the market's risk, less what a wide range takes. Pure. */
export const middleMove = (rate: number, beta: number, sessions: number, width: number): number => Math.log(1 + ((rate + beta * PREMIUM) * sessions) / YEAR) - width ** 2 / 2;

/** The share of the standardised moves that is below `z`, between 0.01 and 0.99. Pure. */
export function below(shape: readonly number[], z: number): number {
  if (z <= shape[0]!) return 0.01;
  const k = shape.findIndex((v) => v >= z);
  if (k < 0) return 0.99;
  return (k + (z - shape[k - 1]!) / (shape[k]! - shape[k - 1]! || 1)) / 100;
}

/** The points of a price, from the close of the day, a middle and a width as log moves, and the shape. Pure. */
export function pointsAt(close: number, middle: number, width: number, shape: readonly number[]): Points {
  const [p10, p25, p50, p75, p90] = LEVELS.map((q) => close * Math.exp(middle + width * shape[Math.round(q * 100) - 1]!)) as [number, number, number, number, number];
  return { p10, p25, p50, p75, p90, above: 1 - below(shape, -middle / width) };
}

export const shapeFor = (shape: Params["shape"], size: Size): number[] => ("all" in shape ? shape.all : shape[size]);

/** `shift`: a second model's opinion on the middle, in widths. */
export function projectWith(p: Params, i: Inputs, shift = 0): Answer {
  const moves = movesOf(i.closes, i.splits);
  const none = reasonFor(i, moves);
  if (none) return { none };
  if (i.usual === null) throw new Error(`${i.ticker}: the usual width of its group is missing`);
  const close = i.closes.findLast((c) => c !== null)!;
  const day = pulled(ownWidth(moves, p), i.usual, moves.length, p.pull);
  const beta = betaOf(moves, movesOf(i.market));
  const at = (sessions: number, rate: number) => {
    const width = day * Math.sqrt(sessions);
    return pointsAt(close, (p.middle === "formula" ? middleMove(rate, beta, sessions, width) : 0) + shift * width, width, shapeFor(p.shape, i.size));
  };
  return { months3: at(MONTHS_3, i.rates.months3), months12: at(MONTHS_12, i.rates.year1) };
}

export const plain = (p: Params): Model => ({ name: "falcon-projection", version: "1", project: (i) => projectWith(p, i) });

/** `compared`: the shapes of the two methods to compare with, their 10, 25, 50, 75 and 90 percent points. */
export const readParams = (): Params & { compared: Record<"a" | "b", number[]> } => JSON.parse(fs.readFileSync(new URL("../data/projection-v1.params.json", import.meta.url), "utf8")) as Params & { compared: Record<"a" | "b", number[]> };

/** The frozen inputs of every stock on a day, each with the usual width of its group. */
export function freezeDay(m: Market, day: number, shares: Shares, rates: Rates, p: Params): Inputs[] {
  const all = m.firms.flatMap((f, i) => (i === m.spy ? [] : (freeze(m, f, day, shares, rates) ?? [])));
  const own = all.flatMap((i) => {
    const moves = movesOf(i.closes, i.splits);
    return reasonFor(i, moves) ? [] : [{ size: i.size, sector: i.sector, own: ownWidth(moves, p) }];
  });
  const usual = usualWidths(own);
  for (const i of all) i.usual = usual(i.size, i.sector);
  return all;
}

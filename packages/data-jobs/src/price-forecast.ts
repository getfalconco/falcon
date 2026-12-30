/**
 * The Falcon Forecast: one price for a stock in 12 months, the way an analyst makes it, from sales, margin, shares and
 * what the market pays for a dollar of profit, with a Low and a High. The plan of its test and the reasons for every
 * number: research/forecast/PLAN.md. Code only.
 *
 * `inputsOn` gathers what a day knew of every stock, a model says how the business goes on, and `forecastOf` makes the
 * price out of it. A later model (an AI that forecasts sales and margin) is another `Model` with its own name and
 * version, locked next to this one and never in place of its rows (price-forecast-locks.ts).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { splitsBetween, printed, type Firm, type Market } from "./market.ts";
import type { FigureRow, Filings as Told, Known } from "./projection-v2.ts";
import { FUND, kindOf, looksSigned, movesOf, SIZES, type Size } from "./projection.ts";

const DAY = 86_400_000;
const YEAR = 252;
/** The shares of the three middles in the price to profit: today's, its own past, its sector. Fixed in the plan, not fitted. */
export const BLEND = [0.7, 0.15, 0.15] as const;
/** Above so many times the profit it is too thin to measure by; above so many times the sales there is nothing to measure by. */
export const [MOST_PROFIT, MOST_SALES] = [60, 100];
const [OLD_DAYS, COUNT_DAYS] = [200, 230];
const SHARES_STEP = 0.05;
const CHEAPEST = 1;

/* ------------------------------------------------------------------ what the reports say */

/** The parts of the site's own reader that are needed (apps/web/lib/falcon/financials.ts), handed in, so that there is no second way of asking. */
export type Splits = { days: readonly string[]; splits: readonly (readonly [number, number])[]; breaks: readonly number[] };
export type Site = { known: Known; inSharesOf: (row: FigureRow, day: string, c: Splits, rows: readonly FigureRow[]) => number | null; comparableCounts: (older: FigureRow, newer: FigureRow, c: Splits, rows: readonly FigureRow[]) => boolean; canBeAll: (shares: number, told: number, traded: number) => boolean; mayBeOld: (rows: readonly FigureRow[], day: string, moment: number, c: Splits, traded: number, worked?: boolean) => boolean };
export type Filings = Told & { kind: "company" | "lender" | "fund" };
const FIGURES = new Set(["revenue", "netIncome", "impairment", "equity", "shares", "eps"]);

type Three = [now: number | null, before: number | null, earlier: number | null];
/** What was known of a company at a moment. Years: the 12 months up to `end`, and the ones 12 and 24 months before. Null: not known. */
export type Business = {
  end: string;
  sales: Three;
  /** Net income without what was written off in one go. */
  profit: Three;
  /** What was added back for the last 12 months. */
  oneTime: number;
  /** How much the growth of a quarter over the year before differed over two years, of sales and of profit. */
  salesJumps: number | null;
  profitJumps: number | null;
  equity: number | null;
};

const monthsBefore = (end: string, n: number) => new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - n, 0)).toISOString().slice(0, 10);
/** Of these month ends the one that stands for `end`: a year of 52 weeks can end a month earlier or later than the one before. */
const nearest = (ends: { has: (end: string) => boolean }, end: string): string | null => [end, monthsBefore(end, 1), monthsBefore(end, -1)].find((e) => ends.has(e)) ?? null;
export const sameEnd = (a: string, b: string): boolean => a === b || a === monthsBefore(b, 1) || a === monthsBefore(b, -1);
export const middleOf = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : NaN;
};
const spreadOf = (v: readonly number[]): number => {
  const mean = v.reduce((a, x) => a + x, 0) / v.length;
  return Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1));
};
const growth = (now: number | null | undefined, before: number | null | undefined): number | null => (now && before && now > 0 && before > 0 ? Math.log(now / before) : null);

/** The rows of a company by figure and length, so that a question goes over a few of them. */
const shelves = new WeakMap<object, Map<string, FigureRow[]>>();
function shelf(f: Told, figure: string, months: number): readonly FigureRow[] {
  let own = shelves.get(f);
  if (!own) {
    own = new Map();
    for (const r of f.rows) {
      const key = `${r.figure} ${r.months}`;
      const list = own.get(key);
      if (list) list.push(r);
      else own.set(key, [r]);
    }
    shelves.set(f, own);
  }
  return own.get(`${figure} ${months}`) ?? [];
}

/** The end of the newest report before a moment. A newer one without a figure means that the figure is not known. */
export const newestEnd = (f: Told, moment: number): string => f.reports.reduce((m, r) => (r.at < moment && r.end > m ? r.end : m), "");

const [ONE_TIME, HIGHEST_MARGIN] = [0.1, 0.5];
/** Everything as SEC had accepted it before `moment` (milliseconds). Null without a report. Pure. */
export function businessAt(f: Told, moment: number, known: Known): Business | null {
  const end = newestEnd(f, moment);
  if (!end) return null;
  const memory = new Map<string, Map<string, number>>();
  const of = (figure: string, months: 0 | 3 | 6 | 9 | 12) => {
    const key = `${figure} ${months}`;
    if (!memory.has(key)) memory.set(key, new Map(known(shelf(f, figure, months), figure, months as 0 | 3 | 12, moment).flatMap((r) => (r.currency === "USD" ? [[r.end, r.value]] : []))));
    return memory.get(key)!;
  };
  const at = (figure: string, months: 0 | 3 | 6 | 9 | 12, last: string): number | undefined => ((e) => (e ? of(figure, months).get(e) : undefined))(nearest(of(figure, months), last));
  /** The year as it was told, else its four quarters, else the year before with this year's months in place of last year's. */
  const year = (figure: string, last: string): number | null => {
    const whole = at(figure, 12, last);
    if (whole !== undefined) return whole;
    const quarters = [0, 3, 6, 9].map((n) => at(figure, 3, monthsBefore(last, n)));
    if (quarters.every((v) => v !== undefined)) return quarters.reduce((a, v) => a + v, 0);
    for (const so of [9, 6, 3] as const) {
      const [now, then, before] = [at(figure, so, last), at(figure, so, monthsBefore(last, 12)), at(figure, 12, monthsBefore(last, so))];
      if (now !== undefined) return then !== undefined && before !== undefined ? before + now - then : null;
    }
    return null;
  };
  /** Written off in 12 months: a filing without the line had nothing to write off. */
  const written = (last: string): number => {
    if (at("netIncome", 12, last) !== undefined) return at("impairment", 12, last) ?? 0;
    const so = ([9, 6, 3] as const).find((n) => at("netIncome", n, last) !== undefined);
    if (!so) return 0;
    const rest = (at("impairment", 12, monthsBefore(last, so)) ?? 0) - (at("impairment", so, monthsBefore(last, 12)) ?? 0);
    return (at("impairment", so, last) ?? 0) + Math.max(0, rest);
  };
  const ends = [end, monthsBefore(end, 12), monthsBefore(end, 24)] as const;
  // Below zero: a quarter worked out from two reports that count another part of the company. Then it is not known.
  const sales = ends.map((e) => ((v) => (v !== null && v < 0 ? null : v))(year("revenue", e))) as Three;
  const told = ends.map((e) => year("netIncome", e)) as Three;
  const back = told.map((p, i) => {
    const n = written(ends[i]!);
    return p !== null && n > ONE_TIME * Math.abs(p) && !(sales[i]! > 0 && (p + n) / sales[i]! > HIGHEST_MARGIN) ? n : 0;
  });
  const jumps = (figure: string): number | null => {
    const moves = Array.from({ length: 8 }, (_, k) => growth(at(figure, 3, monthsBefore(end, 3 * k)), at(figure, 3, monthsBefore(end, 3 * k + 12)))).filter((g) => g !== null);
    return moves.length >= 4 ? spreadOf(moves) : null;
  };
  return {
    end, sales, profit: told.map((p, i) => (p === null ? null : p + back[i]!)) as Three, oneTime: back[0]!,
    salesJumps: jumps("revenue"), profitJumps: jumps("netIncome"), equity: of("equity", 0).get(end) ?? null,
  };
}

/** `worked`: out of profit and profit per share, for the reports give no single number. */
export type Shares = { now: number; /** A year before, in the same shares. Null: not known. */ before: number | null; worked: boolean };
const LEAST_EPS = 0.1;
/**
 * The number of shares on `day`, as it was known before `moment`. `splits`: null before our prices begin, when none are
 * known. `traded`: how many shares change hands on a usual day, for `canBeAll`; left out: nobody asks. Pure.
 */
export function sharesAt(f: Told, end: string, day: string, moment: number, site: Site, splits: Splits | null, traded?: number): Shares | null {
  const counts = shelf(f, "shares", 0).filter((r) => r.at < moment);
  const rows = splits?.splits.length ? [...counts, ...([3, 6, 9, 12] as const).flatMap((n) => shelf(f, "eps", n).filter((r) => r.at < moment))] : counts;
  const now = (r: FigureRow) => (splits ? site.inSharesOf(r, day, splits, rows) : r.value);
  const settled = (n: number, told: number) => traded === undefined || site.canBeAll(n, told, traded);
  const far = (r: FigureRow, to: string) => Math.abs(Date.parse(r.end) - Date.parse(to)) / DAY;
  const all = site.known(counts, "shares", 0, moment);
  const last = all.at(-1);
  if (last && far(last, day) <= COUNT_DAYS && last.value > 0) {
    const n = now(last);
    if (n === null || !settled(n, last.value)) return null;
    const ago = new Date(Date.parse(last.end) - 365 * DAY).toISOString().slice(0, 10);
    const old = all.filter((r) => far(r, ago) <= 60 && r.value > 0).sort((a, b) => far(a, ago) - far(b, ago))[0];
    return { now: n, before: old && (!splits || site.comparableCounts(old, last, splits, rows)) ? now(old) : null, worked: false };
  }
  const worked = (e: string): { now: number; told: number } | null => {
    for (const months of [3, 12] as const) {
      const at = (figure: string) => site.known(shelf(f, figure, months), figure, months, moment).find((r) => sameEnd(r.end, e) && r.currency === "USD");
      const [profit, each] = [at("netIncome"), at("eps")];
      if (!profit || !each || Math.abs(each.value) < LEAST_EPS || profit.value / each.value <= 0) continue;
      const one = now(each);
      return one === null ? null : { now: profit.value / one, told: profit.value / each.value };
    }
    return null;
  };
  const made = worked(end);
  return made && settled(made.now, made.told) ? { now: made.now, before: worked(monthsBefore(end, 12))?.now ?? null, worked: true } : null;
}

/* ------------------------------------------------------------------ the groups of a day */

/** From so many dollars of sales, or for lenders of equity. */
const SALES_FROM = [10e9, 1e9, 100e6, -Infinity];
const EQUITY_FROM = [10e9, 1e9, 200e6, -Infinity];
const FEWEST_IN_GROUP = 20;
const FARTHEST = Math.log(2);

export type Grown = { own: number | null; jumps: number | null; group: string; sector: string };
/** A company's own growth, how much it jumped around, and its group. By sales, for lenders by profit. Pure. */
export function grownOf(b: Business, sector: string, lender: boolean): Grown {
  const [now, before, earlier] = lender ? b.profit : b.sales;
  const own = growth(now, before);
  const old = growth(before, earlier);
  const size = lender ? EQUITY_FROM.findIndex((v) => (b.equity ?? 0) >= v) : SALES_FROM.findIndex((v) => (now ?? 0) >= v);
  const kept = (g: number) => Math.min(FARTHEST, Math.max(-FARTHEST, g));
  return { own: own === null ? null : kept(own), jumps: (lender ? b.profitJumps : b.salesJumps) ?? (own !== null && old !== null ? Math.abs(kept(own) - kept(old)) / Math.SQRT2 : null), group: `${lender ? "lender " : ""}${sector} ${size}`, sector: `${lender ? "lender " : ""}${sector}` };
}

/** The median of a value over a company's group, its sector or all, whichever is the first with enough of them. Pure. */
export function groupMiddles(rows: ReadonlyArray<{ value: number | null; keys: readonly string[] }>, fewest: number): (keys: readonly string[]) => number | null {
  const lists = new Map<string, number[]>();
  for (const { value, keys } of rows)
    for (const k of value === null ? [] : [...keys, ""]) {
      const list = lists.get(k);
      if (list) list.push(value!);
      else lists.set(k, [value!]);
    }
  const middles = new Map([...lists].filter(([k, v]) => k === "" || v.length >= fewest).map(([k, v]) => [k, middleOf(v)]));
  return (keys) => {
    for (const k of [...keys, ""]) if (middles.has(k)) return middles.get(k)!;
    return null;
  };
}

/** What a day's companies have in common: the middle growth, and the middle of how much growth jumps around. Pure. */
export function growthGroups(rows: readonly Grown[]): (g: Grown) => { middle: number; jumps: number } {
  const keys = (g: Grown) => [g.group, g.sector];
  const [middle, jumps] = (["own", "jumps"] as const).map((what) => {
    // Lenders grow by another figure: they are never mixed with the others.
    const of = [false, true].map((lender) => groupMiddles(rows.filter((g) => g.sector.startsWith("lender ") === lender).map((g) => ({ value: g[what], keys: keys(g) })), FEWEST_IN_GROUP));
    return (g: Grown) => of[g.sector.startsWith("lender ") ? 1 : 0]!(keys(g)) ?? 0;
  }) as [(g: Grown) => number, (g: Grown) => number];
  return (g) => ({ middle: middle(g), jumps: g.jumps ?? jumps(g) });
}

/* ------------------------------------------------------------------ the model */

/** What was fitted, and nothing else: see section 3 of the plan. `c` null: the jumps make no difference. */
export type Pull = { a: number; c: number | null };
export type Fitted = { sales: Pull; lenders: Pull; margin: number };
/** For each size the 20 and 80 percent points of ln(price that came / forecast) after 12 months. */
export type Errors = Record<Size, readonly [low: number, high: number]>;

/** The part of a company's own growth that is taken to go on. Pure. */
export const weightOf = ({ a, c }: Pull, jumps: number): number => (c === null ? a : a / (1 + jumps / c));
export const grows = (p: Pull, own: number | null, jumps: number, middle: number): number => (own === null ? middle : ((w) => w * own + (1 - w) * middle)(weightOf(p, jumps)));
/** Profit over sales of the last 12 months, and the middle of the last three years. Pure. */
export function marginsOf(b: Pick<Business, "sales" | "profit">): { now: number; middle: number } | null {
  const all = b.sales.map((s, i) => (s !== null && s > 0 && b.profit[i] !== null ? b.profit[i]! / s : null));
  return all[0] === null || all[0] === undefined ? null : { now: all[0], middle: middleOf(all.filter((m) => m !== null)) };
}

export type Reason = "fund" | "shell" | "not traded" | "foreign" | "currency" | "below a dollar" | "no figures" | "old figures" | "no sector" | "few prices" | "takeover" | "two years" | "shares" | "old shares" | "no sales" | "lender loss";
/** In the order in which they are asked. A few words, as they are shown. */
export const REASONS: Readonly<Record<Reason, string>> = {
  fund: "a fund",
  shell: "a shell company",
  "not traded": "not traded in the last 5 days",
  foreign: "a foreign company that reports once a year",
  currency: "its figures are not in dollars",
  "below a dollar": "costs less than $1",
  "no figures": "figures are missing",
  "old figures": "figures are older than 200 days",
  "no sector": "its sector is not known",
  "few prices": "too few days of prices",
  takeover: "a signed takeover",
  "two years": "less than two years of figures",
  shares: "the number of shares is not known",
  "old shares": "the number of shares may be out of date",
  "no sales": "its reports show no profit and hardly any sales",
  "lender loss": "a bank or insurer without a profit",
};

/** By what a stock is measured: sales, margin and price to profit; sales and price to sales; or profit alone, for lenders. */
export type By = "profit" | "sales" | "lender";
/** Everything a model may know of one stock, as it was after the close of `day`. In the shares of that day. */
export type Inputs = {
  cik: number;
  ticker: string;
  day: string;
  close: number | null;
  reason: Reason | null;
  sector: string;
  /** By market value. */
  size: Size;
  by: By;
  end: string | null;
  sales: Three;
  profit: Three;
  oneTime: number;
  growth: { own: number | null; middle: number; jumps: number };
  shares: Shares | null;
  /** What the market pays for a dollar of profit, or of sales. `own`: null with too short a past. */
  multiple: { today: number; own: number | null; sector: number } | null;
};
/** The next 12 months: sales, for lenders profit, and the margin where there is one. */
export type Ahead = { base: number; margin: number | null };
/** `tested`: how often of 100 it had the direction right after 3 months on the past. Null: not tested. */
export type Model = { name: string; version: string; tested: number | null; ahead: (i: Inputs) => Ahead };

export const falconForecast = (p: Fitted): Model => ({
  name: "falcon-forecast",
  version: "1",
  // research/forecast/REPORT.md, section 2: 50.9 of 100.
  tested: 51,
  ahead(i) {
    const lender = i.by === "lender";
    const margins = lender ? null : marginsOf(i);
    return {
      base: (lender ? i.profit : i.sales)[0]! * Math.exp(grows(lender ? p.lenders : p.sales, i.growth.own, i.growth.jumps, i.growth.middle)),
      margin: margins && i.by === "profit" ? margins.now + p.margin * (margins.middle - margins.now) : null,
    };
  },
});

/* ------------------------------------------------------------------ what a day knew of all stocks */

/** The price to profit that a stock is measured with: the three middles, by fixed shares, between them by ratios. Pure. */
export function blended({ today, own, sector }: NonNullable<Inputs["multiple"]>): number {
  const [now, past, theirs] = BLEND;
  return Math.exp((own === null ? now + past : now) * Math.log(today) + (own === null ? 0 : past * Math.log(own)) + theirs * Math.log(sector));
}

const VALUE_FROM = [10e9, 2e9, 300e6, 0];
export const sizeOf = (value: number): Size => SIZES[VALUE_FROM.findIndex((v) => value >= v)]!;

/** `closes`: the exchange's closing instants in seconds, for each of the market's days. */
export type Sources = { site: Site; filings: ReadonlyMap<number, Filings>; closes: readonly number[] };
/** What of a day in the past is asked for again and again, by company and day. */
type Memory = Map<string, { by: By; multiple: number } | null>;

const PAST_MONTHS = 36;
const FEWEST_PAST = 3;
const FEWEST_IN_SECTOR = 10;
/** How many shares change hands on a usual day, in those of that day. NaN when that is not known. */
export const tradedOn = (m: Market, f: Firm, day: number, close: number): number => (m.typical[f.start + day - f.first] ?? NaN) / close;
const firstOfMonth = (days: readonly string[], d: number) => d === 0 || days[d]!.slice(0, 7) !== days[d - 1]!.slice(0, 7);

/** By what a stock is measured on a day and the multiple, from what was known then. `margin`: how far the margin moves to its middle. */
function measuredOn(m: Market, f: Firm, day: number, s: Sources, margin: number, memory: Memory): { by: By; multiple: number } | null {
  const key = `${f.cik} ${m.days[day]}`;
  if (memory.has(key)) return memory.get(key)!;
  const made = (() => {
    const own = s.filings.get(f.cik);
    const close = printed(m, f, day);
    const moment = s.closes[day]! * 1000;
    if (!own || !(close > 0)) return null;
    const b = businessAt(own, moment, s.site.known);
    if (!b || Date.parse(m.days[day]!) - Date.parse(b.end) > OLD_DAYS * DAY) return null;
    const shares = sharesAt(own, b.end, m.days[day]!, moment, s.site, { days: m.days.slice(0, day + 1), splits: f.splits.filter(([d]) => d <= day), breaks: f.breaks.filter((d) => d <= day) }, ((n) => (Number.isNaN(n) ? undefined : n))(tradedOn(m, f, day, close)));
    return shares && measuredBy(b, own.kind === "lender", close * shares.now, margin);
  })();
  memory.set(key, made);
  return made;
}

/** Pure. */
export function measuredBy(b: Pick<Business, "sales" | "profit">, lender: boolean, value: number, margin: number): { by: By; multiple: number } | null {
  const [sales, profit] = [b.sales[0], b.profit[0]];
  if (lender) return profit !== null && profit > 0 ? { by: "lender", multiple: value / profit } : null;
  if (sales === null || !(sales > 0) || profit === null) return null;
  const m = marginsOf(b)!;
  if (profit > 0 && m.now + margin * (m.middle - m.now) > 0 && value / profit <= MOST_PROFIT) return { by: "profit", multiple: value / profit };
  return { by: "sales", multiple: value / sales };
}

/** The inputs of every stock that was listed on a day, without anything from after its close. */
export function inputsOn(m: Market, day: number, s: Sources, margin: number, memory: Memory = new Map()): Inputs[] {
  const moment = s.closes[day]! * 1000;
  const date = m.days[day]!;
  type Draft = { i: Inputs; f: Firm; grown: Grown | null };
  const all: Draft[] = [];
  for (const [k, f] of m.firms.entries()) {
    if (k === m.spy || day < f.first || (f.left !== null && f.left < day)) continue;
    const own = s.filings.get(f.cik);
    // The last close of the last 5 sessions; one before a day that cannot be compared is of another share.
    const cut = f.breaks.findLast((d) => d <= day) ?? 0;
    let last = day;
    while (last > day - 5 && last > cut && !(printed(m, f, last) > 0)) last--;
    const close = printed(m, f, last) / splitsBetween(f, last, day);
    const kind = kindOf(f);
    const i: Inputs = { cik: f.cik, ticker: f.ticker, day: date, close: close > 0 ? close : null, reason: null, sector: f.sector, size: "tiny", by: "profit", end: null, sales: [null, null, null], profit: [null, null, null], oneTime: 0, growth: { own: null, middle: 0, jumps: 0 }, shares: null, multiple: null };
    const draft: Draft = { i, f, grown: null };
    all.push(draft);
    const b = own ? businessAt(own, moment, s.site.known) : null;
    const none = ((): Reason | null => {
      if (kind === "shell") return "shell";
      if (own?.kind === "fund" || (kind === "fund" && (!own || FUND.test(f.name)))) return "fund";
      if (i.close === null) return "not traded";
      if (own?.foreign) return "foreign";
      if (own && (own.rows.findLast((r) => r.at < moment && r.figure !== "shares")?.currency ?? "USD") !== "USD") return "currency";
      if (i.close < CHEAPEST) return "below a dollar";
      if (!own || !b) return "no figures";
      Object.assign(i, { end: b.end, sales: b.sales, profit: b.profit, oneTime: b.oneTime });
      if (Date.parse(date) - Date.parse(b.end) > OLD_DAYS * DAY) return "old figures";
      const lender = own.kind === "lender";
      if (b.profit[0] !== null && !lender && b.sales[0] === null && b.profit[0] <= 0) return "no sales";
      if (b.profit[0] === null || (!lender && b.sales[0] === null)) return "no figures";
      // Its reports are those of a company: without a sector there is nothing to compare it with.
      if (kind === "fund") return "no sector";
      const traded = tradedOn(m, f, last, i.close);
      // Too few to know the usual trade: a takeover does not show in them either.
      if (Number.isNaN(traded)) return "few prices";
      const from = Math.max(f.first, day - YEAR, cut);
      if (looksSigned(movesOf(Array.from({ length: day - from + 1 }, (_, n) => ((v) => (v > 0 ? v : null))(printed(m, f, from + n))), f.splits.flatMap(([d, ratio]) => (d > from && d <= day ? [[d - from, ratio] as [number, number]] : []))))) return "takeover";
      if ((lender ? b.profit : b.sales)[1] === null) return "two years";
      const splits = { days: m.days.slice(0, day + 1), splits: f.splits.filter(([d]) => d <= day), breaks: f.breaks.filter((d) => d <= day) };
      i.shares = sharesAt(own, b.end, date, moment, s.site, splits, traded);
      if (!i.shares) return "shares";
      if (s.site.mayBeOld(own.rows, date, moment, splits, traded, i.shares.worked)) return "old shares";
      const value = i.close * i.shares.now;
      i.size = sizeOf(value);
      const measured = measuredBy(b, lender, value, margin);
      if (!measured) return lender ? "lender loss" : "no sales";
      if (measured.by === "sales" && measured.multiple > MOST_SALES) return "no sales";
      if (i.shares.worked && measured.by !== "sales" && measured.multiple < 2) return "shares";
      i.by = measured.by;
      i.multiple = { today: measured.multiple, own: null, sector: measured.multiple };
      return null;
    })();
    i.reason = none;
    // The groups hold everybody whose newest figures were looked at, also when there is no forecast for a reason after them.
    if (own && b && own.kind !== "fund" && !own.foreign && kind === "company" && i.end && none !== "old figures") draft.grown = grownOf(b, f.sector, own.kind === "lender");
  }
  const groups = growthGroups(all.flatMap((d) => d.grown ?? []));
  const sectors = new Map((["profit", "sales", "lender"] as const).map((by) => [by, groupMiddles(all.flatMap(({ i }) => (i.reason === null && i.by === by ? [{ value: Math.log(i.multiple!.today), keys: [i.sector] }] : [])), FEWEST_IN_SECTOR)]));
  const months: number[] = [];
  for (let d = day - 1; d >= 0 && months.length < PAST_MONTHS; d--) if (firstOfMonth(m.days, d)) months.push(d);
  for (const { i, f, grown } of all) {
    if (grown) i.growth = ((g) => ({ own: grown.own, middle: g.middle, jumps: g.jumps }))(groups(grown));
    if (i.reason !== null) continue;
    const cut = f.breaks.findLast((d) => d <= day) ?? 0;
    const past = months.flatMap((d) => (d < f.first || d < cut ? [] : ((x) => (x && x.by === i.by ? [Math.log(x.multiple)] : []))(measuredOn(m, f, d, s, margin, memory))));
    i.multiple!.own = past.length >= FEWEST_PAST ? Math.exp(middleOf(past)) : null;
    i.multiple!.sector = Math.exp(sectors.get(i.by)!([i.sector])!);
  }
  return all.map((d) => d.i);
}

/* ------------------------------------------------------------------ the numbers that are shown */

type Written = { text: string; value: number };
const written = (n: number, decimals: number, before = "", after = "", unit = 1): Written => {
  const text = n.toFixed(decimals);
  return { text: `${before}${text}${after}`, value: Number(text) * unit };
};
/** At least three digits: 1.90, 54.3, 107.5. */
const digits = (n: number) => (n >= 10 ? 1 : n >= 1 ? 2 : n >= 0.1 ? 3 : 4);
const UNITS = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"], [1, ""]] as const;
const large = (n: number, before = ""): Written => {
  const [unit, name] = UNITS.find(([u]) => n >= u * 0.99995) ?? UNITS[4]!;
  return written(n / unit, digits(n / unit), before, name, unit);
};
const [WHOLE_FROM, TENTHS_FROM] = [50, 5];
/** A price as it is shown next to a stock that costs `close`: whole dollars from $50 on, cents below. Pure. */
export const shownPrice = (n: number, close: number): number => Number(n.toFixed(close >= WHOLE_FROM ? 0 : 2));
/** How exactly a table has to add up: to the dollar, for cheap shares to ten cents and to the cent. */
export const addsUpTo = (close: number): number => (close >= WHOLE_FROM ? 1 : close >= TENTHS_FROM ? 0.1 : 0.01);

/** One column of the table: what it is made of, from the top down, and the price that comes out of the rounded numbers. */
export type Column = { cells: string[]; price: number };
export type Parts = { by: By; base: number; margin: number | null; shares: number; multiple: number };
/** The rows of the table, as they are named. */
export const ROWS: Readonly<Record<By, readonly string[]>> = {
  profit: ["Sales", "Profit margin", "Shares", "Profit per share", "Price to profit"],
  sales: ["Sales", "Shares", "Sales per share", "Price to sales"],
  lender: ["Profit per share", "Price to profit"],
};

/**
 * Rounds first and multiplies then. `known`: the price is a close that is known; then the last number is the one that
 * leads to it from the others. A digit more where it does not add up otherwise. Pure.
 */
export function columnOf(p: Parts, close: number, known = false): Column {
  const step = addsUpTo(close);
  const base = large(p.base, "$");
  const margin = p.by === "profit" ? written(p.margin! * 100, digits(p.margin! * 100), "", "%") : null;
  const shares = large(p.shares);
  const exact = p.by === "lender" ? p.base / p.shares : (base.value * (margin ? margin.value / 100 : 1)) / shares.value;
  let best: Column | null = null;
  for (let more = 0; more <= 4; more++) {
    const each = written(exact, Math.max(2, digits(exact)) + more, "$");
    const top = known ? close / each.value : p.multiple;
    const times = written(top, digits(top) + (known ? more : 0));
    const price = known ? shownPrice(close, close) : shownPrice(each.value * times.value, close);
    const cells = [...(p.by === "lender" ? [] : [base.text]), ...(margin ? [margin.text] : []), ...(p.by === "lender" ? [] : [shares.text]), each.text, times.text];
    best = { cells, price };
    const near = (n: number) => Math.round(n / step) === Math.round(price / step) || Math.abs(n - price) < step / 2;
    if (near(each.value * times.value) && (p.by === "lender" || near(exact * times.value))) break;
  }
  return best!;
}

/** Whether a column adds up for somebody with a calculator: from its last two numbers, and from the first ones down. Pure. */
export function addsUp(by: By, { cells, price }: Column, close: number): boolean {
  const v = cells.map((t) => ((m) => (m ? Number(m[1]) * ({ T: 1e12, B: 1e9, M: 1e6, K: 1e3, "%": 0.01 }[m[2]!] ?? 1) : NaN))(/^\$?([\d.]+)([TBMK%]?)$/.exec(t)));
  const [each, times] = v.slice(-2) as [number, number];
  const exact = by === "lender" ? each : by === "profit" ? (v[0]! * v[1]!) / v[2]! : v[0]! / v[1]!;
  const shown = Math.abs(exact - each) <= 0.5000001 * 10 ** -(cells.at(-2)!.split(".")[1]?.length ?? 0);
  return cells.length === ROWS[by].length && shown && [each, exact].every((n) => Math.abs(n * times - price) < addsUpTo(close));
}

/** The step by which all inputs move until the price is `factor` times as high: shares the other way. Pure. */
export function stepFor(by: By, factor: number): number {
  const power = by === "profit" ? 3 : 2;
  let [low, high] = [-0.999, 0.999];
  for (let n = 0; n < 60; n++) {
    const t = (low + high) / 2;
    if ((1 + t) ** power / (1 - t) < factor) low = t;
    else high = t;
  }
  return (low + high) / 2;
}
const moved = (p: Parts, t: number): Parts => ({ by: p.by, base: p.base * (1 + t), margin: p.margin === null ? null : p.margin * (1 + t), shares: p.shares * (1 - t), multiple: p.multiple * (1 + t) });

export type Forecast = {
  by: By;
  /** What the forecast is made of, before anything is rounded. */
  parts: Parts;
  last: Column;
  low: Column;
  mid: Column;
  high: Column;
  /** A quarter of the way. */
  months3: number;
  /** "One-time losses left out." */
  oneTime: boolean;
};
export type Answer = Forecast | { none: Reason };

/** The price a model comes to. Without errors of the past there is no Low and High yet: both are then the forecast itself. Pure. */
export function forecastOf(model: Model, i: Inputs, errors: Errors | null): Answer {
  if (i.reason !== null) return { none: i.reason };
  const { base, margin } = model.ahead(i);
  const { now, before } = i.shares!;
  const change = before === null ? 1 : Math.min(1 + SHARES_STEP, Math.max(1 - SHARES_STEP, now / before));
  const parts: Parts = { by: i.by, base, margin, shares: now * change, multiple: blended(i.multiple!) };
  const mid = columnOf(parts, i.close!);
  const at = (q: number) => columnOf(moved(parts, stepFor(i.by, Math.exp(q))), i.close!);
  const [low, high] = errors ? errors[i.size].map(at) : [mid, mid];
  const last = columnOf({ by: i.by, base: (i.by === "lender" ? i.profit : i.sales)[0]!, margin: i.by === "profit" ? i.profit[0]! / i.sales[0]! : null, shares: now, multiple: i.multiple!.today }, i.close!, true);
  return { by: i.by, parts, last, low: low!, mid, high: high!, months3: shownPrice(i.close! + (mid.price - i.close!) / 4, i.close!), oneTime: i.by !== "sales" && i.oneTime > 0 };
}

/** The same inputs have the same one, whatever order their fields come in. */
export function hashOf(i: Inputs): string {
  const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
  return crypto.createHash("sha256").update(JSON.stringify(sorted(i))).digest("hex");
}

/* ------------------------------------------------------------------ files */

export type Params = Fitted & { errors: Errors | null };
export const readParams = (): Params => JSON.parse(fs.readFileSync(new URL("../data/price-forecast.params.json", import.meta.url), "utf8")) as Params;

type Reader = Site & { readFinancials: (file: string, cik: number) => Promise<(Filings & { rows: ReadonlyArray<FigureRow> }) | null> };
/** Every company's figures by the site's own reader (see readFigures in projection-v2.ts), without what is not needed. */
export async function readFilings(file: string, ciks: Iterable<number>): Promise<{ site: Site; filings: Map<number, Filings> }> {
  const site = (await import(new URL("../../../apps/web/lib/falcon/financials.ts", import.meta.url).href)) as Reader;
  const filings = new Map<number, Filings>();
  for (const cik of ciks) {
    const f = await site.readFinancials(file, cik);
    if (f) filings.set(cik, { kind: f.kind, foreign: f.foreign, reports: f.reports.map(({ at, end }) => ({ at, end })), rows: f.rows.flatMap(({ figure, end, months, value, currency, at }) => (FIGURES.has(figure) ? [{ figure, end, months, value, currency, at }] : [])) });
  }
  return { site, filings };
}

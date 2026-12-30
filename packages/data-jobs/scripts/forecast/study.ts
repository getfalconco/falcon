/**
 * The test of the Falcon Forecast: rows of (company, start day) with what was forecast and what came, and the measures.
 * The plan is research/forecast/PLAN.md; the calculation is the one of src/price-forecast.ts, nothing is counted a second way.
 */

import { closeMinute, nyInstant, sessions } from "../../src/calendar.ts";
import { cutAt, laterPrice, splitsBetween, type Market } from "../../src/market.ts";
import { businessAt, falconForecast, forecastOf, grownOf, grows, growthGroups, inputsOn, marginsOf, middleOf, newestEnd, sameEnd, sharesAt, type Business, type By, type Errors, type Filings, type Fitted, type Grown, type Pull, type Reason, type Shares, type Site, type Sources } from "../../src/price-forecast.ts";
import { SIZES, type Size } from "../../src/projection.ts";
import { dice } from "../projection/study.ts";

/** The first session of each month. */
export const startsIn = (from: string, to: string): string[] => sessions(from, to).filter((d, i, all) => i === 0 || all[i - 1]!.slice(0, 7) !== d.slice(0, 7));
export const FITTING = { from: "2021-03-01", to: "2023-12-31", known: "2023-12-31" } as const;
export const TESTING = { from: "2024-01-01", to: "2025-12-31", known: "2026-12-28" } as const;
export const PRICED = { from: "2024-08-01", to: "2025-12-31" } as const;
export const closing = (day: string) => nyInstant(day, closeMinute(day));

/* ------------------------------------------------------------------ the business */

export type BusinessRow = {
  cik: number; month: string; lender: boolean; b: Business; grown: Grown; middle: number; jumps: number; shares: Shares | null;
  /** What the 12 months after its newest report came to. `per`: the number of shares then, in those of the start day; null when it is not known or no longer comparable. */
  out: { sales: number | null; profit: number | null; per: number | null };
  /** Listed on the start day, by the prices we have. */
  priced: boolean;
};
/** `none`: rows without an outcome yet: it stopped reporting, or changed its year. `odd`: the number of shares changed by too much. */
export type BusinessRows = { rows: BusinessRow[]; none: number; odd: number };

const yearLater = (end: string) => new Date(Date.UTC(Number(end.slice(0, 4)) + 1, Number(end.slice(5, 7)), 0)).toISOString().slice(0, 10);
const nyDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * Every company with two years of figures on each start day. Nothing that SEC accepted after `known` is looked at.
 * `market`: for the splits, which are known from its first day on.
 */
export function businessRows(all: ReadonlyMap<number, Filings>, sector: (cik: number) => string | null, starts: readonly string[], known: string, site: Site, market: Market | null): BusinessRows {
  const out: BusinessRows = { rows: [], none: 0, odd: 0 };
  const limit = nyInstant(known, 24 * 60);
  const firms = new Map((market?.firms ?? []).map((f) => [f.cik, f]));
  const place = (day: string) => (market ? market.days.findLastIndex((d) => d <= day) : -1);
  const memory = new Map<string, { b: Business; day: string; moment: number } | null>();
  const splitsOf = (cik: number, day: string): Parameters<typeof sharesAt>[5] => {
    const [f, at] = [firms.get(cik), place(day)];
    return f && market && at >= 0 ? { days: market.days.slice(0, at + 1), splits: f.splits.filter(([d]) => d <= at), breaks: f.breaks.filter((d) => d <= at) } : null;
  };
  for (const start of starts) {
    const moment = closing(start);
    const list: Array<Omit<BusinessRow, "middle" | "jumps" | "out">> = [];
    for (const [cik, f] of all) {
      const its = f.foreign || f.kind === "fund" ? null : sector(cik);
      if (!its) continue;
      const end = newestEnd(f, moment);
      if (!end || Date.parse(start) - Date.parse(end) > 200 * 86_400_000) continue;
      // Who tells no profit per share has no shares that are traded.
      if (!f.rows.some((r) => r.figure === "eps" && sameEnd(r.end, end) && r.at < moment)) continue;
      const b = businessAt(f, moment, site.known)!;
      const lender = f.kind === "lender";
      if (b.profit[0] === null || (lender ? b.profit : b.sales)[1] === null || (!lender && !(b.sales[0]! > 0 && b.sales[1]! > 0))) continue;
      const firm = firms.get(cik);
      const at = place(start);
      list.push({ cik, month: start.slice(0, 7), lender, b, grown: grownOf(b, its, lender), shares: sharesAt(f, end, start, moment, site, splitsOf(cik, start)), priced: !!firm && at >= firm.first && at < firm.first + firm.length });
    }
    const groups = growthGroups(list.map((r) => r.grown));
    for (const r of list) {
      const f = all.get(r.cik)!;
      const end = yearLater(r.b.end);
      const key = `${r.cik} ${end}`;
      if (!memory.has(key)) {
        const told = f.reports.filter((x) => sameEnd(x.end, end) && x.at < limit).reduce((m, x) => Math.min(m, x.at), Infinity);
        const b = Number.isFinite(told) ? businessAt(f, told + 1, site.known) : null;
        memory.set(key, b && sameEnd(b.end, end) ? { b, day: nyDay.format(told), moment: told + 1 } : null);
      }
      const then = memory.get(key)!;
      if (!then) {
        out.none++;
        continue;
      }
      let per: number | null = null;
      if (r.shares) {
        const later = sharesAt(f, then.b.end, then.day, then.moment, site, splitsOf(r.cik, then.day));
        const firm = firms.get(r.cik);
        const [from, to] = [place(start), place(then.day)];
        const split = firm?.breaks.some((d) => d > from && d <= to) ? null : firm ? splitsBetween(firm, from, to) : 1;
        if (later && split) per = later.now / split;
        if (per !== null && (per / r.shares.now < 2 / 3 || per / r.shares.now > 1.5)) {
          per = null;
          out.odd++;
        }
      }
      out.rows.push({ ...r, ...groups(r.grown), out: { sales: then.b.sales[0], profit: then.b.profit[0], per } });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ fitting */

export const AS = Array.from({ length: 10 }, (_, k) => (k + 1) / 10);
export const CS = [0.05, 0.1, 0.2, 0.4, 0.8, null] as const;
export const VS = Array.from({ length: 21 }, (_, k) => k / 20);

/** The mean size of the errors, each less the middle one of its month and at most `most`. Pure. */
export function lossOf(rows: readonly { month: string }[], error: (row: number) => number, most: number): number {
  const months = new Map<string, number[]>();
  const all = rows.map((r, i) => {
    const e = error(i);
    const list = months.get(r.month);
    if (list) list.push(e);
    else months.set(r.month, [e]);
    return e;
  });
  const middles = new Map([...months].map(([m, v]) => [m, middleOf(v)]));
  return all.reduce((sum, e, i) => sum + Math.min(most, Math.abs(e - middles.get(rows[i]!.month)!)), 0) / rows.length;
}

export type Tried<T> = { best: T; tried: Array<T & { loss: number }>; rows: number };
export function fitPull(rows: readonly BusinessRow[], lender: boolean): Tried<Pull> {
  const own = rows.filter((r) => r.lender === lender && r.grown.own !== null);
  const pairs = own.flatMap((r) => ((now, then) => (now! > 0 && then! > 0 ? [{ month: r.month, own: r.grown.own!, jumps: r.jumps, middle: r.middle, y: Math.log(then! / now!) }] : []))(lender ? r.b.profit[0] : r.b.sales[0], lender ? r.out.profit : r.out.sales));
  const tried = AS.flatMap((a) => CS.map((c) => ({ a, c, loss: lossOf(pairs, (i) => ((p) => p.y - grows({ a, c }, p.own, p.jumps, p.middle))(pairs[i]!), Math.log(2)) }))).sort((p, q) => p.loss - q.loss);
  return { best: { a: tried[0]!.a, c: tried[0]!.c }, tried, rows: pairs.length };
}
export function fitMargin(rows: readonly BusinessRow[]): Tried<{ v: number }> {
  const pairs = rows.flatMap((r) => {
    if (r.lender || !(r.b.profit[0]! > 0) || !(r.out.sales! > 0) || r.out.profit === null) return [];
    return [{ month: r.month, ...marginsOf(r.b)!, y: r.out.profit / r.out.sales! }];
  });
  const tried = VS.map((v) => ({ v, loss: lossOf(pairs, (i) => ((p) => p.y - p.now - v * (p.middle - p.now))(pairs[i]!), 0.5) })).sort((p, q) => p.loss - q.loss);
  return { best: { v: tried[0]!.v }, tried, rows: pairs.length };
}
export function fit(rows: readonly BusinessRow[]): { fitted: Fitted; sales: Tried<Pull>; lenders: Tried<Pull>; margin: Tried<{ v: number }> } {
  const [sales, lenders, margin] = [fitPull(rows, false), fitPull(rows, true), fitMargin(rows)];
  return { fitted: { sales: sales.best, lenders: lenders.best, margin: margin.best.v }, sales, lenders, margin };
}

/* ------------------------------------------------------------------ measures: one number for each month */

export type Monthly = { mean: number; interval: [number, number]; months: Record<string, number>; rows: number };
const DRAWS = 2000;
/** The mean of the months' numbers, and its 90% interval with months drawn again. Pure. */
export function overMonths(months: Record<string, number>, rows: number, seed = 20261229): Monthly {
  const v = Object.values(months);
  const next = dice(seed);
  const means = Array.from({ length: DRAWS }, () => v.reduce((s) => s + v[Math.floor(next() * v.length)]!, 0) / v.length).sort((a, b) => a - b);
  const at = (q: number) => means[Math.round(q * (DRAWS - 1))]!;
  return { mean: v.reduce((a, b) => a + b, 0) / v.length, interval: [at(0.05), at(0.95)], months, rows };
}
/** `of`: one number out of a month's rows, null when there are too few. Pure. */
export function monthly<T extends { month: string }>(rows: readonly T[], of: (own: T[]) => number | null): Monthly {
  const own = new Map<string, T[]>();
  for (const r of rows) (own.get(r.month) ?? own.set(r.month, []).get(r.month)!).push(r);
  return overMonths(Object.fromEntries([...own].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([m, list]) => ((n) => (n === null || !Number.isFinite(n) ? [] : [[m, n]]))(of(list)))), rows.length);
}
export const less = (a: Monthly, b: Monthly): Monthly => overMonths(Object.fromEntries(Object.keys(a.months).flatMap((m) => (m in b.months ? [[m, a.months[m]! - b.months[m]!]] : []))), a.rows);

/** The middle outcome of the tenth with the highest value less that of the tenth with the lowest. Pure. */
export function tenths<T>(rows: readonly T[], said: (r: T) => number, came: (r: T) => number): number | null {
  if (rows.length < 50) return null;
  const sorted = rows.toSorted((a, b) => said(a) - said(b));
  const n = Math.floor(rows.length / 10);
  return middleOf(sorted.slice(-n).map(came)) - middleOf(sorted.slice(0, n).map(came));
}
const off = (forecast: number, came: number) => Math.abs(forecast - came) / Math.abs(came);

type PerShare = { month: string; said: number; same: number; again: number; came: number };
export function judgeBusiness(all: readonly BusinessRow[], p: Fitted) {
  const sold = all.flatMap((r) => (r.lender || !(r.out.sales! > 0) ? [] : [{ month: r.month, now: r.b.sales[0]!, said: r.b.sales[0]! * Math.exp(grows(p.sales, r.grown.own, r.jumps, r.middle)), again: r.b.sales[0]! ** 2 / r.b.sales[1]!, came: r.out.sales! }]));
  const each = all.flatMap((r): Array<PerShare & { profitable: boolean; lender: boolean; priced: boolean }> => {
    const [now, before] = r.b.profit;
    if (!r.shares || r.out.per === null || !r.out.profit || !now) return [];
    if (!r.lender && !(r.b.sales[0]! > 0)) return [];
    const change = r.shares.before === null ? 1 : Math.min(1.05, Math.max(0.95, r.shares.now / r.shares.before));
    const grown = Math.exp(grows(r.lender ? p.lenders : p.sales, r.grown.own, r.jumps, r.middle));
    const margins = marginsOf(r.b);
    const profit = r.lender ? now * (now > 0 ? grown : 1) : r.b.sales[0]! * grown * (margins!.now + p.margin * (margins!.middle - margins!.now));
    const same = now / r.shares.now;
    return [{ month: r.month, said: profit / (r.shares.now * change), same, again: now > 0 && before! > 0 ? (same * now) / before! : same, came: r.out.profit / r.out.per, profitable: now > 0, lender: r.lender, priced: r.priced }];
  });
  const errors = (rows: readonly { month: string; came: number }[], said: (r: any) => number) => monthly(rows, (own) => middleOf(own.map((r) => off(said(r), r.came))));
  const sales = { falcon: errors(sold, (r) => r.said), same: errors(sold, (r) => r.now), again: errors(sold, (r) => r.again) };
  const perShare = (rows: readonly PerShare[]) => {
    const e = { falcon: errors(rows, (r) => r.said), same: errors(rows, (r) => r.same), again: errors(rows, (r) => r.again) };
    const right = monthly(rows, (own) => own.filter((r) => Math.sign(r.said - r.same) === Math.sign(r.came - r.same) && r.came !== r.same).length / own.length);
    const up = monthly(rows, (own) => own.filter((r) => r.came > r.same).length / own.length);
    return { rows: rows.length, errors: e, lessThanSame: less(e.falcon, e.same), lessThanAgain: less(e.falcon, e.again), direction: right, alwaysUp: up, aboveAlwaysUp: less(right, up) };
  };
  return {
    sales: { rows: sold.length, errors: sales, lessThanSame: less(sales.falcon, sales.same), lessThanAgain: less(sales.falcon, sales.again), tenths: monthly(sold, (own) => tenths(own, (r) => r.said / r.now, (r) => r.came / r.now - 1)) },
    perShare: perShare(each.filter((r) => r.profitable)),
    withoutProfit: perShare(each.filter((r) => !r.profitable)),
    lenders: perShare(each.filter((r) => r.profitable && r.lender)),
    listed: perShare(each.filter((r) => r.profitable && r.priced)),
  };
}

/* ------------------------------------------------------------------ the price */

export type PriceRow = { cik: number; day: string; month: string; size: Size; by: By; close: number; mid: number; months3: number; /** Prices that came, in the shares of the start day. Null: across a day that cannot be compared. */ later: Record<63 | 252, number | null>; early: boolean; gone: boolean };
export type PriceRows = { rows: PriceRow[]; reasons: Partial<Record<Reason, number>>; unclear: number; /** Forecasts more than 60% above or 50% below the close. */ far: number };

export function priceRows(full: Market, starts: readonly string[], s: Sources, p: Fitted, gone: ReadonlySet<number> = new Set()): PriceRows {
  const out: PriceRows = { rows: [], reasons: {}, unclear: 0, far: 0 };
  const model = falconForecast(p);
  const memory = new Map();
  const firms = new Map(full.firms.map((f) => [f.cik, f]));
  for (const start of starts) {
    const m = cutAt(full, start);
    const day = m.days.length - 1;
    if (m.days[day] !== start) throw new Error(`there are no prices of ${start}`);
    for (const i of inputsOn(m, day, s, p.margin, memory)) {
      const a = forecastOf(model, i, null);
      if ("none" in a) {
        out.reasons[a.none] = (out.reasons[a.none] ?? 0) + 1;
        continue;
      }
      const f = firms.get(i.cik)!;
      const [three, year] = ([63, 252] as const).map((n) => laterPrice(full, f, day, n));
      if (!three || !year) throw new Error(`${start}: its outcome is not over`);
      const price = (x: typeof three) => (x === "unclear" ? null : x!.price);
      if (three === "unclear" || year === "unclear") out.unclear++;
      if (a.mid.price > 1.6 * i.close! || a.mid.price < 0.5 * i.close!) out.far++;
      out.rows.push({ cik: i.cik, day: start, month: start.slice(0, 7), size: i.size, by: a.by, close: i.close!, mid: a.mid.price, months3: a.months3, later: { 63: price(three), 252: price(year) }, early: year !== "unclear" && year.early, gone: gone.has(i.cik) });
    }
  }
  return out;
}

export function judgePrice(all: readonly PriceRow[], sessions: 63 | 252) {
  const of = (list: readonly PriceRow[]) => {
    const rows = list.flatMap((r) => ((came) => (came === null ? [] : [{ month: r.month, close: r.close, said: sessions === 63 ? r.months3 : r.mid, mid: r.mid, came }]))(r.later[sessions]));
    if (rows.length === 0) return null;
    const falcon = monthly(rows, (own) => middleOf(own.map((r) => Math.abs(r.came / r.said - 1))));
    const close = monthly(rows, (own) => middleOf(own.map((r) => Math.abs(r.came / r.close - 1))));
    const right = monthly(rows, (own) => own.filter((r) => Math.sign(r.mid - r.close) === Math.sign(r.came - r.close) && r.came !== r.close).length / own.length);
    const up = monthly(rows, (own) => own.filter((r) => r.came > r.close).length / own.length);
    return {
      rows: rows.length, falcon, lastClose: close, lessThanClose: less(falcon, close), direction: right, alwaysUp: up, aboveAlwaysUp: less(right, up),
      saidUp: monthly(rows, (own) => own.filter((r) => r.mid > r.close).length / own.length),
      saidMiddle: monthly(rows, (own) => middleOf(own.map((r) => r.mid / r.close - 1))), cameMiddle: monthly(rows, (own) => middleOf(own.map((r) => r.came / r.close - 1))),
      tenths: monthly(rows, (own) => tenths(own, (r) => r.mid / r.close, (r) => r.came / r.close - 1)),
    };
  };
  const by = <K extends string>(keys: readonly K[], key: (r: PriceRow) => K) => Object.fromEntries(keys.map((k) => [k, of(all.filter((r) => key(r) === k))]));
  return { all: of(all), size: by(SIZES, (r) => r.size), by: by(["profit", "sales", "lender"], (r) => r.by), today: of(all.filter((r) => !r.gone)) };
}

const quantile = (sorted: readonly number[], q: number): number => {
  const at = q * (sorted.length - 1);
  const k = Math.floor(at);
  return k + 1 < sorted.length ? sorted[k]! + (at - k) * (sorted[k + 1]! - sorted[k]!) : sorted[k]!;
};
/** The 20 and 80 percent points of how wrong the forecasts of 12 months were, for each size. Pure. */
export function errorsOf(rows: readonly PriceRow[]): Errors {
  return Object.fromEntries(SIZES.map((size) => {
    const v = rows.flatMap((r) => (r.size === size && r.later[252] ? [Math.log(r.later[252] / r.mid)] : [])).sort((a, b) => a - b);
    if (v.length < 100) throw new Error(`only ${v.length} errors for ${size}`);
    return [size, [quantile(v, 0.2), quantile(v, 0.8)]];
  })) as unknown as Errors;
}
/** How many ended below Low and above High, on start days from `from`, with the errors that were known on each of them. */
export function judgeRange(rows: readonly PriceRow[], days: readonly string[], from: string) {
  const kept = new Map<string, Errors | null>();
  const over = (day: string) => days[days.indexOf(day) + 252]!;
  const told = rows.filter((r) => r.day >= from && r.later[252] !== null).flatMap((r) => ((e) => (e ? [{ month: r.month, size: r.size, below: r.later[252]! < r.mid * Math.exp(e[r.size][0]), above: r.later[252]! > r.mid * Math.exp(e[r.size][1]) }] : []))(knownErrors(r.day)));
  function knownErrors(day: string): Errors | null {
    if (!kept.has(day)) kept.set(day, ((v) => (v.length ? errorsOf(v) : null))(rows.filter((r) => over(r.day) <= day)));
    return kept.get(day)!;
  }
  const share = (list: typeof told) => ({ rows: list.length, below: monthly(list, (own) => own.filter((r) => r.below).length / own.length), above: monthly(list, (own) => own.filter((r) => r.above).length / own.length) });
  return { all: share(told), size: Object.fromEntries(SIZES.map((s) => [s, share(told.filter((r) => r.size === s))])) };
}

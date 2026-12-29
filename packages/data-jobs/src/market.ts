/**
 * The prices and companies of a Workflows pack (PACK.md), read for calculations over all stocks, and what a day in the
 * past knew of them: `cutAt` takes everything away that came later, also what later splits did to the numbers.
 */

import fs from "node:fs";
import path from "node:path";
import { layOut, type Ended, type OutsideRow, type PriceRow } from "./pack.ts";
import { facts } from "./companies.ts";

export type Firm = {
  cik: number;
  ticker: string;
  name: string;
  /** "Unknown" when SEC gives no industry: mostly funds. Of today, like `sic`. */
  sector: string;
  sic: number | null;
  first: number;
  length: number;
  start: number;
  splits: Array<[number, number]>;
  breaks: number[];
  /** Its last session, when it is certain that it left the market. */
  left: number | null;
};
export type Market = { days: string[]; firms: Firm[]; /** In the shares of the last day. */ close: Float32Array; /** Dollars usually traded a day, see PACK.md. */ typical: Float32Array; /** SPY's place in `firms`. */ spy: number };

type PackFile = { days: string[]; sectors: string[]; cells: number; benchmark: number; companies: { cik: number[]; ticker: string[]; name: string[]; sector: number[]; first: number[]; length: number[]; start: number[]; splits: Array<Array<[number, number]>>; breaks: number[][]; ended?: Array<{ day: number } | null> } };

export function readMarket(dir: string): Market {
  const p = JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8")) as PackFile;
  const c = p.companies;
  const file = fs.openSync(path.join(dir, "prices.bin"), "r");
  // Four blocks: open, close, volume, typical.
  const block = (n: number) => {
    const bytes = Buffer.alloc(p.cells * 4);
    if (fs.readSync(file, bytes, 0, bytes.length, n * p.cells * 4) !== bytes.length) throw new Error("prices.bin is shorter than pack.json says");
    return new Float32Array(bytes.buffer, bytes.byteOffset, p.cells);
  };
  try {
    const known = facts().companies;
    const firms = c.cik.map((cik, i) => ({ cik, ticker: c.ticker[i]!, name: c.name[i]!, sector: p.sectors[c.sector[i]!]!, sic: known[c.ticker[i]!]?.[0] ?? null, first: c.first[i]!, length: c.length[i]!, start: c.start[i]!, splits: c.splits[i]!, breaks: c.breaks[i]!, left: c.ended?.[i]?.day ?? null }));
    return { days: p.days, firms, close: block(1), typical: block(3), spy: p.benchmark };
  } finally {
    fs.closeSync(file);
  }
}

/** The product of the splits after one day, up to another one. */
export const splitsBetween = (f: Pick<Firm, "splits">, after: number, to = Infinity): number => f.splits.reduce((n, [d, ratio]) => (d > after && d <= to ? n * ratio : n), 1);

/**
 * The close as it was printed on that day, NaN without a trade. Rounded as far as a single-precision number is exact, so
 * that it comes out the same before and after a later split.
 */
export function printed(m: Market, f: Firm, day: number): number {
  if (day < f.first || day >= f.first + f.length) return NaN;
  const v = m.close[f.start + day - f.first]! * splitsBetween(f, day);
  const unit = v < 100 ? 1e4 : v < 1000 ? 1e3 : v < 1e5 ? 100 : 1;
  return Math.round(v * unit) / unit;
}

/** `price`: the last one up to that day, in the shares of the start day, whose own close is `from`. `early`: it left the market or stopped trading before. */
export type Later = { from: number; price: number; on: string; early: boolean };
/**
 * What a stock cost `sessions` after a day, as research/projection/PLAN.md counts it. "unclear": a day in between cannot
 * be compared. Null when that day is not over yet, or the stock had no price up to the start day. Pure.
 */
export function laterPrice(m: Market, f: Firm, day: number, sessions: number): Later | "unclear" | null {
  const end = day + sessions;
  if (end >= m.days.length) return null;
  if (f.breaks.some((d) => d > day && d <= end)) return "unclear";
  const last = (from: number) => {
    for (let d = Math.min(from, f.first + f.length - 1); d >= f.first; d--) if (m.close[f.start + d - f.first]! > 0) return d;
    return -1;
  };
  const [a, b] = [last(day), last(end)];
  if (a < 0) return null;
  return { from: printed(m, f, a), price: printed(m, f, b) * splitsBetween(f, a, b), on: m.days[b]!, early: f.first + f.length - 1 < end };
}

/** The market as it was known after the close of `last`. Pure. */
export function cutAt(m: Market, last: string): Market {
  const end = m.days.findLastIndex((d) => d <= last);
  if (end < 0) throw new Error(`${last} is before the first session`);
  const firms: Firm[] = [];
  let [cells, spy] = [0, -1];
  for (const [i, f] of m.firms.entries()) {
    if (f.first > end) continue;
    if (i === m.spy) spy = firms.length;
    const length = Math.min(f.length, end - f.first + 1);
    firms.push({ ...f, length, start: cells, splits: f.splits.filter(([d]) => d <= end), breaks: f.breaks.filter((d) => d <= end), left: f.left !== null && f.left <= end ? f.left : null });
    cells += length;
  }
  const [close, typical] = [new Float32Array(cells), new Float32Array(cells)];
  const old = new Map(m.firms.map((f) => [f.cik, f]));
  for (const f of firms) {
    const from = old.get(f.cik)!;
    const later = splitsBetween(from, end);
    typical.set(m.typical.subarray(from.start, from.start + f.length), f.start);
    for (let k = 0; k < f.length; k++) close[f.start + k] = m.close[from.start + k]! * later;
  }
  return { days: m.days.slice(0, end + 1), firms, close, typical, spy };
}

/**
 * Adds prices the pack does not have: companies that left, and the days before a company changed its ticker. A day the
 * pack has stays as it is there. Pure.
 */
export function withOutside(m: Market, rows: readonly OutsideRow[], ended: readonly Ended[]): Market {
  const listed = new Map(m.firms.map((f) => [f.cik, f]));
  const gone = new Map(ended.map((e) => [e.cik, e]));
  const place = new Map(m.days.map((d, i) => [d, i]));
  const own = new Map<number, OutsideRow[]>();
  for (const r of rows) {
    const f = listed.get(r.cik);
    if (!f && !gone.has(r.cik)) continue;
    const day = place.get(r.date);
    if (day === undefined || (f && day >= f.first)) continue;
    const list = own.get(r.cik);
    if (list) list.push(r);
    else own.set(r.cik, [r]);
  }
  const changed: PriceRow[] = [];
  const breaks = new Set<string>();
  const firms: Firm[] = [];
  for (const [cik, list] of own) {
    for (const r of list) if (r.break) breaks.add(`${cik} ${r.date}`);
    for (const r of list) changed.push(r);
    const f = listed.get(cik);
    if (!f) continue;
    const split = new Map(f.splits);
    for (let d = f.first; d < f.first + f.length; d++) {
      const close = printed(m, f, d);
      // Only closes are read here; the dollars come from `typical` again below.
      if (close > 0) changed.push({ cik, date: m.days[d]!, open: close, close, volume: 0, split: split.get(d) ?? null });
      if (f.breaks.includes(d)) breaks.add(`${cik} ${m.days[d]}`);
    }
  }
  const names = [...own.keys()].map((cik) => ({ cik, ticker: (listed.get(cik) ?? gone.get(cik))!.ticker, name: (listed.get(cik) ?? gone.get(cik))!.name, sector: (listed.get(cik) ?? gone.get(cik))!.sector, benchmark: false }));
  const more = layOut(changed, breaks, names, m.days);
  const known = facts().companies;
  const [close, typical] = [[] as Float32Array[], [] as Float32Array[]];
  let [cells, spy] = [0, -1];
  const add = (f: Omit<Firm, "start">, c: Float32Array, t: Float32Array) => {
    firms.push({ ...f, start: cells });
    close.push(c);
    typical.push(t);
    cells += c.length;
  };
  const leftOn = (cik: number) => place.get(gone.get(cik)?.day ?? "") ?? null;
  for (const [i, was] of m.firms.entries()) {
    const f = { ...was, left: was.left ?? leftOn(was.cik) };
    if (i === m.spy) spy = firms.length;
    if (!own.has(f.cik)) add(f, m.close.subarray(f.start, f.start + f.length), m.typical.subarray(f.start, f.start + f.length));
    else {
      const n = more.companies.find((c) => c.cik === f.cik)!;
      const t = more.blocks.typical.slice(n.start, n.start + n.length);
      t.set(m.typical.subarray(f.start, f.start + f.length), f.first - n.first);
      add({ ...f, first: n.first, length: n.length, splits: n.splits, breaks: n.breaks }, more.blocks.close.subarray(n.start, n.start + n.length), t);
    }
  }
  for (const n of more.companies) {
    if (listed.has(n.cik)) continue;
    add({ cik: n.cik, ticker: n.ticker, name: n.name, sector: n.sector ?? "Unknown", sic: known[n.ticker]?.[0] ?? null, first: n.first, length: n.length, splits: n.splits, breaks: n.breaks, left: leftOn(n.cik) ?? n.first + n.length - 1 }, more.blocks.close.subarray(n.start, n.start + n.length), more.blocks.typical.subarray(n.start, n.start + n.length));
  }
  const join = (parts: Float32Array[]) => {
    const out = new Float32Array(cells);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
  return { days: m.days, firms, close: join(close), typical: join(typical), spy };
}

// Run: node C:/Users/zelqd/Desktop/falcon/node_modules/.pnpm/tsx@4.22.4/node_modules/tsx/dist/cli.mjs --test apps/web/lib/short-interest/server.test.ts
// GET /api/short-interest's selection (lib/short-interest/server.ts) without a database or network: the stock
// universe, the price and volume floors, the four sorts with missing values last, paging, the ticker filter, and
// the percent dropped when SEC's count disagrees with Nasdaq's market cap.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ShortRecord } from "../../../../packages/engine/src/short-interest/math.ts";
import { selectRows, toRow, type ShortQuery } from "./server";

const rec = (ticker: string, over: Partial<ShortRecord> = {}): ShortRecord => ({
  ticker,
  settlementDate: "2026-11-13",
  name: `${ticker} Inc. Common Stock`,
  market: "NYSE",
  sharesShort: 1_000_000,
  prev: 900_000,
  adv: 500_000,
  advSource: "finra",
  dtc: 2,
  sharesOutstanding: 20_000_000,
  sharesAsOf: "2026-10-30",
  pct: 5,
  split: false,
  revised: false,
  ...over,
});

const records = [
  rec("AAA", { sharesShort: 5_000_000, prev: 4_000_000, dtc: 10, pct: 25 }),
  rec("BBB", { sharesShort: 8_000_000, prev: 8_000_000, dtc: 3, pct: null, sharesOutstanding: null }),
  rec("CCC", { sharesShort: 2_000_000, prev: 1_000_000, dtc: 20, pct: 12 }),
  rec("PEN", { dtc: 50 }), // a penny stock
  rec("THIN", { adv: 10_000, dtc: 100 }), // too thin
  rec("SPYX", { name: "Some S&P ETF Trust", dtc: 40 }), // a fund
  rec("NOPX", { dtc: 30 }), // no usable price: out under a price floor
];
const closes = new Map([["AAA", 12], ["BBB", 40], ["CCC", 5], ["PEN", 0.4], ["THIN", 9], ["SPYX", 500]]);
const nasdaq = new Map([
  ["AAA", { price: 12, marketCap: 240_000_000 }],
  ["BBB", { price: 40, marketCap: null }],
  ["CCC", { price: 5, marketCap: 100_000_000 }],
  ["PEN", { price: 0.4, marketCap: 1_000_000 }],
  ["THIN", { price: 9, marketCap: null }],
  ["NOPX", { price: 0, marketCap: null }],
]);
const base: ShortQuery = { sort: "dtc", order: "desc", universe: "all", minPrice: 1, minVolume: 200_000, limit: 50, offset: 0, q: "" };
const inputs = { records, closes, nasdaq, sp500: new Set(["AAA", "BBB"]) };
const tickers = (q: Partial<ShortQuery>) => selectRows(inputs, { ...base, ...q }).rows.map((r) => r.ticker);

test("defaults: stocks only, price and volume floors, days to cover high to low", () => {
  const res = selectRows(inputs, base);
  assert.equal(res.total, 3);
  assert.deepEqual(res.rows.map((r) => r.ticker), ["CCC", "AAA", "BBB"]);
});

test("floors lifted: the penny stock, the thin one and the unpriced one come back; a fund stays out", () => {
  assert.deepEqual(tickers({ minPrice: 0, minVolume: 0 }), ["THIN", "PEN", "NOPX", "CCC", "AAA", "BBB"]);
});

test("sorts: shares short, percent (missing last), change; ascending", () => {
  assert.deepEqual(tickers({ sort: "si" }), ["BBB", "AAA", "CCC"]);
  assert.deepEqual(tickers({ sort: "pct" }), ["AAA", "CCC", "BBB"]);
  assert.deepEqual(tickers({ sort: "change" }), ["CCC", "AAA", "BBB"]);
  assert.deepEqual(tickers({ sort: "pct", order: "asc" }), ["CCC", "AAA", "BBB"]);
});

test("universe, ticker filter and paging", () => {
  assert.deepEqual(tickers({ universe: "sp500" }), ["AAA", "BBB"]);
  assert.deepEqual(tickers({ q: "cc" }), ["CCC"]);
  const page = selectRows(inputs, { ...base, limit: 1, offset: 1 });
  assert.equal(page.total, 3);
  assert.deepEqual(page.rows.map((r) => r.ticker), ["AAA"]);
});

test("row: change against the prior, price from prices_daily first, percent kept when the counts agree", () => {
  const r = toRow(records[0]!, closes, nasdaq);
  assert.equal(r.change, 1_000_000);
  assert.equal(r.changePct, 25);
  assert.equal(r.price, 12);
  assert.equal(r.pct, 25); // 240M / $12 = 20M implied shares, SEC says 20M
});

test("row: percent dropped when SEC's count is far from the market cap's (a reverse split since)", () => {
  const r = toRow(rec("CCC", { sharesOutstanding: 100_000_000, pct: 2 }), closes, nasdaq); // 100M / $5 = 20M implied
  assert.equal(r.pct, null);
  assert.equal(r.sharesOutstanding, null);
});

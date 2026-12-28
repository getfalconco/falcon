// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { closes, direction, fullTime, longDate, money, percent, toRows, webAddress, type Point, type Portfolio } from "./portfolio";

const point = (date: string, time: string, value: number): Point => ({ date, time, at: `${date}T${time}:00.000Z`, value, cash: value, longs: 0, shorts: 0 });

/** A long, a short that lost and an option that did not move today. */
const filled: Portfolio = {
  accounts: [{ id: "one", name: "First account" }],
  value: 2250,
  dayChange: 50,
  cash: 1000,
  buyingPower: 4000,
  portfolioReturn: 0.125,
  bestAllTime: 0.2,
  maxDrawdown: 0.1,
  netExposure: 0.5556,
  sharpe: 1.234,
  positions: [
    { symbol: "AAA", quantity: 10, entry: 100, price: 120, previousClose: 110, sector: "One", broker: "First account" },
    { symbol: "BBB", quantity: -5, entry: 40, price: 50, previousClose: 40, sector: "Two", broker: "First account" },
    { symbol: "CCC Call", quantity: 2, multiplier: 100, entry: 1, price: 1.5, previousClose: 1.5, sector: "One", broker: "First account" },
  ],
  points: [point("2026-12-01", "16:00", 2200), point("2026-12-02", "09:30", 2178), point("2026-12-02", "16:00", 2250)],
  trades: [],
  holdings: [],
  benchmarks: [],
  benchmarkNote: "",
};

test("money and percent: sign before the dollar, thousands, two decimals unless it says otherwise", () => {
  assert.equal(money(77043), "$77,043.00");
  assert.equal(money(-2772), "-$2,772.00");
  assert.equal(money(296.07, { plus: true }), "+$296.07");
  assert.equal(money(-500, { decimals: 0 }), "-$500");
  assert.equal(percent(0.1041, { plus: true }), "+10.41%");
  assert.equal(percent(-0.1223), "-12.23%");
  assert.equal(percent(0.191, { plus: true, decimals: 1 }), "+19.1%");
});

test("zero, and whatever rounds to it, has no sign and no color", () => {
  for (const n of [0, -0, 0.00001, -0.00001]) {
    assert.equal(money(n, { plus: true }), "$0.00");
    assert.equal(percent(n, { plus: true }), "0.00%");
    assert.equal(direction(percent(n, { plus: true })), "flat");
  }
  assert.deepEqual(["+$0.01", "0.05%", "-0.01%", "-$5.00", "$0"].map(direction), ["gain", "gain", "loss", "loss", "flat"]);
});

test("no division by zero for a position without a price", () => {
  const [row] = toRows({ positions: [{ symbol: "X", quantity: 1, entry: 0, price: 0, previousClose: 0, sector: "", broker: "" }] });
  assert.deepEqual([row.marketValue, row.unrealizedPct], [0, 0]);
});

test("a filled portfolio: the table, with an option's multiplier and a short that gains when the price falls", () => {
  const shown = toRows(filled).map((r) => [money(r.marketValue), money(r.unrealized, { plus: true }), percent(r.unrealizedPct, { plus: true })]);
  assert.deepEqual(shown, [
    ["$1,200.00", "+$200.00", "+20.00%"],
    ["-$250.00", "-$50.00", "-25.00%"],
    ["$300.00", "+$100.00", "+50.00%"],
  ]);
  assert.deepEqual(closes(filled.points).map((p) => p.value), [2200, 2250]);
  const [short] = toRows({ positions: [{ symbol: "X", quantity: -4, entry: 100, price: 90, previousClose: 95, sector: "", broker: "" }] });
  assert.equal(short.unrealized, 40);
});

test("times of day are New York's, in summer and in winter", () => {
  assert.equal(fullTime("2026-07-14T13:30:00Z"), "Jul 14, 2026, 09:30");
  assert.equal(fullTime("2026-12-08T04:20:00Z"), "Dec 7, 2026, 23:20");
  assert.equal(longDate("2026-06-22"), "June 22");
});

test("only web pages become links", () => {
  assert.equal(webAddress("https://example.com/sample/a")?.host, "example.com");
  for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://example.com", "example.com", ""]) assert.equal(webAddress(url), null, url);
});

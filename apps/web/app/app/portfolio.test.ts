// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeOf, portfolioSeries } from "./chart-series";
import { EMPTY_PORTFOLIO, closes, dayReturn, decimal, direction, fullTime, grossShare, money, percent, shortTime, sortRows, toRows, webAddress, type Point, type Portfolio } from "./portfolio";

const point = (date: string, time: string, value: number): Point => ({ date, time, at: `${date}T${time}:00.000Z`, value, cash: value, longs: 0, shorts: 0 });

/** A long, a short that lost and an option that did not move today. */
const filled: Portfolio = {
  accounts: [{ id: "one", name: "First account" }],
  labels: ["Virtual money"],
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
const rows = toRows(filled);

test("money, percent and decimal: sign before the dollar, thousands, two decimals", () => {
  assert.equal(money(77043), "$77,043.00");
  assert.equal(money(-2772), "-$2,772.00");
  assert.equal(money(296.07, { plus: true }), "+$296.07");
  assert.equal(money(-500, { decimals: 0 }), "-$500");
  assert.equal(percent(0.1041, { plus: true }), "+10.41%");
  assert.equal(percent(-0.1223), "-12.23%");
  assert.equal(decimal(-1.04), "-1.04");
});

test("zero, and whatever rounds to it, has no sign and no color", () => {
  for (const n of [0, -0, 0.00001, -0.00001]) {
    assert.equal(money(n, { plus: true }), "$0.00");
    assert.equal(percent(n, { plus: true }), "0.00%");
    assert.equal(decimal(n), "0.00");
    assert.equal(direction(percent(n, { plus: true })), "flat");
  }
  assert.deepEqual(["+$0.01", "0.05%", "-0.01%", "-$5.00", "$0"].map(direction), ["gain", "gain", "loss", "loss", "flat"]);
});

test("the empty portfolio: zeros everywhere, never NaN", () => {
  const p = EMPTY_PORTFOLIO;
  assert.deepEqual([p.accounts, p.labels, p.positions, p.points, p.trades, p.holdings, toRows(p)], [[], [], [], [], [], [], []]);
  for (const n of [dayReturn(p), grossShare(p)]) assert.ok(Object.is(n, 0), String(n));
  for (const n of Object.values(p)) if (typeof n === "number") assert.ok(Object.is(n, 0));
});

test("no division by zero for a position without a price, or a portfolio that lost everything", () => {
  const [row] = toRows({ value: 0, positions: [{ symbol: "X", quantity: 1, entry: 0, price: 0, previousClose: 0, sector: "", broker: "" }] });
  assert.deepEqual([row.todayPct, row.unrealizedPct, row.weight], [0, 0, 0]);
  assert.equal(changeOf(portfolioSeries([point("2026-12-01", "16:00", 0), point("2026-12-02", "16:00", 50)]), "percent", 0, 1), 0);
});

test("a filled portfolio: the figures in the strip", () => {
  assert.equal(money(filled.value), "$2,250.00");
  assert.equal(`${money(filled.dayChange, { plus: true })} (${percent(dayReturn(filled), { plus: true })})`, "+$50.00 (+2.27%)");
  assert.equal(percent(grossShare(filled)), "77.78%");
  assert.equal(decimal(filled.sharpe!), "1.23");
  const byToday = sortRows(rows, "todayPct", true);
  assert.deepEqual([byToday.at(0)!.symbol, byToday.at(-1)!.symbol], ["AAA", "BBB"]);
  assert.deepEqual(closes(filled.points).map((p) => p.value), [2200, 2250]);
});

test("a filled portfolio: the table, with an option's multiplier and a short that gains when the price falls", () => {
  const shown = rows.map((r) => [money(r.marketValue), money(r.today, { plus: true }), percent(r.todayPct, { plus: true }), money(r.unrealized, { plus: true }), percent(r.unrealizedPct, { plus: true }), percent(r.weight)]);
  assert.deepEqual(shown, [
    ["$1,200.00", "+$100.00", "+9.09%", "+$200.00", "+20.00%", "53.33%"],
    ["-$250.00", "-$50.00", "-25.00%", "-$50.00", "-25.00%", "11.11%"],
    ["$300.00", "$0.00", "0.00%", "+$100.00", "+50.00%", "13.33%"],
  ]);
  const [short] = toRows({ value: 1000, positions: [{ symbol: "X", quantity: -4, entry: 100, price: 90, previousClose: 95, sector: "", broker: "" }] });
  assert.deepEqual([short.today, short.unrealized], [20, 40]);
});

test("sorting: numbers by value, text by letter, both ways, without changing the input", () => {
  const symbols = (r: typeof rows) => r.map((x) => x.symbol.slice(0, 3));
  assert.deepEqual(symbols(sortRows(rows, "todayPct", true)), ["AAA", "CCC", "BBB"]);
  assert.deepEqual(symbols(sortRows(rows, "todayPct", false)), ["BBB", "CCC", "AAA"]);
  assert.deepEqual(symbols(sortRows(rows, "sector", true)), ["BBB", "AAA", "CCC"]);
  assert.deepEqual(symbols(sortRows(rows, "broker", true)), ["AAA", "BBB", "CCC"]);
  assert.deepEqual(symbols(rows), ["AAA", "BBB", "CCC"]);
  assert.deepEqual(sortRows([], "weight", true), []);
});

test("the chart's line: each change against the value where it begins, not the gap between two returns", () => {
  const series = portfolioSeries([point("2026-12-01", "16:00", 1000), point("2026-12-02", "16:00", 1250), point("2026-12-03", "16:00", 1000)]);
  assert.equal(percent(changeOf(series, "percent", 0, 1)), "25.00%");
  assert.equal(percent(changeOf(series, "percent", 1, 2)), "-20.00%");
  assert.equal(changeOf(series, "usd", 1, 2), -250);
});

test("times of day are New York's, in summer and in winter", () => {
  assert.equal(fullTime("2026-07-14T13:30:00Z"), "Jul 14, 2026, 09:30");
  assert.equal(fullTime("2026-12-08T04:20:00Z"), "Dec 7, 2026, 23:20");
  assert.equal(shortTime("2026-11-17T18:30:00Z"), "Nov 17, 13:30");
});

test("only web pages become links", () => {
  assert.equal(webAddress("https://example.com/sample/a")?.host, "example.com");
  for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://example.com", "example.com", ""]) assert.equal(webAddress(url), null, url);
});

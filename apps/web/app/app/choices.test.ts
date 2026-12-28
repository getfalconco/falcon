// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { PERIODS, pointsOf } from "./chart-range";
import { changeOf, portfolioSeries, selectionSeries, type SeriesPoint } from "./chart-series";
import { NO_CHOICES, assetOf, bringsMoney, changesOf, filterOptions, filtered, groupNear, heldWithin, keepExisting, markedTrades, matches, placeLabels, type Choices } from "./choices";
import { priceAt, simulate, type Input } from "./engine";
import { tradingDays } from "./market";
import { SAMPLE, SAMPLE_BENCHMARKS, SAMPLE_BENCHMARK_NOTE } from "./invented.fixture";
import { EMPTY_PORTFOLIO, type Holding, type Portfolio, type Trade } from "./portfolio";

const simulated = simulate(SAMPLE);
const portfolio: Portfolio = {
  ...simulated,
  benchmarks: SAMPLE_BENCHMARKS.map(({ prices, ...rest }) => ({ ...rest, values: simulated.points.map((p) => priceAt(prices, p)) })),
  benchmarkNote: SAMPLE_BENCHMARK_NOTE,
};
const choose = (some: Partial<Choices>): Choices => ({ ...NO_CHOICES, ...some });
const ids = (list: Holding[]) => list.map((h) => h.signal.ticker);

/** Every sector's line of a period, added up, against the portfolio's own. */
function checkSum(p: Portfolio, groups: Holding[][]) {
  for (const name of PERIODS) {
    const view = pointsOf(name, p.points);
    if (!view) continue;
    const whole = portfolioSeries(view.points);
    const parts = groups.map((group) => selectionSeries(view.points, p.points, group));
    const add = (of: (series: SeriesPoint[]) => number) => parts.reduce((sum, s) => sum + of(s), 0);
    for (const unit of ["percent", "usd"] as const) {
      const near = unit === "usd" ? 1e-6 : 1e-10;
      for (let i = 0; i < whole.length; i++) assert.ok(Math.abs(add((s) => changeOf(s, unit, 0, i)) - changeOf(whole, unit, 0, i)) < near, `${name} ${unit} at ${view.points[i].at}`);
      // The same over a picked range inside the period.
      const [from, to] = [Math.floor(whole.length / 3), Math.floor((whole.length * 2) / 3)];
      assert.ok(Math.abs(add((s) => changeOf(s, unit, from, to)) - changeOf(whole, unit, from, to)) < near);
    }
  }
}

test("all sectors together are the portfolio at every point of every period; so are longs and shorts", () => {
  checkSum(portfolio, filterOptions(portfolio).sectors.map(({ name }) => portfolio.holdings.filter((h) => matches(choose({ sectors: [name] }), assetOf(h)))));
  checkSum(portfolio, (["long", "short"] as const).map((d) => portfolio.holdings.filter((h) => matches(choose({ directions: [d] }), assetOf(h)))));
});

test("the same for 100 random portfolios", () => {
  let state = 77;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648), state / 2147483648);
  const days = tradingDays("2026-10-01", "2026-12-24");
  for (let run = 0; run < 100; run++) {
    const names = Array.from({ length: 12 }, (_, i) => `T${i}`);
    const stocks: Input["stocks"] = Object.fromEntries(
      names.map((name) => {
        let price = 5 + random() * 200;
        const move = () => (price *= Math.exp((random() - 0.5) * 0.16));
        return [name, { market: "US", size: random() < 0.5 ? "mid" : "small", sector: `S${Math.floor(random() * 4)}`, prices: Object.fromEntries(days.filter(() => random() > 0.03).map((d) => [d, { open: move(), close: move() }])) }];
      }),
    );
    const signals = Array.from({ length: 40 }, (_, i) => ({
      id: `${i}`,
      ticker: names[Math.floor(random() * 12)],
      company: "",
      direction: random() < 0.4 ? ("short" as const) : ("long" as const),
      horizonDays: 1 + Math.floor(random() * 25),
      lockedAt: `${days[Math.floor(random() * (days.length - 1))]}T22:00:00Z`,
      reason: "",
      sourceUrl: "",
    }));
    const p = simulate({ signals, stocks, days });
    checkSum(p, ["S0", "S1", "S2", "S3"].map((s) => p.holdings.filter((h) => h.sector === s)));
  }
});

test("filters: any within a list, all lists together, and nothing chosen lets everything through", () => {
  const long = { type: "Stocks", sector: "Energy", direction: "long" } as const;
  const short = { type: "ETFs", sector: "Energy", direction: "short" } as const;
  const both = (c: Partial<Choices>) => [matches(choose(c), long), matches(choose(c), short)];
  assert.deepEqual(both({}), [true, true]);
  assert.deepEqual(both({ types: ["Stocks"], sectors: ["Energy"] }), [true, false]);
  assert.deepEqual(both({ types: ["Stocks", "ETFs"], sectors: ["Energy", "Retail"] }), [true, true]);
  assert.deepEqual(both({ types: ["Stocks"], directions: ["short"] }), [false, false]);
  assert.deepEqual(both({ sectors: ["Retail"] }), [false, false]);
  assert.deepEqual([filtered(NO_CHOICES), filtered(choose({ trades: ["Buys"], compare: ["S&P 500"] })), filtered(choose({ sectors: ["Retail"] }))], [false, false, true]);
});

test("a selection counts positions closed during the period, not those closed before it", () => {
  const within = (name: (typeof PERIODS)[number]) => {
    const { points } = pointsOf(name, portfolio.points)!;
    return portfolio.holdings.filter((h) => heldWithin(h, points[0], points[points.length - 1]));
  };
  assert.equal(within("MAX").length, portfolio.holdings.length);
  const month = within("1M");
  const closed = month.filter((h) => h.closed);
  // CORVE was sold on December 14; PELWO was covered on November 20, before the month that begins on the 24th.
  assert.deepEqual(ids(closed), ["CORVE"]);
  assert.ok(!ids(month).includes("PELWO"));
  assert.ok(within("7D").every((h) => !h.closed));
  // Closed at the open of the very day at whose close the period begins: it can earn nothing in it.
  const h = { ...closed[0], closed: "2026-11-24" };
  const [first, last] = [{ ...portfolio.points[0], date: "2026-11-24", time: "16:00" }, portfolio.points.at(-1)!];
  assert.equal(heldWithin(h, first, last), false);
  const line = selectionSeries(pointsOf("1M", portfolio.points)!.points, portfolio.points, closed);
  assert.ok(changeOf(line, "usd", 0, line.length - 1) !== 0);
});

test("options come from the portfolio: types that exist, sectors by weight, and those of closed positions", () => {
  const { types, directions, sectors } = filterOptions(portfolio);
  assert.deepEqual(types, [{ name: "Stocks", open: 8 }]);
  assert.deepEqual(directions, [{ name: "long", open: 6 }, { name: "short", open: 2 }]);
  assert.deepEqual(sectors.map((s) => s.weight), sectors.map((s) => s.weight).sort((a, b) => b - a));
  assert.equal(sectors.at(-1)!.weight, 0);
  assert.deepEqual(filterOptions(EMPTY_PORTFOLIO), { types: [], directions: [], sectors: [] });
});

test("after a refresh, choices that are gone are dropped and the others stay", () => {
  const before = choose({ types: ["Stocks", "ETFs"], directions: ["long"], sectors: ["Software", "Gone"], trades: ["Buys"], compare: ["S&P 500", "Other"] });
  assert.deepEqual(keepExisting(before, portfolio), choose({ types: ["Stocks"], directions: ["long"], sectors: ["Software"], trades: ["Buys"], compare: ["S&P 500"] }));
  assert.deepEqual(keepExisting(before, EMPTY_PORTFOLIO), choose({ trades: ["Buys"] }));
});

test("compared lines start at zero at the left edge of every period, or are not offered", () => {
  let checked = 0;
  for (const name of PERIODS) {
    const view = pointsOf(name, portfolio.points);
    if (!view) continue;
    for (const b of portfolio.benchmarks) {
      const values: (number | null)[] = view.points.map((p) => b.values[portfolio.points.indexOf(p)]);
      const changes: (number | null)[] = changesOf(values)!;
      assert.equal(changes[0], 0);
      assert.ok(changes.every((c) => c !== null));
      assert.ok(Math.abs(changes.at(-1)! - (values.at(-1)! / values[0]! - 1)) < 1e-12);
      checked++;
    }
  }
  assert.equal(checked, 18);
  assert.deepEqual(changesOf([100, null, 110])!.map((n) => n && Math.round(n * 100) / 100), [0, null, 0.1]);
  assert.equal(changesOf([null, 100, 110]), null);
  assert.equal(changesOf([100, null, null]), null);
  assert.equal(changesOf([]), null);
  assert.match(portfolio.benchmarkNote, /sample/i);
});

test("marked trades: at the first point of their day, only the chosen kinds, and never a skipped signal", () => {
  const { points } = pointsOf("MAX", portfolio.points)!;
  const marks = markedTrades(portfolio.trades, ["Buys", "Sells", "Shorts", "Covers", "Trims"], points);
  assert.equal(marks.length, portfolio.trades.filter((t) => t.action !== "Skipped").length);
  for (const { trade, index } of marks) assert.deepEqual([points[index].date, points[index].time], [trade.date, "09:30"]);
  assert.deepEqual(markedTrades(portfolio.trades, ["Trims"], points).map((m) => m.trade.action), ["Trim"]);
  assert.deepEqual(markedTrades(portfolio.trades, [], points), []);
  // A period that begins at the close of a day leaves out that day's trades, which came before.
  const week = [{ date: "2026-12-14", time: "16:00" }, { date: "2026-12-15", time: "09:30" }];
  assert.deepEqual(markedTrades(portfolio.trades, ["Sells"], week), []);
  // With closes only, a trade is at the close of its day.
  assert.equal(markedTrades(portfolio.trades, ["Sells"], [{ date: "2026-12-11", time: "16:00" }, { date: "2026-12-14", time: "16:00" }])[0].index, 1);
});

test("money in or out: opening a short brings money in, trimming one costs it", () => {
  const trade = (action: Trade["action"], direction: "long" | "short") => bringsMoney({ action, signal: { direction } } as Trade);
  assert.deepEqual([trade("Buy", "long"), trade("Sell", "long"), trade("Trim", "long")], [false, true, true]);
  assert.deepEqual([trade("Short", "short"), trade("Cover", "short"), trade("Trim", "short")], [true, false, false]);
});

test("close trades become one marker, and the markers never touch", () => {
  const near = (places: number[]) => groupNear(places, (x) => x, 20);
  assert.deepEqual(near([10, 15, 29, 30, 49, 51, 100]), [[10, 15, 29], [30, 49], [51], [100]]);
  assert.deepEqual(near([5, 5, 5]), [[5, 5, 5]]);
  assert.deepEqual(near([]), []);
  const starts = near(Array.from({ length: 60 }, (_, i) => i * 7)).map((g) => g[0]);
  assert.ok(starts.every((x, i) => i === 0 || x - starts[i - 1] >= 20));
});

test("labels at the right stay apart, off the tags and inside, as near as they can", () => {
  const tag = { y: 100, height: 17 };
  assert.deepEqual(placeLabels([{ y: 40, height: 28 }], [tag], 0, 300), [40]);
  for (const [a, b] of [[100, 100], [95, 110], [2, 2], [299, 298], [80, 120]]) {
    const at = placeLabels([{ y: a, height: 28 }, { y: b, height: 28 }], [tag, { y: 120, height: 17 }], 0, 300);
    const spans = [...at.map((y) => ({ y, height: 28 })), tag, { y: 120, height: 17 }];
    spans.forEach((s, i) => spans.slice(i + 1).forEach((o) => assert.ok(Math.abs(s.y - o.y) >= (s.height + o.height) / 2 || (s === tag && o.y === 120), `${a} ${b}: ${at}`)));
    assert.ok(at.every((y) => y >= 14 && y <= 286));
  }
});

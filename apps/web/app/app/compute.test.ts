// Run: pnpm --filter web test
// All prices here are made up, so that the results can be worked out by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DailyPrices } from "@/lib/prices/read";
import { pointsOf } from "./chart-range";
import { computePortfolio, tickersOf } from "./compute";
import type { DemoPortfolio } from "./demo-portfolio";
import { tradingDays } from "./market";
import { closes, type Signal } from "./portfolio";
import { keepPrices } from "./prices";
import { COMPANIES, SIMILAR, firstDemoPortfolio } from "./sample-trades";

const DAYS = tradingDays("2026-12-14", "2026-12-24");
const NOW = new Date("2026-12-27T12:00:00Z");
const signal = (ticker: string, extra: Partial<Signal> = {}): Signal => ({ id: ticker, ticker, company: ticker, direction: "long", horizonDays: 3, lockedAt: "2026-12-14T22:00:00Z", reason: "Test.", ...extra });
const demo = (...signals: Signal[]): DemoPortfolio => ({ startingCash: 100_000, startDate: "2026-12-14", signals });
/** `of` gives the open and the close of a ticker on a day, or nothing. */
const daily = (tickers: string[], of: (ticker: string, day: number) => [number, number] | null, days = DAYS): DailyPrices => ({
  lastDay: days.at(-1)!,
  prices: Object.fromEntries(tickers.map((t) => [t, days.flatMap((date, i) => { const p = of(t, i); return p ? [{ date, open: p[0], close: p[1], volume: 1 }] : []; })])),
});

test("the sample: 15 real companies of every sector, ten long and five short, and nothing made up about them", async () => {
  const { signals, startDate } = await firstDemoPortfolio();
  assert.deepEqual(new Set(signals.map((s) => s.ticker)), new Set(Object.keys(COMPANIES)));
  assert.deepEqual([signals.length, signals.filter((s) => s.direction === "short").length], [15, 5]);
  assert.deepEqual(new Set(Object.values(COMPANIES).map((c) => c.sector)), new Set(Object.keys(SIMILAR)));
  assert.ok(signals.every((s) => s.sourceUrl === undefined && /^Sample trade\. .*not based on news/.test(s.reason)));
  assert.ok(Object.values(SIMILAR).every((list) => list.length === 3 && list.every((t) => !COMPANIES[t])));
  // The seed decides, so this stays the same. Every eighth trading day from the second one on.
  assert.deepEqual(signals.slice(0, 4).map((s) => [s.ticker, s.direction, s.horizonDays, s.lockedAt.slice(0, 16)]), [["XOM", "short", 40, "2026-06-23T20:30"], ["GOOGL", "long", 80, "2026-07-06T20:30"], ["WELL", "short", 60, "2026-07-16T20:30"], ["MU", "long", 60, "2026-07-28T20:30"]]);
  assert.equal(startDate, "2026-06-22");
});

test("trades are at the opens, points at every open and close, the start and the end at closes", () => {
  const demoAbc = demo(signal("ABC"));
  const p = computePortfolio(demoAbc, daily(tickersOf(demoAbc), (t, i) => (t === "ABC" ? [100 + i, 100.5 + i] : [50, 50])), NOW);
  // Decided after the close of day 0: in at the open of day 1, out at the open three trading days later.
  assert.deepEqual(p.trades.map((t) => [t.date, t.action, t.price, t.shares]), [[DAYS[1], "Buy", 101, 49], [DAYS[4], "Sell", 104, 49]]);
  const cost = (49 * 101 + 49 * 104) * 0.0025;
  assert.ok(Math.abs(p.value - (100_000 + 49 * 3 - cost)) < 1e-9);
  assert.equal(p.points.length, 2 * DAYS.length);
  assert.deepEqual([...new Set(p.points.map((x) => x.time))], ["09:30", "16:00", "13:00"]);
  assert.equal(p.points[3].value, 100_000 + 49 * 0.5 - 49 * 101 * 0.0025);
  assert.deepEqual(pointsOf("1D", p.points)!.points.map((x) => x.time), ["16:00", "09:30", "13:00"]);
});

test("the labels say what is real and how old it is", () => {
  const prices = daily(["SPY"], () => [50, 50]);
  const label = (now: string) => computePortfolio(demo(), prices, new Date(now)).labels;
  assert.deepEqual(label("2026-12-27T12:00:00Z"), ["Virtual money", "Sample trades", "Real prices, Dec 24"]);
  // Monday's prices come on Tuesday morning: a day late is not worth a word yet.
  assert.match(label("2026-12-29T20:00:00Z")[2], /Dec 24$/);
  assert.match(label("2026-12-30T20:00:00Z")[2], /, 2 trading days old$/);
  assert.match(label("2027-01-05T20:00:00Z")[2], /, 5 trading days old$/);
  assert.match(label("2031-01-05T20:00:00Z")[2], /trading days old$/);
});

test("a stock without prices is skipped, one that stops is stale, and a day without any is not drawn", () => {
  const d = demo(signal("NONE"), signal("STOPS", { horizonDays: 100 }), signal("GAP", { horizonDays: 100 }));
  const stops = daily(tickersOf(d), (t, i) => (t === "NONE" || i === 3 || (t === "STOPS" && i > 5) || (t === "GAP" && i === 5) ? null : [20, 20 + i]));
  const p = computePortfolio(d, stops, NOW);
  assert.deepEqual(p.trades.filter((t) => t.action === "Skipped").map((t) => [t.signal.ticker, t.note, t.price]), [["NONE", "No prices for this stock", null]]);
  assert.deepEqual(p.positions.map((x) => [x.symbol, x.price, x.staleSince]), [["STOPS", 25, DAYS[5]], ["GAP", 20 + DAYS.length - 1, undefined]]);
  assert.deepEqual(closes(p.points).map((x) => x.date), DAYS.filter((_, i) => i !== 3));
  assert.throws(() => computePortfolio(d, { lastDay: null, prices: { SPY: [] } }, NOW), /no prices/);
  assert.throws(() => computePortfolio({ ...d, startDate: "2030-01-01" }, stops, NOW), /no prices/);
});

test("a split the table does not know of makes a position stale, not nearly worthless", () => {
  const d = demo(signal("ABC", { horizonDays: 100 }));
  const at = (before: number, after: number) => computePortfolio(d, daily(tickersOf(d), (_, i) => (i < 4 ? [before, before] : [after, after])), NOW);
  assert.deepEqual(at(80, 8).positions.map((x) => [x.price, x.staleSince]), [[80, DAYS[3]]]);
  assert.deepEqual(at(8, 80).positions.map((x) => [x.price, x.staleSince]), [[8, DAYS[3]]]);
  assert.deepEqual(at(80, 30).positions.map((x) => [x.price, x.staleSince]), [[30, undefined]]);
});

test("compared lines: SPY as it is, similar companies in equal parts, for one stock those of its sector", () => {
  const d = demo(signal("XOM"));
  const [a, b, c] = SIMILAR.Energy;
  // One doubles, one halves at the second close and has no price after it, one starts too late.
  const p = computePortfolio(d, daily(tickersOf(d), (t, i) => (t === "SPY" ? [600 + i, 600 + i] : t === a ? [i ? 20 : 10, 20] : t === b ? (i > 1 ? null : [10, i ? 5 : 10]) : t === c ? (i > 2 ? [99, 99] : null) : [10, 10])), NOW);
  const [spy, similar] = p.benchmarks;
  assert.deepEqual(p.benchmarks.map((x) => x.name), ["S&P 500 (SPY)", "Similar companies"]);
  assert.ok([spy, similar].every((x) => x.values.length === p.points.length && x.values[0] === 100));
  assert.ok(Math.abs(spy.values.at(-1)! - (100 * (600 + DAYS.length - 1)) / 600) < 1e-9);
  assert.deepEqual(Object.keys(similar.bySector!), ["Energy"]);
  assert.deepEqual(similar.bySector!.Energy.slice(0, 5), [100, 150, 150, 125, 125]);
  assert.ok(!JSON.stringify(p).includes("Nasdaq"));
  const none = computePortfolio(d, daily(["XOM"], () => [10, 10]), NOW);
  assert.ok(none.benchmarks.every((x) => x.values.every((v) => v === null)));
});

test("prices are asked for once an hour, a failure is not kept, and a slow answer is an error at first", async () => {
  let [time, asked] = [0, 0];
  let answer: () => Promise<DailyPrices> = async () => ({ lastDay: `${asked}`, prices: {} });
  const read = keepPrices((tickers) => { asked++; assert.deepEqual(tickers, ["A", "B"]); return answer(); }, { now: () => time, limit: 20 });
  const [x, y] = await Promise.all([read(["B", "A"], "2026-06-22"), read(["A", "B", "A"], "2026-06-22")]);
  assert.equal(x, y);
  time = 3_599_999;
  await read(["A", "B"], "2026-06-22");
  assert.equal(asked, 1);
  time++;
  answer = async () => { throw new Error("down"); };
  await assert.rejects(read(["A", "B"], "2026-06-22"), /down/);
  await assert.rejects(read(["A", "B"], "2026-06-22"), /down/);
  assert.equal(asked, 3);
  answer = () => new Promise((resolve) => setTimeout(() => resolve({ lastDay: "late", prices: {} }), 50));
  await assert.rejects(read(["A", "B"], "2026-06-22"), /too long/);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal((await read(["A", "B"], "2026-06-22")).lastDay, "late");
  assert.equal(asked, 4);
});

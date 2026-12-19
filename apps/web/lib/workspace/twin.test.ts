// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/workspace/twin.test.ts
// The Today page's Falcon vs Yours card: Falcon's copy of the portfolio, the ranges with history, the table, both curves and returns.
import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshotPoints, type HoldingsSnapshot } from "./equity";
import { DEFAULT_TWIN_RANGE, TWIN_RANGES, falconFigures, falconTwin, spreadLabels, twinCurves, twinRangesOn, twinReturns, twinRows, twinSnapshots, twinTradeViews, type FalconAnswer, type TwinHolding, type TwinSide } from "./twin";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 19, 15);

const h = (key: string, weight: number | null, kind = "stock"): TwinHolding => ({ key, kind, symbol: key, ticker: kind === "cash" ? null : key, label: key, weight });

const side = (over: Partial<TwinSide> = {}): TwinSide => ({
  value: 1000,
  day: { amount: 5, pct: 0.5 },
  costReturn: 4,
  allTime: { amount: 38.46, pct: 4, source: "live", asOf: null },
  holdings: [h("AAPL", 40), h("MP", 35), h("cash:USD", 25, "cash")],
  ...over,
});

test("Falcon starts as an exact copy of the member's portfolio", () => {
  const yours = side();
  const twin = falconTwin(yours);
  assert.equal(twin.source, "copy");
  assert.deepEqual(twin.falcon, yours, "same holdings, weights, value, cost and moves");
  assert.notEqual(twin.falcon.holdings, yours.holdings, "its own list, so a later change to one leaves the other");
  assert.notEqual(twin.falcon.holdings[0], yours.holdings[0]);
});

test("ranges: 1D and All always; the others only with history for their whole span", () => {
  assert.equal(DEFAULT_TWIN_RANGE, "All");
  assert.deepEqual(TWIN_RANGES, ["1D", "7D", "1M", "3M", "1Y", "All"]);
  assert.deepEqual(twinRangesOn(NOW - 2 * DAY, NOW), { "1D": true, "7D": false, "1M": false, "3M": false, "1Y": false, All: true }, "connected 2 days ago");
  assert.deepEqual(twinRangesOn(NOW - 40 * DAY, NOW), { "1D": true, "7D": true, "1M": true, "3M": false, "1Y": false, All: true }, "connected 40 days ago");
  assert.deepEqual(Object.values(twinRangesOn(null, NOW)), Array(6).fill(true), "first day not known yet: nothing disabled");
  assert.ok(twinRangesOn(NOW - 7 * DAY, NOW)["7D"], "exactly a week of history covers 7D");
});

test("table: the copy's weights match the member's, largest first, cash last", () => {
  const twin = falconTwin(side());
  const rows = twinRows(twin.falcon.holdings, twin.yours.holdings);
  assert.deepEqual(
    rows.map((r) => [r.holding.key, r.falcon, r.yours]),
    [
      ["AAPL", 40, 40],
      ["MP", 35, 35],
      ["cash:USD", 25, 25],
    ],
  );
});

test("table: a holding only one portfolio has gets null in the other", () => {
  const rows = twinRows([h("NVDA", 60), h("AAPL", 40)], [h("AAPL", 70), h("TSLA", 30)]);
  assert.deepEqual(
    rows.map((r) => [r.holding.key, r.falcon, r.yours]),
    [
      ["NVDA", 60, null],
      ["AAPL", 40, 70],
      ["TSLA", null, 30],
    ],
  );
  assert.deepEqual(twinRows([h("X", null)], []).map((r) => r.falcon), [0], "an unknown weight reads as held, not missing");
});

test("curves: both closed with their live totals; the copy's line is the member's", () => {
  const firstAt = NOW - 2 * DAY;
  const points = [
    { t: firstAt, v: 980, spy: 600 },
    { t: firstAt + DAY, v: 1010, spy: 605 },
  ];
  const c = twinCurves(points, falconTwin(side({ value: 1000 })), NOW, firstAt);
  assert.deepEqual(
    c.points.map((p) => [p.t, p.yours, p.falcon]),
    [
      [firstAt, 980, 980],
      [firstAt + DAY, 1010, 1010],
      [NOW, 1000, 1000],
    ],
  );
  assert.ok(Math.abs(c.yours.pct! - (20 / 980) * 100) < 1e-9);
  assert.equal(c.falcon.pct, c.yours.pct);
  assert.ok(c.points.every((p) => !("spy" in p)), "no benchmark on this card");
  assert.deepEqual(twinCurves([{ t: firstAt - DAY, v: 1, spy: null }], falconTwin(side()), NOW, firstAt).points, [], "nothing before the first day");
});

test("curves: time-weighted, so an import that doubles the value is no gain; Falcon's line from its own series, the same while it is the copy", () => {
  const firstAt = NOW - 2 * DAY;
  // 1,000, then an import doubles it at the same prices, then the market adds 1%.
  const points = [
    { t: firstAt, v: 1000, spy: null, r: 1 },
    { t: firstAt + DAY - 1, v: 1000, spy: null, r: 1 },
    { t: firstAt + DAY, v: 2000, spy: null, r: 1 },
    { t: firstAt + DAY + 1000, v: 2020, spy: null, r: 1.01 },
  ];
  const twin = falconTwin(side({ value: 2020, costReturn: null }));
  const c = twinCurves(points, twin, NOW, firstAt);
  assert.ok(Math.abs(c.yours.pct! - 1) < 1e-9, `+1%, got ${c.yours.pct}`);
  assert.equal(c.yours.end, 2020, "ends at the live total");
  assert.ok(Math.abs(c.points[0]!.yours - 2000) < 1e-9, "drawn as the index scaled to the live total");
  assert.deepEqual(c.points.map((p) => p.falcon), c.points.map((p) => p.yours));
  assert.equal(twinReturns(twin, c).yours, c.yours.pct);
  assert.notEqual(c.falcon.points, c.yours.points, "Falcon's curve is its own, not the member's copied");
});

test("returns: since what was paid when both have a cost basis; vs. You is 0 for the copy", () => {
  const twin = falconTwin(side({ costReturn: 6.52 }));
  assert.deepEqual(twinReturns(twin, null), { basis: "cost", falcon: 6.52, yours: 6.52, vs: 0 });
});

test("returns: over the range without a cost basis, labelled as such; unknown without a curve", () => {
  const twin = falconTwin(side({ costReturn: null, allTime: { amount: -125.67, pct: null, source: "shown", asOf: "2026-12-18" } }));
  const firstAt = NOW - DAY;
  const curves = twinCurves([{ t: firstAt, v: 800, spy: null }], twin, NOW, firstAt);
  const r = twinReturns(twin, curves);
  assert.equal(r.basis, "range");
  assert.equal(r.falcon, 25);
  assert.equal(r.yours, 25);
  assert.equal(r.vs, 0);
  assert.deepEqual(twinReturns(twin, null), { basis: "range", falcon: null, yours: null, vs: null });
  const one = twinCurves([], twin, NOW, firstAt);
  assert.deepEqual(twinReturns(twin, one), { basis: "range", falcon: null, yours: null, vs: null }, "no history: no return invented");
});

test("returns: a managed portfolio that diverges compares on the same basis", () => {
  const yours = side({ costReturn: 2.8 });
  const twin = { ...falconTwin(yours), falcon: { ...yours, costReturn: 14.6 } };
  const r = twinReturns(twin, null);
  assert.equal(r.basis, "cost");
  assert.ok(Math.abs(r.vs! - 11.8) < 1e-9);
  assert.equal(twinReturns({ ...twin, yours: { ...yours, costReturn: null } }, null).basis, "range", "one side without a cost basis: both over the range");
});

test("end labels: kept apart, the first above when they meet, inside the plot", () => {
  assert.deepEqual(spreadLabels(50, 50, 18, 0, 100), [41, 59]);
  assert.deepEqual(spreadLabels(20, 80, 18, 0, 100), [20, 80], "already apart: untouched");
  assert.deepEqual(spreadLabels(60, 55, 18, 0, 100), [66.5, 48.5], "the lower one stays below");
  assert.deepEqual(spreadLabels(2, 2, 18, 0, 100), [0, 18], "pushed down from the top edge");
  assert.deepEqual(spreadLabels(99, 99, 18, 0, 100), [82, 100], "pushed up from the bottom edge");
});

/* ------------------------------------------------------------------ the Twin once it has traded */

const answer = (over: Partial<FalconAnswer> = {}): FalconAnswer => ({
  currency: "USD",
  seededAt: NOW - 2 * DAY,
  value: 1010,
  day: { amount: 4, pct: 0.4 },
  costReturn: 5,
  holdings: [
    { ticker: "AAPL", weight: 40 },
    { ticker: "MP", weight: 28 },
  ],
  cash: 32,
  trades: [{ at: NOW - DAY, ticker: "MP", side: "sell", verb: "trimmed" }],
  points: [],
  ...over,
});

test("Falcon stays the exact copy without a paper trade, in another currency, or without an answer", () => {
  const yours = side();
  for (const a of [null, answer({ trades: [] }), answer({ currency: "EUR" })]) {
    const twin = falconTwin(yours, a, "USD");
    assert.equal(twin.source, "copy");
    assert.deepEqual(twin.falcon, yours);
  }
});

test("after a paper trade: the copy's own value, weights and returns; the member's rows reused, cash its own", () => {
  const yours = side();
  const twin = falconTwin(yours, answer({ holdings: [{ ticker: "AAPL", weight: 40 }, { ticker: "MP", weight: 28 }, { ticker: "XAR", weight: 0 }] }), "USD");
  assert.equal(twin.source, "twin");
  assert.equal(twin.falcon.value, 1010);
  assert.equal(twin.falcon.costReturn, 5);
  assert.deepEqual(twin.falcon.holdings.map((x) => [x.key, x.weight]), [["AAPL", 40], ["MP", 28], ["cash:USD", 32]]);
  const r = twinReturns(twin, null);
  assert.equal(r.basis, "cost");
  assert.equal(r.vs, 1, "Falcon's 5% minus the member's 4%");
  const rows = twinRows(twin.falcon.holdings, yours.holdings);
  assert.deepEqual(rows.find((x) => x.holding.key === "cash:USD"), { holding: twin.falcon.holdings[2], falcon: 32, yours: 25 });
});

test("the copy's history: the member's before it started, its seed, then each paper trade as a rebalance", () => {
  const seededAt = NOW - 2 * DAY;
  const member: HoldingsSnapshot[] = [
    { at: NOW - 5 * DAY, source: "screenshot", positions: [], cash: [{ account_id: "a", currency: "USD", cash: 500 }] },
    { at: NOW - DAY, source: "screenshot", positions: [], cash: [{ account_id: "a", currency: "USD", cash: 9 }] },
  ];
  const book = { seededAt, currency: "USD", seed: [{ ticker: "MP", shares: 10 }], cash: 50, trades: [{ at: NOW - DAY, ticker: "MP", side: "sell" as const, shares: 5, fillPrice: 10 }] };
  const snaps = twinSnapshots(member, book);
  assert.deepEqual(snaps.map((x) => x.source), ["screenshot", "twin_seed", "twin_trade"], "the member's later snapshot is not Falcon's");
  assert.equal(snaps[1]!.cash[0]!.cash, 0, "seed cash: today's cash with the fill undone");
  assert.equal(snaps[1]!.positions[0]!.quantity, 10);
  assert.equal(snaps[2]!.positions[0]!.quantity, 5);
  assert.equal(snaps[2]!.cash[0]!.cash, 50);
  assert.deepEqual(twinTradeViews({ ...book, trades: [...book.trades, { at: NOW, ticker: "MP", side: "sell", shares: 5, fillPrice: 11 }, { at: NOW + 1, ticker: "XAR", side: "buy", shares: 1, fillPrice: 20 }] }).map((t) => t.verb), ["bought", "sold all of", "trimmed"]);
});

test("a paper trade is a rebalance: the index moves through it (slippage counts), a seed holds still", () => {
  const t0 = NOW - 3 * DAY;
  const series = { MP: { t: [t0, t0 + DAY, t0 + 2 * DAY], c: [10, 10, 12] } };
  const seed: HoldingsSnapshot = { at: t0, source: "twin_seed", positions: [{ account_id: "twin", kind: "stock", symbol: "MP", ticker: "MP", quantity: 10, multiplier: 1, currency: "USD", price: null }], cash: [{ account_id: "twin", currency: "USD", cash: 0 }] };
  // Sold half at 9.9 against a 10 price: 1 dollar of slippage on a 100 dollar copy.
  const trade: HoldingsSnapshot = { at: t0 + DAY + 1000, source: "twin_trade", positions: [{ ...seed.positions[0]!, quantity: 5 }], cash: [{ account_id: "twin", currency: "USD", cash: 49.5 }] };
  const run = (continues?: (x: HoldingsSnapshot) => boolean) => snapshotPoints({ snapshots: [seed, trade], series, from: t0, nowMs: t0 + 2 * DAY, currency: "USD", continues });
  const rebalance = run((x) => x.source === "twin_trade").points;
  const flow = run().points;
  const last = (ps: typeof flow) => ps[ps.length - 1]!.r!;
  // Rebalance: 99.5/100 at the trade, then half the copy rises 20%: 0.995 x (5 x 12 + 49.5) / 99.5.
  assert.ok(Math.abs(last(rebalance) - (0.995 * 109.5) / 99.5) < 1e-9, `got ${last(rebalance)}`);
  assert.ok(Math.abs(last(flow) - 109.5 / 99.5) < 1e-9, "as a flow the slippage would vanish");
});

test("Falcon's figures at live prices: value, weights, the day's move, the return against its seed at cost", () => {
  const quotes = new Map([
    ["AAPL", { price: 200, change: 2 }],
    ["MP", { price: 50, change: -1 }],
  ]);
  const f = falconFigures([{ ticker: "AAPL", shares: 2 }, { ticker: "MP", shares: 4 }], 200, quotes, [{ ticker: "AAPL", shares: 2, cost: 150 }, { ticker: "MP", shares: 8, cost: 60 }], 0)!;
  assert.equal(f.value, 800);
  assert.deepEqual(f.holdings, [{ ticker: "AAPL", weight: 50 }, { ticker: "MP", weight: 25 }]);
  assert.equal(f.cash, 25);
  assert.deepEqual(f.day, { amount: 0, pct: 0 });
  assert.ok(Math.abs(f.costReturn! - ((800 - 780) / 780) * 100) < 1e-9);
  assert.equal(falconFigures([{ ticker: "TSLA", shares: 1 }], 0, quotes, [], 0), null, "a position without a price: no figures");
  assert.equal(falconFigures([{ ticker: "MP", shares: 1 }], 0, quotes, [{ ticker: "MP", shares: 1, cost: null }], 0)!.costReturn, null);
});

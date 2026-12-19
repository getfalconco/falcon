// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/workspace/equity.test.ts
// The Equity chart from real history: holdings snapshots x market prices, from the first snapshot on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPosition, type PortfolioAccount, type PortfolioPosition } from "../portfolio-holdings";
import { seriesFromChart } from "../portfolio-history";
import {
  EQUITY_RANGES,
  chooseInterval,
  closeDay,
  dailyCloses,
  downsample,
  finishCurve,
  historyStart,
  nearestIndex,
  niceTicks,
  nominalStart,
  rangeCoverage,
  returnIndex,
  sessionsBetween,
  sameHoldings,
  snapshotOf,
  snapshotPoints,
  snapshotsInRange,
  timeScale,
  timeTicks,
  type EquityPoint,
  type HoldingsSnapshot,
  type PriceSeries,
  type SnapshotPosition,
} from "./equity";
import { fixtureHistory, testHistory } from "./test-history";

const NOW = Date.UTC(2026, 10, 17, 20);
const H = 3_600_000;
const M = 60_000;
const s = (pts: [number, number][], prev?: number): PriceSeries => ({ t: pts.map((p) => p[0]), c: pts.map((p) => p[1]), ...(prev !== undefined ? { prev } : {}) });
const pos = (symbol: string, quantity: number, extra: Partial<SnapshotPosition> = {}): SnapshotPosition => ({ account_id: "csv", kind: "stock", symbol, ticker: symbol, quantity, multiplier: 1, currency: "USD", price: null, ...extra });
const snap = (at: number, positions: SnapshotPosition[], cash = 0): HoldingsSnapshot => ({ at, source: "csv", positions, cash: cash ? [{ account_id: "csv", currency: "USD", cash }] : [] });
const values = (r: { points: { v: number }[] }) => r.points.map((p) => Math.round(p.v * 100) / 100);
const r6 = (xs: (number | null)[]) => xs.map((x) => (x === null ? null : Math.round(x * 1e6) / 1e6));

test("a snapshot keeps what was held (quantity, multiplier, currency, the import's price), never costs or names; identical holdings are no change", () => {
  const AT = "2026-11-17T15:00:00.000Z";
  const accounts: PortfolioAccount[] = [{ id: "csv", source: "csv", name: "Mine", institution: null, numberLast4: null, currency: "USD", totalValue: null, cash: 1200, buyingPower: null, holdingsUnavailable: false, asOf: AT }];
  const positions = [
    { accountId: "csv", kind: "stock", symbol: "AAPL", quantity: 10, avgCost: 173.25, price: 200 },
    { accountId: "csv", kind: "option", symbol: "AMD261218C00150000", ticker: "AMD", quantity: 2, price: 6 },
    { accountId: "csv", kind: "stock", symbol: "ZERO", quantity: 0 },
  ].map((p) => cleanPosition({ name: "Secret name", currency: "USD", asOf: AT, ...p } as Partial<PortfolioPosition>, NOW)!).filter(Boolean);
  const a = snapshotOf(accounts, positions);
  assert.deepEqual(a.positions, [
    { account_id: "csv", kind: "option", symbol: "AMD261218C00150000", ticker: "AMD", quantity: 2, multiplier: 100, currency: "USD", price: 6 },
    { account_id: "csv", kind: "stock", symbol: "AAPL", ticker: "AAPL", quantity: 10, multiplier: 1, currency: "USD", price: 200 },
  ], "sorted; a zero quantity is not held");
  assert.deepEqual(a.cash, [{ account_id: "csv", currency: "USD", cash: 1200 }]);
  assert.ok(!JSON.stringify(a).includes("Secret") && !JSON.stringify(a).includes("173.25"), "no names, no cost");
  const newPrice = snapshotOf(accounts, positions.map((p) => ({ ...p, price: 999 })));
  assert.equal(sameHoldings(a, newPrice), true, "a new price alone is no change: no row");
  assert.equal(sameHoldings(a, snapshotOf([{ ...accounts[0]!, cash: 1300 }], positions)), false, "cash moved");
  assert.equal(sameHoldings(a, snapshotOf(accounts, positions.slice(1))), false, "a position went");
});

test("snapshots over a range: the one in force at the start, then every later one", () => {
  const snaps = [snap(NOW - 30 * 24 * H, []), snap(NOW - 10 * 24 * H, []), snap(NOW - 2 * 24 * H, []), snap(NOW + H, [])];
  assert.deepEqual(snapshotsInRange(snaps, NOW - 5 * 24 * H, NOW).map((x) => x.at), [NOW - 10 * 24 * H, NOW - 2 * 24 * H], "the start's, then the later; never the future");
  assert.deepEqual(snapshotsInRange(snaps, NOW - 40 * 24 * H, NOW).map((x) => x.at), [NOW - 30 * 24 * H, NOW - 10 * 24 * H, NOW - 2 * 24 * H]);
});

test("the curve starts at the first snapshot, never before: the connection 2 days into a 1M range", () => {
  const first = NOW - 2 * 24 * H;
  const aapl = s([[NOW - 20 * 24 * H, 180], [first - H, 190], [first + H, 200], [NOW - H, 210]]);
  const r = snapshotPoints({ snapshots: [snap(first, [pos("AAPL", 10)], 500)], series: { AAPL: aapl }, from: NOW - 30 * 24 * H, nowMs: NOW, currency: "USD" });
  assert.equal(r.firstAt, first);
  assert.deepEqual(r.points.map((p) => p.t), [first, first + H, NOW - H], "nothing before the connection");
  assert.deepEqual(values(r), [500 + 10 * 190, 500 + 10 * 200, 500 + 10 * 210], "at the connection: the last bar before it");
  assert.equal(historyStart("1M", r.firstAt, NOW - 30 * 24 * H), first, "the legend: Since …");
  assert.equal(historyStart("1D", first, NOW - 5 * H), null, "the history covers the day");
});

test("a snapshot inside the range steps the curve: a position added, the cash paid for it", () => {
  const t0 = NOW - 10 * H;
  const added = NOW - 5 * H;
  const series = { AAPL: s([[t0, 100], [NOW - 6 * H, 100], [NOW - 4 * H, 110], [NOW - 2 * H, 120]]), MSFT: s([[t0, 50], [NOW - 6 * H, 50], [NOW - 4 * H, 50], [NOW - 2 * H, 60]]) };
  const r = snapshotPoints({
    snapshots: [snap(t0, [pos("AAPL", 10)], 2000), snap(added, [pos("AAPL", 10), pos("MSFT", 20)], 1000)],
    series,
    from: NOW - 24 * H,
    nowMs: NOW,
    currency: "USD",
  });
  assert.deepEqual(r.points.map((p) => p.t), [t0, NOW - 6 * H, added - 1, added, NOW - 4 * H, NOW - 2 * H]);
  assert.deepEqual(values(r), [3000, 3000, 3000, 3000, 1000 + 1100 + 1000, 1000 + 1200 + 1200], "the old holdings up to the change, the new from it");
});

test("cash changes count; Clear portfolio takes the curve to zero (or to the cash that stayed)", () => {
  const t0 = NOW - 6 * H;
  const series = { AAPL: s([[t0, 100], [NOW - 4 * H, 100], [NOW - 2 * H, 100]]) };
  const cleared = snapshotPoints({ snapshots: [snap(t0, [pos("AAPL", 10)], 500), snap(NOW - 3 * H, [], 0)], series, from: NOW - 24 * H, nowMs: NOW, currency: "USD" });
  assert.deepEqual(values(cleared), [1500, 1500, 1500, 0, 0]);
  const deposit = snapshotPoints({ snapshots: [snap(t0, [], 1000), snap(NOW - 3 * H, [], 4000)], series: {}, from: NOW - 24 * H, nowMs: NOW, currency: "USD", spy: s([[t0, 1], [NOW - 4 * H, 1], [NOW - 2 * H, 1]]) });
  assert.deepEqual(values(deposit), [1000, 1000, 1000, 4000, 4000], "a cash-only history uses SPY's times");
});

test("minute bars: a snapshot between two bars is a point of its own; options are held at their recorded price; other currencies are left out", () => {
  const open = Date.UTC(2026, 10, 17, 14, 30);
  const bars = Array.from({ length: 5 }, (_, i) => [open + i * M, 100 + i] as [number, number]);
  const at = open + 2 * M + 30_000;
  const r = snapshotPoints({
    snapshots: [
      snap(open - H, [pos("AAPL", 1), pos("AMD261218C00150000", 2, { kind: "option", ticker: "AMD", multiplier: 100, price: 5 }), pos("SAP", 100, { currency: "EUR" })]),
      snap(at, [pos("AAPL", 3), pos("AMD261218C00150000", 2, { kind: "option", ticker: "AMD", multiplier: 100, price: 5 })]),
    ],
    series: { AAPL: s(bars) },
    from: open,
    nowMs: open + 4 * M + 1,
    currency: "USD",
  });
  assert.deepEqual(r.points.map((p) => p.t - open), [0, M, 2 * M, at - 1 - open, at - open, 3 * M, 4 * M]);
  assert.deepEqual(values(r), [1000 + 100, 1000 + 101, 1000 + 102, 1000 + 102, 1000 + 3 * 102, 1000 + 3 * 103, 1000 + 3 * 104], "the option: 2 x 100 x $5 throughout");
});

test("1D from yesterday's close when the holdings were already held; the live total closes the curve; SPY from the same start", () => {
  const open = Date.UTC(2026, 10, 17, 14, 30);
  const series = { AAPL: s([[open, 101], [open + M, 102]], 100) };
  const spy = s([[open, 700], [open + M, 707]], 693);
  const held = snapshotPoints({ snapshots: [snap(open - 24 * H, [pos("AAPL", 10)], 0)], series, from: open, nowMs: open + 2 * M, currency: "USD", spy, fromPrevious: true });
  assert.deepEqual(values(held), [1000, 1010, 1020], "yesterday's close first");
  const fresh = snapshotPoints({ snapshots: [snap(open + 30_000, [pos("AAPL", 10)], 0)], series, from: open, nowMs: open + 2 * M, currency: "USD", spy, fromPrevious: true });
  assert.deepEqual(values(fresh), [1010, 1020], "connected after the open: no yesterday");
  const c = finishCurve(held.points, 1030, open + 3 * M, held.firstAt);
  assert.deepEqual(r6([c.start, c.end, c.change, c.pct]), [1000, 1030, 30, 3]);
  assert.deepEqual(c.points.map((p) => Math.round(p.spy!)), [1000, 1010, 1020, 1020], "SPY scaled to the curve's start (693 -> 707: +2%)");
  assert.equal(Math.round(c.spyPct! * 100) / 100, 2.02);
  assert.deepEqual(finishCurve([], 10, NOW, null), { points: [], start: null, end: null, change: null, pct: null, spyPct: null, firstAt: null }, "no history: nothing drawn");
  assert.deepEqual(snapshotPoints({ snapshots: [], series, from: open, nowMs: NOW, currency: "USD" }), { points: [], firstAt: null });
});

test("the preview's histories: ⌘P connected 30 days ago with changes inside, ending as the portfolio is; the fixture 2 days ago", () => {
  const AT = new Date(NOW).toISOString();
  const accounts: PortfolioAccount[] = [{ id: "csv", source: "csv", name: "Individual", institution: null, numberLast4: null, currency: "USD", totalValue: null, cash: 40_000, buyingPower: null, holdingsUnavailable: false, asOf: AT }];
  const positions = ["AAPL", "MSFT", "NVDA"].map((t, i) => cleanPosition({ accountId: "csv", kind: "stock", symbol: t, ticker: t, name: "", quantity: 10 + i, avgCost: 100, currency: "USD", asOf: AT }, NOW)!);
  const h = testHistory(7, accounts, positions, NOW);
  assert.ok(h.length >= 2 && h.length <= 3);
  assert.equal(h[0]!.at, NOW - 30 * 24 * H, "connected 30 days ago");
  assert.ok(h.every((x, i) => i === 0 || x.at > h[i - 1]!.at) && h[h.length - 1]!.at < NOW);
  assert.ok(sameHoldings(h[h.length - 1]!, snapshotOf(accounts, positions)), "the last snapshot is the portfolio as it is");
  assert.ok(h[0]!.positions.length < positions.length, "a position was added since");
  assert.ok(h.every((x) => x.cash.every((c) => c.cash >= 0)), "never negative cash");
  assert.deepEqual(fixtureHistory(accounts, positions, NOW).map((x) => x.at), [NOW - 2 * 24 * H]);
});

test("timeframes: 5Y is the longest; nominal starts; Yahoo's closes parsed, clipped, with the previous close; round axis ticks", () => {
  assert.deepEqual(EQUITY_RANGES, ["1D", "1W", "1M", "3M", "YTD", "1Y", "5Y"]);
  const now = new Date(2026, 10, 17, 15).getTime();
  assert.equal(nominalStart("1D", now), null);
  assert.equal(nominalStart("1W", now), now - 7 * 24 * H);
  assert.equal(nominalStart("YTD", now), new Date(2026, 0, 1).getTime());
  assert.equal(nominalStart("5Y", now), new Date(2021, 10, 17, 15).getTime());
  assert.deepEqual(seriesFromChart({ meta: {}, timestamp: [100, 160, 160, 220, 280], indicators: { quote: [{ close: [10, null, 11, 0, 12] }] } }), { t: [100_000, 160_000, 280_000], c: [10, 11, 12] });
  assert.deepEqual(seriesFromChart({ meta: {}, timestamp: [100, 160, 220], indicators: { quote: [{ close: [10, 11, 12] }] } }, 150_000), { t: [160_000, 220_000], c: [11, 12] });
  assert.equal(seriesFromChart({ meta: { chartPreviousClose: 9.5 }, timestamp: [100], indicators: { quote: [{ close: [10] }] } }).prev, 9.5);
  assert.deepEqual(niceTicks(97_800, 101_300, 4), [98_000, 99_000, 100_000, 101_000]);
});

test("the chart starts on the account's first day: nothing before it, SPY rebased there, the change from there", () => {
  const first = NOW - 4 * 24 * H;
  const from = NOW - 30 * 24 * H;
  const spy = s([[from + 24 * H, 500], [from + 10 * 24 * H, 550], [first - 24 * H, 600], [first + H, 606], [NOW - H, 612]]);
  const real = snapshotPoints({ snapshots: [snap(first, [pos("AAPL", 10)], 0)], series: { AAPL: s([[first - 24 * H, 100], [first + H, 101], [NOW - H, 110]]) }, from, nowMs: NOW, currency: "USD", spy });
  assert.equal(real.points[0]!.t, first, "the real points start at the first snapshot, not the timeframe's start");
  // An older server's flat lead-in (Oct 22 to the connection) is dropped, curve and SPY alike.
  const lead = [{ t: from + 24 * H, v: 1000, spy: 500 }, { t: from + 10 * 24 * H, v: 1000, spy: 550 }];
  const c = finishCurve([...lead, ...real.points], 1120, NOW, real.firstAt);
  assert.ok(c.points.every((p) => p.t >= first), "no point before the account's first day");
  assert.equal(c.points[0]!.t, first);
  assert.deepEqual(r6([c.start, c.end, c.change, c.pct]), [1000, 1120, 120, 12], "the change counts from the first day");
  assert.equal(Math.round(c.points[0]!.spy! * 1e6) / 1e6, 1000, "SPY starts at the account's value on its first day");
  assert.equal(Math.round(c.spyPct! * 100) / 100, 2, "SPY's move from the first day: the close in force there (600) to 612");
  assert.equal(historyStart("1M", first, from), first, "the label: Since ...");
  assert.equal(historyStart("1W", first, NOW - 3 * 24 * H), null, "a timeframe inside the history keeps its name");
});

test("timeframes before the account: the shortest that covers it says Since, longer ones would repeat it", () => {
  const now = new Date(2026, 10, 22, 15).getTime();
  assert.deepEqual(rangeCoverage(new Date(2026, 10, 18, 10).getTime(), now), { "1D": "full", "1W": "since", "1M": "same", "3M": "same", YTD: "same", "1Y": "same", "5Y": "same" });
  assert.deepEqual(rangeCoverage(new Date(2026, 8, 1).getTime(), now), { "1D": "full", "1W": "full", "1M": "full", "3M": "since", YTD: "same", "1Y": "same", "5Y": "same" });
  assert.deepEqual(Object.values(rangeCoverage(null, now)), Array(7).fill("full"), "no history yet: nothing to mark");
});

// Late November 2026: Fri Nov 20, the weekend, Mon 23 to Wed 25, Thanksgiving (Thu 26) closed, Fri 27 closes at 13:00.
// New York is UTC-5 then: a session is 14:30 to 21:00 UTC (18:00 on the early close).
const nyAt = (d: number, h: number, m = 0) => Date.UTC(2026, 10, d, h, m);
const close = (d: number) => nyAt(d, d === 27 ? 18 : 21);
const hourly = (d: number) => Array.from({ length: d === 27 ? 4 : 7 }, (_, i) => nyAt(d, 14, 30) + i * H);
const pt = (t: number, v: number, spy: number | null = v / 10): EquityPoint => ({ t, v, spy });

test("1M and longer: one equal step per session, the weekend and Thanksgiving left out, a 24/7 curve on calendar time", () => {
  const ts = [close(20), close(23), close(24), close(25), close(27)];
  for (const range of ["1M", "3M", "YTD", "1Y", "5Y"] as const) {
    const x = timeScale(range, ts);
    assert.equal(x.kind, "daily");
    assert.deepEqual(ts.map((t) => Math.round(x.at(t) * 1e9) / 1e9), [0, 0.25, 0.5, 0.75, 1], `${range}: each session the same width, the early close too`);
    assert.equal(x.at(nyAt(21, 12)), x.at(close(20)), "Saturday has no width: no segment across the weekend");
    assert.equal(x.at(nyAt(26, 15)), x.at(close(25)), "Thanksgiving has no width");
    assert.equal(x.at(nyAt(23, 14, 30)), x.at(close(20)), "Monday's open meets Friday's close");
  }
  const x = timeScale("1M", ts);
  assert.ok(Math.abs(x.invert(x.at(nyAt(24, 17))) - nyAt(24, 17)) < 1, "invert undoes at inside a session");
  assert.deepEqual([x.at(ts[0]! - H), x.at(ts[4]! + H)], [0, 1], "the ends, clamped");
  assert.equal(timeScale("1M", [ts[0]!]).at(ts[0]!), 0, "one point: no division by zero");
  // Crypto only: daily bars at midnight UTC, all outside the session, 24/7: wall-clock time.
  const crypto = [Date.UTC(2026, 9, 22), Date.UTC(2026, 10, 9), Date.UTC(2026, 10, 18), Date.UTC(2026, 10, 19)];
  const c = timeScale("1M", crypto);
  assert.equal(c.kind, "calendar");
  assert.ok(Math.abs((c.at(crypto[1]!) - c.at(crypto[0]!)) / (c.at(crypto[3]!) - c.at(crypto[2]!)) - 18) < 1e-9, "18 days 18 times as wide as one");
});

test("daily closes: one point per session at its close for the curve and SPY, an after-hours snapshot counted that day, the start and the live total kept", () => {
  const start = nyAt(19, 15); // Thu Nov 19, 10 AM in New York: the account opens mid-session.
  const snapAt = nyAt(20, 23); // Fri Nov 20, 6 PM in New York: holdings changed after the bell.
  const raw: EquityPoint[] = [pt(start, 1000)];
  let v = 1000;
  for (const d of [19, 20, 23, 24, 25, 27]) {
    for (const t of hourly(d)) if (t > start) raw.push(pt(t, (v += 1)));
    if (d === 20) raw.push(pt(snapAt - 1, v), pt(snapAt, 5000, null));
  }
  raw.push(pt(nyAt(29, 20), 1234, 99)); // The live total, Sunday Nov 29.
  const out = dailyCloses(raw);
  assert.deepEqual(out.map((p) => p.t), [start, close(19), close(20), close(23), close(24), close(25), close(27)], "the start, then each session's close; nothing on a night or the weekend");
  assert.equal(out[0]!.v, 1000, "the start keeps its value: the change counts from it");
  assert.equal(out[2]!.v, 5000, "Friday's close: the snapshot after the bell counts for that day");
  assert.equal(out[1]!.v, raw.filter((p) => p.t <= close(19)).pop()!.v, "Thursday: its last bar");
  assert.deepEqual([out[6]!.v, out[6]!.spy], [1234, 99], "the live total on Sunday: on Friday's close, with SPY's value there");
  for (const p of out.slice(1)) assert.equal(p.spy, raw.find((r) => r.v === p.v)!.spy, "SPY from the same point as the curve");
  assert.deepEqual(out.slice(1).map((p) => closeDay(p.t)), ["2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-27"], "one point per session, the tooltip's New York date");
  const x = timeScale("1M", out.map((p) => p.t));
  assert.equal(x.kind, "daily");
  const step = x.at(close(23)) - x.at(close(20));
  assert.ok(Math.abs(x.at(close(27)) - x.at(close(25)) - step) < 1e-9, "Wednesday to Friday across Thanksgiving: one step, like Friday to Monday");

  // Opened on a Saturday, live on Monday mid-session: both keep their time; the start sits where Friday's close does.
  const sat = dailyCloses([pt(nyAt(21, 12), 500), ...hourly(23).slice(0, 3).map((t) => pt(t, 500)), pt(nyAt(23, 17), 510)]);
  assert.deepEqual(sat.map((p) => [p.t, p.v]), [[nyAt(21, 12), 500], [nyAt(23, 17), 510]], "never dated before the account");
  const satX = timeScale("1M", sat.map((p) => p.t));
  assert.equal(satX.kind, "daily");
  assert.equal(satX.at(nyAt(23, 14, 30)), 0, "the weekend has no width: Monday starts at the left edge");
  // Opened after the bell with a change that evening: the start, that evening's value, then the next closes, in order.
  const eve = dailyCloses([pt(nyAt(24, 23), 700), pt(nyAt(24, 23, 30), 800), ...hourly(25).map((t) => pt(t, 810)), pt(nyAt(27, 15), 820)]);
  assert.deepEqual(eve.map((p) => [p.t, p.v]), [[nyAt(24, 23), 700], [nyAt(24, 23, 30), 800], [close(25), 810], [nyAt(27, 15), 820]]);
  // One session only (opened Sunday, live Sunday) and 24/7 curves stay as they are.
  const sunday = [pt(nyAt(29, 10), 500), pt(nyAt(29, 20), 500)];
  assert.deepEqual(dailyCloses(sunday), sunday);
  const crypto = Array.from({ length: 14 * 24 }, (_, i) => pt(Date.UTC(2026, 10, 9) + i * H, i));
  assert.deepEqual(dailyCloses(crypto), crypto);
  assert.equal(closeDay(close(20) - M), null, "not a close");
});

test("trading time for 1D and 1W: sessions at full width, a night or a weekend no width at all, holidays left out", () => {
  // Fri Nov 13 and Mon Nov 16 2026, New York 9:30 to 16:00 (14:30 to 21:00 UTC).
  const fri = Date.UTC(2026, 10, 13, 14, 30);
  const mon = Date.UTC(2026, 10, 16, 14, 30);
  const ts = [fri, fri + 6 * H, mon, mon + 6 * H];
  const x = timeScale("1W", ts);
  assert.equal(x.kind, "trading");
  const unit = 1 / (6.5 * H + 6 * H);
  assert.ok(Math.abs(x.at(fri + 6.5 * H) - 6.5 * H * unit) < 1e-9, "Friday's session at full width");
  assert.equal(x.at(mon), x.at(fri + 6.5 * H), "the weekend: no width, Monday's open meets Friday's close");
  const sat = Date.UTC(2026, 10, 14, 12);
  assert.equal(x.at(sat), x.at(mon), "a point on the weekend sits on the close");
  const night = timeScale("1W", [fri, fri + 6 * H, Date.UTC(2026, 10, 17, 14, 30), Date.UTC(2026, 10, 17, 20)]);
  assert.equal(night.at(Date.UTC(2026, 10, 17, 3)), night.at(Date.UTC(2026, 10, 16, 21)), "a night: no width");
  for (const t of [fri + H, mon + 3 * H]) assert.ok(Math.abs(x.invert(x.at(t)) - t) < 1, "invert undoes at");
  // Thanksgiving week: Thursday Nov 26 closed, Friday Nov 27 closes at 13:00.
  const days = sessionsBetween(Date.UTC(2026, 10, 23), Date.UTC(2026, 10, 28)).map((d) => d.day);
  assert.deepEqual(days, ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-27"]);
  const early = sessionsBetween(Date.UTC(2026, 10, 27), Date.UTC(2026, 10, 28))[0]!;
  assert.equal(early.close - early.open, 3.5 * H, "the early close");
  // A 24/7 curve (crypto only) stays on calendar time.
  const allHours = Array.from({ length: 7 * 24 }, (_, i) => Date.UTC(2026, 10, 13) + i * H);
  assert.equal(timeScale("1W", allHours).kind, "calendar");
  assert.equal(timeScale("1D", [Date.UTC(2026, 10, 17, 14, 29, 59, 999), ...Array.from({ length: 78 }, (_, i) => Date.UTC(2026, 10, 17, 14, 30) + i * 5 * M)]).kind, "trading");
});

test("date ticks: sessions by their New York date from 1M on, the finest step that fits, sessions for 1W, hours inside the session for 1D", () => {
  const closes = (a: number, b: number) => sessionsBetween(a, b).map((x) => x.close).filter((t) => t >= a && t <= b);
  const label = (range: Parameters<typeof timeScale>[0], ts: number[]) => timeTicks(timeScale(range, ts), 5).map((k) => k.label);
  assert.deepEqual(label("1M", closes(Date.UTC(2026, 9, 23), Date.UTC(2026, 10, 21))), ["Oct 26", "Nov 2", "Nov 9", "Nov 16"], "a month: the week's first session");
  assert.deepEqual(label("1M", closes(Date.UTC(2026, 10, 18), Date.UTC(2026, 10, 24))), ["Nov 18", "Nov 19", "Nov 20", "Nov 23"], "since Nov 18: each session, the weekend left out");
  const month = closes(Date.UTC(2026, 9, 23), Date.UTC(2026, 10, 21));
  assert.ok(timeTicks(timeScale("1M", month), 5).every((k) => month.includes(k.t)), "on the closes, where the points are");
  assert.deepEqual(label("1Y", closes(Date.UTC(2025, 10, 22), Date.UTC(2026, 10, 22))), ["2026", "Apr", "Jul", "Oct"], "a year: quarters, January as the year");
  assert.deepEqual(label("5Y", closes(Date.UTC(2021, 10, 22), Date.UTC(2026, 10, 22))), ["2022", "2023", "2024", "2025", "2026"]);
  assert.deepEqual(label("1M", [new Date(2026, 10, 22, 10, 32).getTime(), new Date(2026, 10, 22, 10, 50).getTime()]), ["10:32 AM"], "opened minutes ago on a weekend: its start");
  const week = timeTicks(timeScale("1W", [Date.UTC(2026, 10, 23, 14, 30), Date.UTC(2026, 10, 27, 18)]), 5);
  assert.deepEqual(week.map((k) => k.label), ["Nov 23", "Nov 24", "Nov 25", "Nov 27"], "one per session, Thanksgiving left out");
  assert.equal(week[0]!.t, Date.UTC(2026, 10, 23, 14, 30), "at the session's open");
  const open = Date.UTC(2026, 10, 17, 14, 30);
  const x = timeScale("1D", Array.from({ length: 79 }, (_, i) => open + i * 5 * M));
  const day = timeTicks(x, 5);
  assert.ok(day.length >= 3 && day.length <= 5, "1D: a few hours");
  assert.ok(day.every((k) => k.t >= open && k.t <= open + 6.5 * H && new Date(k.t).getMinutes() === 0), "whole hours inside the session");
  for (let i = 1; i < day.length; i++) assert.ok(x.at(day[i]!.t) > x.at(day[i - 1]!.t), "in order on the axis");
});

test("hover snaps to the point nearest the pointer on the axis (ties: the later point)", () => {
  const xs = [0, 10, 11, 100];
  assert.deepEqual([nearestIndex(xs, -5), nearestIndex(xs, 4), nearestIndex(xs, 6), nearestIndex(xs, 10.6), nearestIndex(xs, 60), nearestIndex(xs, 500)], [0, 0, 1, 2, 3, 3]);
  assert.equal(nearestIndex([0, 50, 50, 100], 50), 2, "two points on one x (a close and the live total after it): the later");
  assert.equal(nearestIndex([], 3), -1);
});

test("resolution: the finest bars that keep the real part under ~250; min/max thinning keeps spikes, ends and order", () => {
  const day = 24 * H;
  assert.equal(chooseInterval(day), "5m", "a day: 5-minute");
  assert.equal(chooseInterval(7 * day), "15m", "a week: 15-minute");
  assert.equal(chooseInterval(30 * day), "60m", "30 days (inside 5Y too): hourly");
  assert.equal(chooseInterval(92 * day), "1d", "a quarter and longer: daily");
  assert.equal(chooseInterval(5 * 365 * day), "1d");
  const pts = Array.from({ length: 1000 }, (_, i) => ({ t: i, v: i === 400 ? 9999 : i === 700 ? -9999 : Math.sin(i / 10), spy: null }));
  const thin = downsample(pts, 100);
  assert.ok(thin.length <= 100);
  assert.deepEqual([thin[0]!.t, thin[thin.length - 1]!.t], [0, 999], "first and last kept");
  assert.ok(thin.some((p) => p.v === 9999) && thin.some((p) => p.v === -9999), "spikes survive");
  assert.ok(thin.every((p, i) => i === 0 || p.t > thin[i - 1]!.t), "in time order");
  assert.equal(downsample(pts.slice(0, 50), 100).length, 50, "small enough: untouched");
  const flatWithSpy = pts.map((p) => ({ ...p, v: 1, spy: p.t === 500 ? 2 : 1 }));
  assert.ok(downsample(flatWithSpy, 50, (p) => p.spy ?? p.v).some((p) => p.spy === 2), "the lead-in thins by SPY, keeping its spike");
});

/* ------------------------------------------------------------------ time-weighted return */

test("return index: prices chain; a change of holdings holds it still; a stretch worth nothing is flat and the index goes on after it", () => {
  assert.deepEqual(r6(returnIndex([100, 110, 121], [0, 0, 0])), [1, 1.1, 1.21], "chained within one stretch");
  assert.deepEqual(r6(returnIndex([100, 110, 220, 242], [0, 0, 1, 1])), [1, 1.1, 1.1, 1.21], "a doubling import is no gain");
  assert.deepEqual(r6(returnIndex([100, 110, 0, 0, 50, 55], [0, 0, 1, 1, 2, 2])), [1, 1.1, 1.1, 1.1, 1.1, 1.21], "cleared, then re-imported: on from where it was");
  assert.deepEqual(returnIndex([], []), []);
  assert.deepEqual(returnIndex([0, 0, 40, 44], [0, 0, 0, 0]), [1, 1, 1, 1.1], "worth nothing until prices arrive, then on from there");
});

test("a mid-range import that doubles the value reads as ~0%, not +100%; the line ends at the live total", () => {
  const t0 = NOW - 10 * H;
  const series = { AAPL: s([[t0, 100], [NOW - 6 * H, 100], [NOW - 4 * H, 100], [NOW - 2 * H, 100]]), MSFT: s([[t0, 50], [NOW - 6 * H, 50], [NOW - 4 * H, 50], [NOW - 2 * H, 50]]) };
  const r = snapshotPoints({ snapshots: [snap(t0, [pos("AAPL", 10)]), snap(NOW - 5 * H, [pos("AAPL", 10), pos("MSFT", 20)])], series, from: NOW - 24 * H, nowMs: NOW, currency: "USD" });
  assert.deepEqual(values(r), [1000, 1000, 1000, 2000, 2000, 2000], "the raw value doubles");
  assert.ok(r.points.every((p) => p.r === 1), "the index does not move");
  const c = finishCurve(r.points, 2000, NOW, r.firstAt);
  assert.equal(c.pct, 0);
  assert.ok(c.points.every((p) => Math.abs(p.v - 2000) < 1e-9), "drawn flat at the live total");
});

test("clear then re-import: only the prices inside each stretch count", () => {
  const t0 = NOW - 10 * H;
  const series = { AAPL: s([[t0, 100], [NOW - 8 * H, 110], [NOW - 6 * H, 120], [NOW - 4 * H, 120], [NOW - 2 * H, 132]]) };
  const r = snapshotPoints({
    snapshots: [snap(t0, [pos("AAPL", 10)]), snap(NOW - 7 * H, []), snap(NOW - 5 * H, [pos("AAPL", 3)])],
    series,
    from: NOW - 24 * H,
    nowMs: NOW,
    currency: "USD",
  });
  // +10% held, nothing while cleared (and 110 -> 120 is not counted: nothing was held), then +10% again.
  const c = finishCurve(r.points, 3 * 132, NOW, r.firstAt);
  assert.ok(Math.abs(c.pct! - 21) < 1e-9, `+21%, got ${c.pct}`);
  assert.equal(Math.round(c.end! * 100) / 100, 396);
  // The live total moved past the last bar: that move counts (same holdings).
  assert.ok(Math.abs(finishCurve(r.points, 3 * 132 * 1.01, NOW, r.firstAt).pct! - (1.21 * 1.01 - 1) * 100) < 1e-9);
});

test("the owner's day: a screenshot, a prune, the Robinhood demo, clears and the Wio import end near the market's move, not -54.8%", () => {
  // Fri Dec 18 2026 (EST): VTI/NVDA screenshot at 19:20 UTC, $4,146.94; prune to nothing at 21:04 UTC (after the bell);
  // Sat: the Robinhood [TEST] demo at 06:49 ($73,556), cleared at 08:47, the Wio import ($1,874) at 09:30.
  const open = Date.UTC(2026, 11, 18, 14, 30);
  const close = Date.UTC(2026, 11, 18, 21, 0);
  const shot = Date.UTC(2026, 11, 18, 19, 20);
  const bars = (p0: number, p1: number): PriceSeries => {
    const pts: [number, number][] = [];
    for (let t = open, n = (close - open) / (5 * M), i = 0; i < n; t += 5 * M, i++) pts.push([t, t <= shot ? p0 : p0 + ((p1 - p0) * (t - shot)) / (close - 5 * M - shot)]);
    return s(pts);
  };
  const series = { VTI: bars(330, 331.65), NVDA: bars(178.353, 179.24467), AAPL: bars(245.18667, 245.18667), MSFT: bars(468.5, 468.5) };
  const snapshots = [
    snap(shot, [pos("VTI", 5), pos("NVDA", 14)]),
    snap(Date.UTC(2026, 11, 18, 21, 4), []),
    snap(Date.UTC(2026, 11, 19, 6, 49), [pos("AAPL", 300)]),
    snap(Date.UTC(2026, 11, 19, 8, 47), []),
    snap(Date.UTC(2026, 11, 19, 9, 30), [pos("MSFT", 4)]),
  ];
  const now = Date.UTC(2026, 11, 19, 12);
  const r = snapshotPoints({ snapshots, series, from: open, nowMs: now, currency: "USD", fromPrevious: true });
  assert.equal(Math.round(r.points[0]!.v * 100) / 100, 4146.94);
  assert.ok(r.points.some((p) => Math.round(p.v) === 73556) && r.points.some((p) => p.v === 0), "the raw values jump");
  const c = finishCurve(downsample(r.points, 400, (p) => p.r ?? p.v), 1874, now, r.firstAt);
  assert.ok(Math.abs(c.pct! - 0.5) < 0.01, `about +0.5% (VTI and NVDA after the screenshot), got ${c.pct}`);
  assert.equal(c.end, 1874, "ends at the live total");
  assert.ok(c.points.every((p) => p.v > 1860 && p.v <= 1874 + 1e-9), "no spike, no fall to zero");
});

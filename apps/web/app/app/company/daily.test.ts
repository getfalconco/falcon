// Run: pnpm --filter web test
// The averages and the RSI of the technical chart against values worked out by hand, and the splits. No number here is a real price.
import assert from "node:assert/strict";
import { test } from "node:test";
import { averageOf, beginning, dailyOf, rangeOf, rsiOf } from "./daily";
import { DAYS, dayAt, market } from "./invented";
import { heightOf } from "./setting";

const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("averages: ten values worked out by hand, and none before there are enough days", () => {
  const closes = [10, 12, 11, 15, 14, 18, 16, 20];
  const three = averageOf(closes, 3);
  assert.deepEqual(three.slice(0, 2), [null, null]);
  // (10 + 12 + 11) / 3, then one in and one out.
  for (const [i, by] of [[2, 33 / 3], [3, 38 / 3], [4, 40 / 3], [5, 47 / 3], [6, 48 / 3], [7, 54 / 3]] as const) near(three[i], by);
  const five = averageOf(closes, 5);
  for (const [i, by] of [[4, 12.4], [5, 14], [6, 14.8], [7, 16.6]] as const) near(five[i], by);
  assert.deepEqual(averageOf([1, 2], 3), [null, null]);
});

test("RSI by Wilder's rule: ten values worked out by hand", () => {
  // Changes +2 -1 +3 -2, over three days. The first value is the mean of three changes: up 5/3, down 1/3.
  const short = rsiOf([10, 12, 11, 14, 12, 12, 15], 3);
  assert.deepEqual(short.slice(0, 3), [null, null, null]);
  near(short[3], 250 / 3);
  // Up 5/3 * 2/3 = 10/9, down 1/3 * 2/3 + 2/3 = 8/9.
  near(short[4], 500 / 9);
  // A day without a change makes both smaller by the same share.
  near(short[5], 500 / 9);
  // Up 40/81 + 1 = 121/81, down 32/81.
  near(short[6], (100 * 121) / 153);
  // Fourteen days: seven rises of 2 and seven falls of 1, then +3, 0 and -4.
  const closes = [100];
  for (let i = 0; i < 14; i++) closes.push(closes[i] + (i % 2 ? -1 : 2));
  const base = closes[14];
  const long = rsiOf([...closes, base + 3, base + 3, base - 1]);
  assert.ok(long.slice(0, 14).every((n) => n === null));
  near(long[14], 200 / 3);
  // Up (13 + 3) / 14, down 6.5 / 14.
  near(long[15], 1600 / 22.5);
  near(long[16], 1600 / 22.5);
  // Up 16 * 169 / 196, down 6.5 * 169 / 196 + 4, both over 14.
  near(long[17], (100 * 16 * 169) / (22.5 * 169 + 4 * 196));
  near(rsiOf(Array(20).fill(5))[19], 50);
  near(rsiOf(Array.from({ length: 20 }, (_, i) => i + 1))[19], 100);
  near(rsiOf(Array.from({ length: 20 }, (_, i) => 20 - i))[19], 0);
});

test("stored days in today's shares, by the splits of the pack", () => {
  const split = dayAt("2026-12-22");
  const pack = market([{ close: (d) => (d < split ? 10 : 11), splits: [[split, 4]] }]);
  const day = (name: string, close: number, more = {}) => ({ day: name, open: close, high: close * 1.1, low: close * 0.9, close, volume: 1000, ...more });
  const rows = [day("2026-12-21", 40), day("2026-12-22", 11), day("2026-12-23", 11, { high: null }), day("2026-12-24", 99), day("2027-06-01", 11)];
  const got = dailyOf(pack, 0, rows);
  // The day before the split by four, no day with a missing number, none of another company under the same ticker, none the pack does not know.
  assert.deepEqual(got, { days: ["2026-12-21", "2026-12-22"], open: [10, 11], high: [11, 12.1], low: [9, 9.9], close: [10, 11], volume: [4000, 1000] });
  // From a day on which prices cannot be compared only the later ones.
  assert.deepEqual(dailyOf(market([{ close: (d) => (d < split ? 10 : 11), splits: [[split, 4]], breaks: [split] }]), 0, rows).days, ["2026-12-22"]);
  assert.ok(DAYS.includes("2026-12-24"));
});

test("no line begins in the middle of the chart", () => {
  // Enough days before the range: nothing moves.
  assert.equal(beginning(600, 348, false), 348);
  // A year with 60 days before it: the 200-day average would cost too much, the 50-day one is there.
  assert.equal(beginning(310, 60, false), 60);
  // A little later is worth it.
  assert.equal(beginning(440, 190, false), 199);
  assert.equal(beginning(300, 45, false), 49);
  // "All" gives up more, but never more than half.
  assert.equal(beginning(620, 0, true), 199);
  assert.equal(beginning(300, 0, true), 49);
  assert.equal(beginning(60, 0, true), 14);
  assert.equal(beginning(18, 0, true), 0);
});

test("which lines are known goes by the days of the candles: just when they are drawn", () => {
  const known = (days: string[], from: string, all: boolean) => {
    const { first, isKnown } = rangeOf(days, from, all);
    const closes = days.map((_, i) => 10 + (i % 7));
    const drawn = { a50: averageOf(closes, 50)[first], a200: averageOf(closes, 200)[first], rsi: rsiOf(closes)[first] };
    for (const line of ["a50", "a200", "rsi"] as const) assert.equal(isKnown(line), drawn[line] !== null, `${line} of ${days.length} days`);
    return [first, isKnown("a50"), isKnown("a200"), isKnown("rsi")];
  };
  const year = DAYS[DAYS.length - 262];
  // All days of the prices, and a stock of which the table has only the last 120 or 30.
  assert.deepEqual(known(DAYS, year, false), [DAYS.length - 262, true, true, true]);
  assert.deepEqual(known(DAYS.slice(-120), year, false), [0, false, false, false]);
  assert.deepEqual(known(DAYS.slice(-150), year, false), [14, false, false, true]);
  assert.deepEqual(known(DAYS.slice(-120), year, true), [49, true, false, true]);
  assert.deepEqual(known(DAYS.slice(-30), year, true), [14, false, false, true]);
  for (const few of [2, 3, 14, 15, 16]) known(DAYS.slice(-few), year, true);
  assert.deepEqual([rangeOf([], year, false).first, rangeOf(["2026-12-24"], year, true).first], [0, 0]);
  // A range that begins after the last candle has all of them.
  assert.equal(rangeOf(DAYS.slice(0, 300), "2027-01-04", false).first, rangeOf(DAYS.slice(0, 300), DAYS[0], false).first);
});

test("the height of the chart: a lane that is switched off closes", () => {
  assert.deepEqual([heightOf(true, true), heightOf(false, true), heightOf(true, false), heightOf(false, false)], [536, 444, 418, 330]);
});

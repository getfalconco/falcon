// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { RANGES, daysIn, indexAt, summaryOf } from "./chart-range";
import { tradingDays } from "./market";

/** Worth 100, 101, 102 and so on. */
const daysFrom = (first: string, last: string) => tradingDays(first, last).map((date, i) => ({ date, value: 100 + i }));
const said = (days: Parameters<typeof summaryOf>[0], lastDay: number) => {
  const s = summaryOf(days, lastDay);
  return [`${s.change} ${s.since} ${s.lastDay}`, s.tone, s.lastTone];
};

test("daysIn: where each range starts, and what the portfolio was worth there", () => {
  const all = daysFrom("2026-05-11", "2026-12-24");
  const at = (date: string) => all.find((d) => d.date === date)!;
  // The same date a week, a month and six months earlier: December 17, November 24 and June 24.
  assert.deepEqual(RANGES.map((name) => daysIn(name, all)[0]), [at("2026-12-17"), at("2026-11-24"), at("2026-06-24"), all[0]]);
  for (const name of RANGES) assert.equal(daysIn(name, all).at(-1), all.at(-1), name);
  // A closed day waits for the next open one: November 26 is Thanksgiving. February 31 is the 28th, a Sunday.
  assert.equal(daysIn("1M", daysFrom("2026-06-22", "2026-12-24").filter((d) => d.date <= "2026-12-26" && d.date !== "2026-11-24"))[0].date, "2026-11-25");
  assert.equal(daysIn("1M", daysFrom("2027-01-04", "2027-03-31"))[0].date, "2027-03-01");
});

test("daysIn: with a shorter history every range starts on the first day there is", () => {
  const few = daysFrom("2026-12-21", "2026-12-24");
  for (const name of RANGES) assert.deepEqual(daysIn(name, few), few, name);
  assert.deepEqual(daysIn("1W", []), []);
});

test("the sentence: a gain, a loss, and no change", () => {
  const over = (first: number, last: number) => [{ date: "2026-06-22", value: first }, { date: "2026-12-24", value: last }];
  assert.deepEqual(said(over(100_000, 101_210.02), 188.92), ["Up 1.21% since June 22. Last day +$188.92", "gain", "gain"]);
  assert.deepEqual(said(over(100_000, 97_500), -310.5), ["Down 2.50% since June 22. Last day -$310.50", "loss", "loss"]);
  // The two have their own colors.
  assert.deepEqual(said(over(100_000, 97_500), 12), ["Down 2.50% since June 22. Last day +$12.00", "loss", "gain"]);
  for (const days of [over(100_000, 100_000), over(100_000, 100_004), over(0, 0), over(100_000, 1).slice(0, 1)]) assert.deepEqual(said(days, 0), ["No change since June 22. Last day $0.00", "flat", "flat"]);
});

test("the sentence follows the range, and names a year that is over", () => {
  const all = daysFrom("2026-11-02", "2027-01-15");
  assert.match(said(daysIn("1W", all), 1)[0], /since January 8\. Last/);
  assert.match(said(daysIn("All", all), 1)[0], /since November 2, 2026\. Last/);
});

test("indexAt: the nearest point, and the first or last one beyond the ends", () => {
  assert.deepEqual([1, 13, 14, 400, -50].map((x) => indexAt(x, 5, 20)), [0, 2, 3, 20, 0]);
});

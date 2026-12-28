// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { openAt, sessionOf, tradingDayAfter, tradingDays } from "./market";

const utc = (at: number) => new Date(at).toISOString().slice(0, 16);

test("trading days: no weekends, no holidays, and no guesses for a year without a list", () => {
  assert.deepEqual(tradingDays("2026-07-01", "2026-07-07"), ["2026-07-01", "2026-07-02", "2026-07-06", "2026-07-07"]);
  assert.deepEqual(tradingDays("2026-11-25", "2026-11-30"), ["2026-11-25", "2026-11-27", "2026-11-30"]);
  assert.equal(tradingDays("2026-01-01", "2026-12-31").length, 251);
  assert.equal(tradingDays("2027-01-01", "2027-12-31").length, 251);
  assert.throws(() => tradingDays("2028-01-03", "2028-01-04"), /2028/);
});

test("tradingDayAfter: counted from the day itself, over the new year, null beyond the list", () => {
  assert.equal(tradingDayAfter("2026-11-25", 1), "2026-11-27");
  assert.equal(tradingDayAfter("2026-12-24", 5), "2027-01-04");
  assert.equal(tradingDayAfter("2027-12-20", 30), null);
});

test("the open is 9:30 in New York: another UTC hour in summer", () => {
  assert.deepEqual(["2026-03-06", "2026-03-09", "2026-10-30", "2026-11-02"].map((d) => utc(openAt(d))), ["2026-03-06T14:30", "2026-03-09T13:30", "2026-10-30T13:30", "2026-11-02T14:30"]);
});

test("a session: the open, every hour and the close, at 13:00 on an early close", () => {
  assert.deepEqual(sessionOf("2026-12-23").map((m) => `${m.time} ${utc(m.at).slice(11)}`), [
    "09:30 14:30", "10:30 15:30", "11:30 16:30", "12:30 17:30", "13:30 18:30", "14:30 19:30", "15:30 20:30", "16:00 21:00",
  ]);
  assert.deepEqual(sessionOf("2026-11-27").map((m) => m.time), ["09:30", "10:30", "11:30", "12:30", "13:00"]);
  assert.equal(utc(sessionOf("2026-07-14").at(-1)!.at), "2026-07-14T20:00");
});

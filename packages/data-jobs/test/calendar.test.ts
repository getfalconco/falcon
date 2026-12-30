import assert from "node:assert/strict";
import { test } from "node:test";
import * as theirs from "../../collectors/src/shared/abnormal.ts";
import { eventDay } from "../../collectors/src/shared/earnings-events.ts";
import { closeMinute, earningsReaction, filingsOpen, isEarlyClose, isFilingDay, lastClosedSession, nyInstant, reactionSession, sessions } from "../src/calendar.ts";

test("the same sessions and early closes as the collectors, 2024 to 2035", () => {
  const ours = sessions("2024-01-01", "2035-12-31");
  assert.deepEqual(ours, theirs.nyseSessions("2024-01-01", "2035-12-31"));
  for (const d of ours) {
    assert.equal(isEarlyClose(d), theirs.isNyseEarlyClose(d), d);
    for (const m of [0, 570, 945]) assert.equal(nyInstant(d, m), theirs.nyInstantMs(d, m), d);
    for (const m of [420, 779, 780, 959, 960, 1200]) assert.equal(reactionSession(nyInstant(d, m)), eventDay(nyInstant(d, m)), `${d} ${m}`);
  }
});

test("filing days and hours", () => {
  assert.equal(isFilingDay("2026-04-03"), true, "Good Friday: markets shut, SEC open");
  assert.equal(isFilingDay("2026-10-12"), false, "Columbus Day: markets open, SEC shut");
  assert.equal(isFilingDay("2026-11-11"), false);
  assert.equal(isFilingDay("2026-12-25"), false);
  assert.equal(isFilingDay("2026-12-26"), false, "Saturday");
  assert.equal(filingsOpen(nyInstant("2026-12-22", 6 * 60)), true);
  assert.equal(filingsOpen(nyInstant("2026-12-22", 6 * 60 - 1)), false);
  assert.equal(filingsOpen(nyInstant("2026-12-22", 22 * 60 + 14)), true, "one run after the last filings");
  assert.equal(filingsOpen(nyInstant("2026-12-22", 22 * 60 + 15)), false);
});

test("closed sessions and earnings reactions", () => {
  assert.equal(closeMinute("2026-12-24"), 780);
  assert.equal(lastClosedSession(nyInstant("2026-12-24", 779)), "2026-12-23");
  assert.equal(lastClosedSession(nyInstant("2026-12-27", 600)), "2026-12-24");
  assert.equal(earningsReaction("2026-12-24", "after_close"), "2026-12-28");
  assert.equal(earningsReaction("2026-12-24", "before_open"), "2026-12-24");
  assert.equal(earningsReaction("2026-12-24", "unknown"), null);
});

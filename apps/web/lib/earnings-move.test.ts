// Run: node --import tsx --test apps/web/lib/earnings-move.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import type { V2LiveParams } from "../../../packages/engine/src/forecast/earnings-move.ts";
import { nyInstantMs, nyseSessions } from "../../../packages/engine/src/study/abnormal.ts";
import { CALENDAR_FRESH_MS, buildEarningsCard, movePct, optionsAsOfText, quoteSession, releaseFromCalendar, trackMaxOf, whenText, type CalendarCardRow, type CardInputs } from "./earnings-move";

const K = Math.sqrt(2 / Math.PI);
const PARAMS: V2LiveParams = { asOf: "2026-11-29", fitMonth: "2026-11", c: 0.6, w: 0.55, nFit: 8396, qLo: -1.7, qHi: 1.05, qLo50: -0.75, qHi50: 0.45, nResid: 8617 };

/** Closes on every session up to `to`, returns alternating +1% / -1% (every return squared is 1e-4), or of varying size. */
function closes(to: string, vary = false): Array<{ date: string; close: number }> {
  let px = 100;
  return nyseSessions("2026-09-01", to).map((date, i) => {
    const r = 0.01 * (vary ? 1 + (i % 7) / 3 : 1) * (i % 2 ? 1 : -1);
    if (i > 0) px *= 1 + r;
    return { date, close: px };
  });
}

const HISTORY = [0.02, 0.04, 0.06, 0.08, 0.1, 0.03, 0.05, 0.07, 0.09].map((move, i) => ({ eventDate: `${2024 + Math.floor(i / 4)}-${String((i % 4) * 3 + 1).padStart(2, "0")}-15`, move }));

// Sunday 2026-11-29 noon New York; DG-like report Thursday 2026-12-03 before the open.
const NOW = nyInstantMs("2026-11-29", 12 * 60);
const base = (): CardInputs => ({
  ticker: "XYZ",
  nowMs: NOW,
  release: { date: "2026-12-03", time: "before_open", estimated: false },
  // The daily job's stored snapshot of Friday 2026-11-27, an early close: 12:45 New York.
  straddle: { implied: 0.09, expiry: "2026-12-04", strike: 100, callMid: 4.6, putMid: 4.4, spot: 100, session: "2026-11-27", asOf: "2026-11-27T17:45:00.000Z", earningsDate: "2026-12-03", source: "OPRA via Databento" },
  closes: closes("2026-11-27"),
  skipDays: new Set(),
  history: HISTORY,
  params: PARAMS,
});

test("moves read as whole percents, <1% when they round to 0", () => {
  assert.equal(movePct(0.0461), "5%");
  assert.equal(movePct(0.1049), "10%");
  assert.equal(movePct(0.0243), "2%");
  assert.equal(movePct(0.0296), "3%");
  assert.equal(movePct(0.31), "31%");
  assert.equal(movePct(0.0084), "1%");
  assert.equal(movePct(0.005), "1%");
  assert.equal(movePct(0.0049), "<1%");
  assert.equal(movePct(0), "<1%");
});

test("the track ends at a round number above the largest mark", () => {
  assert.equal(trackMaxOf(0.11, 0.08), 0.14);
  assert.equal(trackMaxOf(0.1318, 0.0754), 0.16);
  assert.equal(trackMaxOf(0.31, 0.14), 0.4);
  assert.equal(trackMaxOf(0.01, 0.005), 0.04);
});

test("when the report lands, in words", () => {
  assert.equal(whenText("2026-12-03", "before_open", 4), "Thursday, before the open");
  assert.equal(whenText("2026-11-30", "after_close", 1), "Tomorrow, after the close");
  assert.equal(whenText("2026-11-29", "after_close", 0), "Today, after the close");
  assert.equal(whenText("2026-12-09", "after_close", 10), "Wednesday, Dec 9, after the close");
  assert.equal(whenText("2026-12-03", "unknown", 4), "Thursday, time not confirmed");
});

test("a quote belongs to the session it was taken in, else the one before", () => {
  assert.equal(quoteSession(nyInstantMs("2026-11-29", 12 * 60)), "2026-11-27"); // Sunday
  assert.equal(quoteSession(nyInstantMs("2026-11-30", 8 * 60)), "2026-11-27"); // Monday before the open
  assert.equal(quoteSession(nyInstantMs("2026-11-30", 11 * 60)), "2026-11-30");
  assert.equal(quoteSession(nyInstantMs("2026-11-27", 13 * 60 + 15)), "2026-11-27"); // early close
});

test("the card is Falcon v2 on the live inputs", () => {
  const { card, reason } = buildEarningsCard(base());
  assert.equal(reason, null);
  assert.ok(card);
  // T1: Nov 30, Dec 1, 2, 3, 4. s^2 = 1e-4 (returns to Nov 25, the session before the snapshot; Nov 26 is a holiday).
  assert.equal(card.inputs.t1, 5);
  assert.ok(Math.abs(card.inputs.s2 - 1e-4) < 1e-9);
  assert.equal(card.inputs.s2Returns, 20);
  const e2 = (0.09 / K) ** 2 - 4 * card.inputs.s2;
  const ie = K * Math.sqrt(e2);
  assert.ok(Math.abs(card.traders - ie) < 1e-12);
  // Naive: the median of the last 8 of 9 moves.
  assert.equal(card.inputs.naiveN, 8);
  assert.ok(Math.abs(card.inputs.naive - 0.065) < 1e-12);
  const v2 = 0.55 * 0.6 * ie + 0.45 * 0.065;
  assert.ok(Math.abs(card.expected - v2) < 1e-12);
  assert.ok(Math.abs(card.low - v2 * Math.exp(-1.7)) < 1e-12);
  assert.ok(Math.abs(card.high - v2 * Math.exp(1.05)) < 1e-12);
  // The likely range is the 50% interval.
  assert.ok(Math.abs(card.low50 - v2 * Math.exp(-0.75)) < 1e-12);
  assert.ok(Math.abs(card.high50 - v2 * Math.exp(0.45)) < 1e-12);
  assert.deepEqual([card.inputs.qLo50, card.inputs.qHi50], [-0.75, 0.45]);
  assert.equal(card.when, "Thursday, before the open");
  assert.equal(card.daysAway, 4);
  assert.deepEqual(card.text, { expected: movePct(v2), low: movePct(v2 * Math.exp(-0.75)), high: movePct(v2 * Math.exp(0.45)), traders: movePct(ie), trackMax: "25%", optionsAsOf: "Options as of Nov 27, 12:45 PM ET" });
  assert.equal(card.inputs.fallback, false);
  // The raw inputs, to check by hand: the stored snapshot's time, source, strike and mids.
  assert.equal(card.inputs.optionsAsOf, "2026-11-27T17:45:00.000Z");
  assert.equal(card.inputs.source, "OPRA via Databento");
  assert.deepEqual([card.inputs.strike, card.inputs.callMid, card.inputs.putMid, card.inputs.spot, card.inputs.straddle], [100, 4.6, 4.4, 100, 0.09]);
});

test("E^2 <= 0 falls back to the raw straddle", () => {
  const i = base();
  i.straddle = { ...i.straddle!, implied: 0.01 };
  const { card } = buildEarningsCard(i);
  assert.ok(card);
  assert.equal(card.inputs.fallback, true);
  assert.equal(card.traders, 0.01);
});

test("reaction days and split days are left out of s^2", () => {
  const i = base();
  i.closes = closes("2026-11-27", true);
  i.skipDays = new Set(["2026-11-25", "2026-11-24"]);
  const { card } = buildEarningsCard(i);
  assert.ok(card);
  assert.equal(card.inputs.s2Returns, 20);
  // The same as reading only to Nov 23 (the newest return left), and not the same as reading everything.
  const j = base();
  j.closes = closes("2026-11-23", true);
  assert.ok(Math.abs(buildEarningsCard(j).card!.inputs.s2 - card.inputs.s2) < 1e-15);
  const k = base();
  k.closes = closes("2026-11-27", true);
  assert.notEqual(buildEarningsCard(k).card!.inputs.s2, card.inputs.s2);
});

test("no card unless every input is there", () => {
  const cases: Array<[string, (i: CardInputs) => void]> = [
    ["no upcoming earnings date", (i) => (i.release = null)],
    ["not within 10 trading days", (i) => (i.release = { date: "2026-12-14", time: "after_close", estimated: false })],
    // The 10th session after Sunday 2026-11-29 is Friday 2026-12-11; the Saturday after is out.
    ["not within 10 trading days", (i) => (i.release = { date: "2026-12-12", time: "before_open", estimated: false })],
    ["estimate", (i) => (i.release = { ...i.release!, estimated: true })],
    ["no straddle", (i) => (i.straddle = null)],
    ["does not cover", (i) => (i.straddle = { ...i.straddle!, earningsDate: "2026-12-02" })],
    ["does not cover", (i) => (i.straddle = { ...i.straddle!, expiry: "2026-12-02" })],
    ["no fitted parameters", (i) => (i.params = null)],
    ["daily prices", (i) => (i.closes = i.closes.slice(-10))],
    ["daily prices", (i) => (i.closes = i.closes.filter((c) => c.date < "2026-11-10"))],
    ["past earnings reactions", (i) => (i.history = HISTORY.slice(0, 3))],
    ["reaction session has started", (i) => (i.nowMs = nyInstantMs("2026-12-03", 10 * 60))],
  ];
  for (const [why, edit] of cases) {
    const i = base();
    edit(i);
    const r = buildEarningsCard(i);
    assert.equal(r.card, null, why);
    assert.ok(r.reason?.includes(why), `${why}: ${r.reason}`);
  }
});

test("an after-close report today still shows until the next session opens", () => {
  const i = base();
  i.nowMs = nyInstantMs("2026-12-02", 17 * 60);
  i.release = { date: "2026-12-02", time: "after_close", estimated: false };
  i.straddle = { ...i.straddle!, earningsDate: "2026-12-02", session: "2026-12-02" };
  i.closes = closes("2026-12-02");
  const { card } = buildEarningsCard(i);
  assert.ok(card);
  assert.equal(card.when, "Today, after the close");
  assert.equal(card.inputs.t1, 2);
});

test("the window is 10 trading days: a report on the 10th session after today shows", () => {
  const i = base();
  i.release = { date: "2026-12-11", time: "before_open", estimated: false };
  i.straddle = { ...i.straddle!, earningsDate: "2026-12-11", expiry: "2026-12-11" };
  const { card, reason } = buildEarningsCard(i);
  assert.equal(reason, null);
  assert.equal(card!.daysAway, 12);
});

test("the stored T1 is used when given; the options time reads in New York", () => {
  const i = base();
  i.straddle = { ...i.straddle!, t1: 4 };
  assert.equal(buildEarningsCard(i).card!.inputs.t1, 4, "the job's stored T1, not recounted");
  assert.equal(optionsAsOfText("2026-11-25T20:45:00.000Z"), "Options as of Nov 25, 3:45 PM ET");
  assert.equal(optionsAsOfText("not a time"), "");
});

test("the next report from the earnings calendar: the latest fetch only, fresh, from today on; estimates and disputes hidden", () => {
  const row = (d: string, extra: Partial<CalendarCardRow> = {}): CalendarCardRow => ({ report_date: d, report_time: "before_open", status: "confirmed", conflict: false, source: "yahoo", fetched_at: "2026-11-29T12:30:00.000Z", ...extra });
  assert.deepEqual(releaseFromCalendar([row("2026-11-24"), row("2026-12-03")], NOW), { date: "2026-12-03", time: "before_open", estimated: false, conflict: false, source: "yahoo" });
  // A moved date: the older fetch's row is skipped.
  assert.equal(releaseFromCalendar([row("2026-12-03", { fetched_at: "2026-11-27T12:30:00.000Z" }), row("2026-12-10")], NOW)!.date, "2026-12-10");
  // Nothing current: null (the caller asks Yahoo).
  assert.equal(releaseFromCalendar([], NOW), null);
  assert.equal(releaseFromCalendar([row("2026-12-03", { fetched_at: new Date(NOW - CALENDAR_FRESH_MS - 1).toISOString() })], NOW), null);
  assert.equal(releaseFromCalendar([row("2026-11-24")], NOW), null);
  const est = releaseFromCalendar([row("2026-12-03", { status: "estimated", report_time: "unknown" })], NOW)!;
  assert.deepEqual([est.estimated, est.time], [true, "unknown"]);
  assert.equal(buildEarningsCard({ ...base(), release: est }).reason, "the earnings date is an estimate");
  const disputed = releaseFromCalendar([row("2026-12-03", { conflict: true })], NOW)!;
  assert.equal(buildEarningsCard({ ...base(), release: disputed }).reason, "sources disagree on the earnings date");
  // Confirmed and undisputed: the card.
  assert.ok(buildEarningsCard({ ...base(), release: releaseFromCalendar([row("2026-12-03")], NOW) }).card);
});

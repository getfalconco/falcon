import assert from "node:assert/strict";
import test from "node:test";
import { SOURCES, activeMinutes, describeRule, evaluate, finraDue, finraSettlements, sessionCloseMs, sessionDue, snapshotSessionOf, type Rule, type SourceId } from "./rules.ts";

const rule = (id: SourceId): Rule => SOURCES.find((s) => s.id === id)!.rule;
const at = (s: string) => Date.parse(s);
const MIN = 60_000;
const level = (id: SourceId, latest: Parameters<typeof evaluate>[1], now: string) => evaluate(rule(id), latest, at(now)).level;

// 2026-12-07 is a Monday; 2026-12-05/06 the weekend; 2026-11-26 Thanksgiving; 2026-11-27 an early close.

test("every source has its own rule, cadence and thresholds, written without dashes", () => {
  assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length);
  for (const s of SOURCES) {
    assert.ok(s.cadence && s.table && s.label, s.id);
    assert.doesNotMatch(`${s.label} ${s.cadence} ${describeRule(s.rule)}`, /[–—]/, s.id);
  }
});

test("news: weekday thresholds on trading days", () => {
  const now = "2026-12-07T15:00:00Z";
  assert.equal(level("news", { at: at(now) - 10 * MIN }, now), "ok");
  assert.equal(level("news", { at: at(now) - 30 * MIN }, now), "warn");
  assert.equal(level("news", { at: at(now) - 90 * MIN }, now), "red");
  assert.equal(level("news", { at: null }, now), "red");
});

test("news: quieter thresholds on weekends and NYSE holidays", () => {
  const sat = "2026-12-05T15:00:00Z";
  assert.equal(level("news", { at: at(sat) - 30 * MIN }, sat), "ok");
  assert.equal(level("news", { at: at(sat) - 90 * MIN }, sat), "warn");
  assert.equal(level("news", { at: at(sat) - 200 * MIN }, sat), "red");
  const thanksgiving = "2026-11-26T17:00:00Z";
  assert.equal(level("news", { at: at(thanksgiving) - 45 * MIN }, thanksgiving), "ok");
  assert.match(evaluate(rule("news"), { at: at(thanksgiving) - 45 * MIN }, at(thanksgiving)).reason, /market closed/);
});

test("filings: only EDGAR's busy hours on session days count", () => {
  // Monday 07:30 ET, the last filing Friday 21:00 ET: 30 busy minutes, not 58 hours.
  assert.equal(activeMinutes(at("2026-12-05T02:00:00Z"), at("2026-12-07T12:30:00Z"), 7 * 60, 18 * 60), 30);
  assert.equal(level("filings", { at: at("2026-12-05T02:00:00Z") }, "2026-12-07T12:30:00Z"), "ok");
  // Saturday noon after a Friday 17:30 ET filing: 30 minutes.
  assert.equal(level("filings", { at: at("2026-12-04T22:30:00Z") }, "2026-12-05T17:00:00Z"), "ok");
  // A weekday: 09:00 to 11:00 ET is amber, 09:00 to 14:00 ET red.
  assert.equal(level("filings", { at: at("2026-12-07T14:00:00Z") }, "2026-12-07T16:00:00Z"), "warn");
  assert.equal(level("filings", { at: at("2026-12-07T14:00:00Z") }, "2026-12-07T19:00:00Z"), "red");
});

test("classification, AIS: fixed cadences", () => {
  const now = "2026-12-07T12:20:00Z";
  assert.equal(level("classify", { at: at("2026-12-07T12:07:00Z") }, now), "ok");
  assert.equal(level("classify", { at: at("2026-12-07T11:32:00Z") }, now), "warn");
  assert.equal(level("classify", { at: at("2026-12-07T10:52:00Z") }, now), "red");
  assert.equal(level("ais", { at: at("2026-12-07T11:23:00Z") }, now), "ok");
  assert.equal(level("ais", { at: at("2026-12-07T10:23:00Z") }, now), "warn");
  assert.equal(level("ais", { at: at("2026-12-07T08:23:00Z") }, now), "red");
});

test("options: the latest session, counted on NYSE sessions only", () => {
  // Monday 07:00 ET: Friday's session is due; Thursday's is late, Wednesday's missing.
  const mon = "2026-12-07T12:00:00Z";
  assert.equal(level("options", { day: "2026-12-04" }, mon), "ok");
  assert.equal(level("options", { day: "2026-12-03" }, mon), "warn");
  assert.equal(level("options", { day: "2026-12-02" }, mon), "red");
  // Saturday morning: Friday's snapshot is not due yet, so Thursday's is fine.
  assert.equal(level("options", { day: "2026-12-03" }, "2026-12-05T10:00:00Z"), "ok");
  // Over Thanksgiving, Wednesday's session stays the latest due until Friday's is.
  assert.equal(sessionDue(at("2026-11-27T12:00:00Z"), 30), "2026-11-25");
  assert.equal(level("options", { day: "2026-11-25" }, "2026-11-27T12:00:00Z"), "ok");
  assert.equal(level("options", { day: null }, mon), "red");
});

test("session closes: 16:00 ET, 13:00 on early-close days", () => {
  assert.equal(new Date(sessionCloseMs("2026-12-04")).toISOString(), "2026-12-04T21:00:00.000Z");
  assert.equal(new Date(sessionCloseMs("2026-11-27")).toISOString(), "2026-11-27T18:00:00.000Z");
  assert.equal(new Date(sessionCloseMs("2026-07-01")).toISOString(), "2026-07-01T20:00:00.000Z");
});

test("prices: stored overnight, red after two days", () => {
  assert.equal(level("prices", { day: "2026-12-04" }, "2026-12-07T12:00:00Z"), "ok");
  // Tuesday 18:00 UTC: Monday's bars are due (close + 20 h), not yet red.
  assert.equal(level("prices", { day: "2026-12-04" }, "2026-12-08T18:00:00Z"), "warn");
  assert.equal(level("prices", { day: "2026-12-04" }, "2026-12-09T22:00:00Z"), "red");
});

test("earnings lock: sessions behind count only while reports are due", () => {
  const now = "2026-12-10T12:00:00Z"; // Thursday; Tuesday's session is due (close + 30 h)
  assert.equal(level("earnings_lock", { day: "2026-12-07", idle: false }, now), "ok");
  assert.equal(level("earnings_lock", { day: "2026-12-04", idle: false }, now), "warn");
  assert.equal(level("earnings_lock", { day: "2026-12-02", idle: false }, now), "red");
  assert.equal(level("earnings_lock", { day: "2026-12-02", idle: true }, now), "ok");
  assert.equal(snapshotSessionOf("2026-12-07", "before_open"), "2026-12-04");
  assert.equal(snapshotSessionOf("2026-12-03", "after_close"), "2026-12-03");
  assert.equal(snapshotSessionOf("2026-11-27", "before_open"), "2026-11-25");
});

test("TSA: published on weekdays, so Thursday's day is current until Monday", () => {
  assert.equal(level("tsa", { day: "2026-12-03" }, "2026-12-05T20:00:00Z"), "ok");
  assert.equal(level("tsa", { day: "2026-12-03" }, "2026-12-07T12:00:00Z"), "ok");
  assert.equal(level("tsa", { day: "2026-12-03" }, "2026-12-08T01:00:00Z"), "warn");
  assert.equal(level("tsa", { day: "2026-12-03" }, "2026-12-09T01:00:00Z"), "red");
  // Midweek: Tuesday's number is due Wednesday.
  assert.equal(level("tsa", { day: "2026-12-07" }, "2026-12-09T20:00:00Z"), "ok");
  assert.equal(level("tsa", { day: "2026-12-07" }, "2026-12-10T12:00:00Z"), "warn");
});

test("Wikimedia and EIA: yesterday by the day's refresh", () => {
  assert.equal(level("wikimedia", { day: "2026-12-06" }, "2026-12-07T12:00:00Z"), "ok");
  assert.equal(level("wikimedia", { day: "2026-12-05" }, "2026-12-07T12:00:00Z"), "ok");
  assert.equal(level("wikimedia", { day: "2026-12-05" }, "2026-12-07T18:00:00Z"), "warn");
  assert.equal(level("wikimedia", { day: "2026-12-04" }, "2026-12-07T18:00:00Z"), "red");
  assert.equal(level("eia_daily", { day: "2026-12-06" }, "2026-12-07T12:20:00Z"), "ok");
  assert.equal(level("eia_daily", { day: "2026-12-05" }, "2026-12-07T23:00:00Z"), "warn");
  assert.equal(level("eia_hourly", { at: at("2026-12-07T08:00:00Z") }, "2026-12-07T12:20:00Z"), "ok");
  assert.equal(level("eia_hourly", { at: at("2026-12-07T02:00:00Z") }, "2026-12-07T12:20:00Z"), "warn");
});

test("PortWatch: 5 to 9 days behind is normal", () => {
  assert.equal(level("portwatch", { day: "2026-11-29" }, "2026-12-07T12:00:00Z"), "ok");
  assert.equal(level("portwatch", { day: "2026-11-29" }, "2026-12-09T12:00:00Z"), "ok");
  assert.equal(level("portwatch", { day: "2026-11-29" }, "2026-12-11T12:00:00Z"), "warn");
  assert.equal(level("portwatch", { day: "2026-11-29" }, "2026-12-16T12:00:00Z"), "red");
});

test("FINRA: settlements on the 15th and month end, a business day earlier", () => {
  assert.deepEqual(finraSettlements(2026, 11), ["2026-11-13", "2026-11-30"]);
  assert.deepEqual(finraSettlements(2026, 12), ["2026-12-15", "2026-12-31"]);
  assert.deepEqual(finraSettlements(2027, 1), ["2027-01-15", "2027-01-29"]);
  assert.equal(finraDue(at("2026-12-07T12:00:00Z"), 15), "2026-11-13");
  assert.equal(level("finra", { day: "2026-11-13" }, "2026-12-07T12:00:00Z"), "ok");
  assert.equal(level("finra", { day: "2026-11-13" }, "2026-12-16T12:00:00Z"), "warn");
  assert.equal(level("finra", { day: "2026-11-13" }, "2026-12-20T12:00:00Z"), "red");
  assert.equal(level("finra", { day: "2026-11-30" }, "2026-12-20T12:00:00Z"), "ok");
});

test("calendar and earnings calendar", () => {
  assert.equal(level("calendar", { at: at("2026-12-07T10:15:00Z") }, "2026-12-07T12:20:00Z"), "ok");
  assert.equal(level("calendar", { at: at("2026-12-06T10:15:00Z") }, "2026-12-07T13:00:00Z"), "warn");
  assert.equal(level("calendar", { at: at("2026-12-05T10:15:00Z") }, "2026-12-07T13:00:00Z"), "red");
  // The earnings calendar is judged by the session its last write covers (with each options snapshot).
  assert.equal(level("earnings_calendar", { day: "2026-12-04" }, "2026-12-07T12:00:00Z"), "ok");
});

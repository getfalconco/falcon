// Run: node --import tsx --test apps/web/lib/stock/chart.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activityMarkers,
  calendarReactDay,
  earningsEvents,
  earningsLabel,
  filingLabel,
  formatCap,
  formatPrice,
  formatTick,
  isEarningsFiling,
  mergeActivity,
  niceTicks,
  otherEvents,
  placeMarkerLabels,
  rangeFrom,
  reactionDay,
  sessionIndex,
  sharesToday,
  sourceInitials,
  type ActivityEvent,
  type ChartPoint,
} from "./chart";

/** Weekday sessions from `start`, `n` of them. */
function sessions(start: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const pts = (dates: string[], close: (i: number) => number): ChartPoint[] => dates.map((d, i) => [d, close(i)]);

test("reaction day: after the 16:00 New York close it is the next day", () => {
  assert.equal(reactionDay("2026-11-18T21:20:44Z"), "2026-11-19"); // 16:20 EST
  assert.equal(reactionDay("2026-11-18T20:59:00Z"), "2026-11-18"); // 15:59 EST
  assert.equal(reactionDay("2026-07-30T19:30:00Z"), "2026-07-30"); // 15:30 EDT
  assert.equal(reactionDay("2026-07-30T20:30:00Z"), "2026-07-31"); // 16:30 EDT
  assert.equal(reactionDay("not a time"), null);
  assert.equal(calendarReactDay("2026-11-18", "after_close"), "2026-11-19");
  assert.equal(calendarReactDay("2026-11-18", "before_open"), "2026-11-18");
});

test("session index snaps weekends and holidays forward", () => {
  const dates = ["2026-11-20", "2026-11-23", "2026-11-24"];
  assert.equal(sessionIndex(dates, "2026-11-21"), 1);
  assert.equal(sessionIndex(dates, "2026-11-20"), 0);
  assert.equal(sessionIndex(dates, "2026-11-25"), -1);
  assert.equal(sessionIndex(dates, "2020-01-01"), 0);
});

test("earnings: one event per report across stores, upcoming dates dropped", () => {
  const dates = sessions("2026-08-03", 80);
  const events = earningsEvents(dates, [
    { reactDay: "2026-08-27", reportDay: "2026-08-26", title: "historical 8-K" },
    { reactDay: "2026-08-27", reportDay: "2026-08-26", title: "calendar" },
    { reactDay: "2026-08-28", reportDay: "2026-08-27", title: "news recap" },
    { reactDay: "2026-11-19", reportDay: "2026-11-18", title: "Q3 8-K" },
    { reactDay: "2027-02-25", reportDay: "2027-02-24", title: "upcoming" },
  ]);
  assert.deepEqual(
    events.map((e) => [e.date, e.label, e.title]),
    [
      ["2026-08-27", "AUG EARNINGS", "historical 8-K"],
      ["2026-11-19", "NOV EARNINGS", "Q3 8-K"],
    ],
  );
  assert.equal(earningsLabel("2026-02-25"), "FEB EARNINGS");
});

test("filings: notable forms and 8-K items get labels, routine ones none", () => {
  assert.equal(filingLabel("8-K", ["2.02", "9.01"]), null);
  assert.equal(filingLabel("8-K", ["7.01", "8.01"]), null);
  assert.equal(filingLabel("8-K", ["5.02", "9.01"]), "LEADERSHIP");
  assert.equal(filingLabel("8-K", ["5.02", "4.02"]), "RESTATEMENT");
  assert.equal(filingLabel("8-K", ["1.01", "2.03"]), "AGREEMENT");
  assert.equal(filingLabel("SCHEDULE 13D", []), "13D");
  assert.equal(filingLabel("SCHEDULE 13D/A", []), null);
  assert.equal(filingLabel("424B5", []), "OFFERING");
  assert.equal(filingLabel("424B3", []), null);
  assert.equal(filingLabel("S-1/A", []), null);
  assert.equal(filingLabel("425", []), "MERGER");
  assert.equal(filingLabel("6-K", []), null);
  assert.ok(isEarningsFiling("8-K", ["2.02", "9.01"]));
  assert.ok(!isEarningsFiling("8-K/A", ["2.02"]));
});

test("other events: repeats of a label fold, filings win the same session", () => {
  const dates = sessions("2026-12-01", 10); // Dec 1 .. Dec 14
  const out = otherEvents(dates, [
    { reactDay: "2026-12-05", kind: "news", label: "LEGAL", title: "story 1" }, // Saturday -> Monday Dec 7
    { reactDay: "2026-12-07", kind: "news", label: "LEGAL", title: "story 2" },
    { reactDay: "2026-12-09", kind: "news", label: "LEGAL", title: "story 3" },
    { reactDay: "2026-12-14", kind: "news", label: "LEGAL", title: "story 4" },
    { reactDay: "2026-12-10", kind: "news", label: "LEADERSHIP", title: "news" },
    { reactDay: "2026-12-10", kind: "filing", label: "LEADERSHIP", title: "8-K 5.02" },
    { reactDay: "2027-01-05", kind: "filing", label: "13D", title: "future" },
  ]);
  assert.deepEqual(
    out.map((e) => [e.date, e.label, e.title]),
    [
      ["2026-12-07", "LEGAL", "story 1"],
      ["2026-12-10", "LEADERSHIP", "8-K 5.02"],
      ["2026-12-14", "LEGAL", "story 4"],
    ],
  );
});

test("activity merges in date order, earnings first on a shared session", () => {
  const a: ActivityEvent = { date: "2026-11-19", kind: "news", label: "GUIDANCE", title: "" };
  const b: ActivityEvent = { date: "2026-11-19", kind: "earnings", label: "NOV EARNINGS", title: "" };
  const c: ActivityEvent = { date: "2026-11-12", kind: "filing", label: "LEADERSHIP", title: "" };
  assert.deepEqual(mergeActivity([a], [b, c]).map((e) => e.label), ["LEADERSHIP", "NOV EARNINGS", "GUIDANCE"]);
});

test("markers: one per session in view, every event of the session kept", () => {
  const dates = sessions("2026-01-05", 30);
  const points = pts(dates, (i) => 100 + i);
  const ev = (i: number, label: string, kind: ActivityEvent["kind"] = "earnings"): ActivityEvent => ({ date: dates[i]!, kind, label, title: label });
  const events = [ev(3, "A"), ev(12, "B"), ev(12, "X", "news"), ev(20, "C")];

  assert.deepEqual(
    activityMarkers(points, events).map((m) => [m.i, m.label, m.events.length]),
    [
      [3, "A", 1],
      [12, "B", 2],
      [20, "C", 1],
    ],
  );
  // A range from 15: only C is in view, nothing is carried in from the left.
  assert.deepEqual(activityMarkers(points, events, 15, 29).map((m) => m.i), [20]);
  // A range ending at 19 drops C.
  assert.deepEqual(activityMarkers(points, events, 0, 19).map((m) => m.i), [3, 12]);

  // Events off the session grid or past the end are ignored.
  assert.equal(activityMarkers(points, [{ date: "2026-01-10", kind: "news", label: "Z", title: "" }]).length, 0);
  assert.deepEqual(activityMarkers([], events), []);
});

test("marker labels: no overlaps, earnings first, shortened before dropped, kept inside the plot", () => {
  const w = (t: string) => t.length * 6;
  const placed = placeMarkerLabels(
    [
      { x: 2, label: "OFFERING", kind: "filing" },
      { x: 200, label: "LEADERSHIP", kind: "news" },
      { x: 230, label: "NOV EARNINGS", kind: "earnings" },
      { x: 300, label: "LEGAL", kind: "news" },
      { x: 398, label: "AGREEMENT", kind: "filing" },
    ],
    0,
    400,
    w,
  );
  // Pinned to the left edge.
  assert.deepEqual(placed[0], { text: "OFFERING", x0: 0, x1: 48 });
  // Earnings placed first at full length; the LEADERSHIP label beside it has no room.
  assert.deepEqual(placed[2], { text: "NOV EARNINGS", x0: 194, x1: 266 });
  assert.equal(placed[1], null);
  assert.equal(placed[3]?.text, "LEGAL");
  // Pinned to the right edge.
  assert.deepEqual(placed[4], { text: "AGREEMENT", x0: 346, x1: 400 });

  // Two earnings close together: the second shortens to fit.
  const pair = placeMarkerLabels(
    [
      { x: 100, label: "AUG EARNINGS", kind: "earnings" },
      { x: 170, label: "NOV EARNINGS", kind: "earnings" },
    ],
    0,
    400,
    w,
  );
  assert.deepEqual(pair.map((p) => p?.text), ["AUG EARNINGS", "EARNINGS"]);
});

test("source initials", () => {
  assert.equal(sourceInitials("Yahoo"), "Y");
  assert.equal(sourceInitials("SeekingAlpha"), "SA");
  assert.equal(sourceInitials("Benzinga"), "BZ");
  assert.equal(sourceInitials("Wall Street Journal"), "WS");
  assert.equal(sourceInitials("MarketBeat"), "MB");
  assert.equal(sourceInitials("zacks"), "Z");
});

test("market cap shares follow later splits", () => {
  assert.equal(sharesToday(1_000, "2026-05-01", [{ date: "2026-06-10", ratio: 10 }, { date: "2026-01-01", ratio: 4 }]), 10_000);
  assert.equal(sharesToday(1_000, "2026-07-01", [{ date: "2026-06-10", ratio: 10 }]), 1_000);
});

test("ranges, ticks and numbers", () => {
  assert.equal(rangeFrom("1Y", "2026-12-11"), "2025-12-12");
  assert.equal(rangeFrom("1M", "2026-03-31"), "2026-03-01");
  assert.equal(rangeFrom("All", "2026-12-11"), null);

  const t = niceTicks(103, 248, 6);
  assert.deepEqual(t.ticks, [100, 150, 200, 250]);
  assert.equal(t.step, 50);
  const flat = niceTicks(10, 10);
  assert.ok(flat.lo < 10 && flat.hi > 10);

  assert.equal(formatPrice(182.4), "$182.40");
  assert.equal(formatPrice(0.1234), "$0.1234");
  assert.equal(formatCap(4.21e12), "$4.21T");
  assert.equal(formatCap(92e9), "$92.0B");
  assert.equal(formatCap(812e6), "$812M");
  assert.equal(formatTick(150, 50, false), "$150");
  assert.equal(formatTick(7.5, 2.5, false), "$7.5");
  assert.equal(formatTick(0.25, 0.05, false), "$0.25");
  assert.equal(formatTick(3e12, 5e11, true), "$3.0T");
  assert.equal(formatTick(90e9, 5e9, true), "$90B");
});

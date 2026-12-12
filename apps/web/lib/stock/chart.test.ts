// Run: node --import tsx --test apps/web/lib/stock/chart.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activitySteps,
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
  rangeFrom,
  roundedPath,
  reactionDay,
  sessionIndex,
  sharesToday,
  sourceInitials,
  stepRuns,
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

test("steps: held at the event close until the next event, carried into the range", () => {
  const dates = sessions("2026-01-05", 30);
  const points = pts(dates, (i) => 100 + i);
  const ev = (i: number, label: string, kind: ActivityEvent["kind"] = "earnings"): ActivityEvent => ({ date: dates[i]!, kind, label, title: label });
  const events = [ev(3, "A"), ev(12, "B"), ev(12, "X", "news"), ev(20, "C")];

  const all = activitySteps(points, events);
  assert.deepEqual(
    all.map((s) => [s.from, s.to, s.level, s.label, s.events.length, s.carried]),
    [
      [3, 12, 103, "A", 1, false],
      [12, 20, 112, "B", 2, false],
      [20, 29, 120, "C", 1, false],
    ],
  );

  // A range starting at 15: B is carried in from the left edge, A is gone.
  const view = activitySteps(points, events, 15, 29);
  assert.deepEqual(
    view.map((s) => [s.from, s.to, s.level, s.label, s.carried]),
    [
      [15, 20, 112, "B", true],
      [20, 29, 120, "C", false],
    ],
  );

  // Events off the session grid or past the end are ignored.
  assert.equal(activitySteps(points, [{ date: "2026-01-10", kind: "news", label: "Z", title: "" }]).length, 0);
  assert.deepEqual(activitySteps([], events), []);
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

test("rounded steps: corners eased, clamped on short steps, straight runs kept straight", () => {
  // One step up: corner at (10,0) and (10,-20), radius 5.
  assert.equal(roundedPath([[0, 0], [10, 0], [10, -20], [30, -20]], 5), "M0,0L5,0Q10,0 10,-5L10,-15Q10,-20 15,-20L30,-20");
  // A 4px rise: the radius is clamped to 2 so the corners meet, never overshoot.
  assert.equal(roundedPath([[0, 0], [10, 0], [10, -4], [30, -4]], 5), "M0,0L8,0Q10,0 10,-2L10,-2Q10,-4 12,-4L30,-4");
  // Same level twice: one straight line.
  assert.equal(roundedPath([[0, 5], [10, 5], [10, 5], [20, 5]], 5), "M0,5L20,5");
  assert.equal(roundedPath([], 5), "");
  const runs = stepRuns(
    [
      { from: 0, to: 2, level: 1 },
      { from: 2, to: 4, level: 2 },
      { from: 6, to: 8, level: 3 },
    ],
    (i) => i * 10,
    (v) => 100 - v * 10,
  );
  assert.deepEqual(runs, [
    [[0, 90], [20, 90], [20, 80], [40, 80]],
    [[60, 70], [80, 70]],
  ]);
});

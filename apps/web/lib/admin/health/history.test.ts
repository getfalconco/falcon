import assert from "node:assert/strict";
import test from "node:test";
import { cronSlots, dateHistory, dayStartMs, historyDays, hourlyCounts, jobHistory, timestampHistory, todayOnly, type HourBucket } from "./history.ts";
import { SOURCES, type Rule } from "./rules.ts";
import { JOBS, cronMatches, type RunInfo } from "./schedule.ts";

const HOUR = 3_600_000;
const MIN = 60_000;
const rule = (id: string): Rule => SOURCES.find((s) => s.id === id)!.rule;
const job = (id: string) => JOBS.find((j) => j.id === id)!;

// 2026-12-08 is a Tuesday (an NYSE session).
const NOW = Date.parse("2026-12-08T17:00:00Z");

test("historyDays: 30 New York dates ending today", () => {
  const days = historyDays(NOW);
  assert.equal(days.length, 30);
  assert.equal(days[29], "2026-12-08");
  assert.equal(days[0], "2026-11-09");
});

function everyMinute(fromMs: number, toMs: number, skip: (t: number) => boolean = () => false): HourBucket[] {
  const out = new Map<number, HourBucket>();
  for (let t = fromMs; t < toMs; t += 5 * MIN) {
    if (skip(t)) continue;
    const h = Math.floor(t / HOUR) * HOUR;
    const b = out.get(h);
    if (b) {
      b.n++;
      b.lastMs = t;
      b.valueMs = t;
    } else out.set(h, { hourMs: h, n: 1, firstMs: t, lastMs: t, valueMs: t });
  }
  return [...out.values()];
}

test("timestampHistory: steady rows are healthy, a two hour hole turns red, days before the first row have no data", () => {
  const days = historyDays(NOW, 3);
  const start = dayStartMs(days[1]!);
  const holeFrom = Date.parse("2026-12-08T14:00:00Z");
  const buckets = everyMinute(start, NOW, (t) => t >= holeFrom && t < holeFrom + 2 * HOUR);
  const out = timestampHistory(rule("news"), buckets, NOW, days);
  assert.equal(out[0]!.ok + out[0]!.warn + out[0]!.red, 0);
  assert.equal(out[0]!.note, "No data yet");
  assert.equal(out[1]!.red + out[1]!.warn, 0);
  assert.ok(out[1]!.ok >= 23);
  assert.ok(out[2]!.red >= 1, "the hole is red");
});

test("dateHistory: a missing session shows once it is overdue", () => {
  const days = historyDays(NOW, 5);
  const arrivals = ["2026-12-01", "2026-12-02", "2026-12-03"].map((day) => ({ day, n: 1, arrivalMs: Date.parse(`${day}T23:00:00Z`) }));
  const out = dateHistory(rule("prices"), arrivals, NOW, days);
  // 2026-12-04 (Friday) never arrives: amber 20 h after its close, red after 48 h.
  const last = out[out.length - 1]!;
  assert.ok(last.red > 0);
  assert.equal(out[0]!.red, 0);
});

test("todayOnly: earlier days say the history is not recorded", () => {
  const out = todayOnly("warn", NOW, historyDays(NOW, 3));
  assert.equal(out[2]!.warn, 1);
  assert.equal(out[0]!.note, "History not recorded");
});

test("cronSlots agrees with cronMatches", () => {
  const from = Date.parse("2026-12-07T00:00:00Z");
  const to = from + 2 * 86_400_000;
  for (const j of JOBS.filter((x) => x.crons.length)) {
    const fast = cronSlots(j.crons, from, to);
    const slow: number[] = [];
    for (let t = from; t < to; t += MIN) if (j.crons.some((c) => cronMatches(c, t))) slow.push(t);
    assert.deepEqual(fast, slow, j.id);
  }
});

const run = (id: number, created: string, conclusion: string | null = "success", minutes = 2): RunInfo => ({
  id,
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  event: "workflow_dispatch",
  createdAt: created,
  startedAt: created,
  updatedAt: new Date(Date.parse(created) + minutes * MIN).toISOString(),
  url: "",
  runNumber: id,
});

test("jobHistory: runs count by result, a missed slot is amber, failures become events, nothing before the first run", () => {
  const days = historyDays(NOW, 3);
  const runs = [run(1, "2026-12-07T10:23:30Z"), run(2, "2026-12-07T11:23:30Z", "failure"), run(3, "2026-12-07T13:24:00Z")];
  const out = jobHistory(job("chokepoint-ais"), runs, null, Date.parse("2026-12-07T14:00:00Z"), days);
  const d = out.find((x) => x.day === "2026-12-07")!;
  assert.equal(d.ok, 2);
  assert.equal(d.red, 1);
  assert.equal(d.warn, 1, "12:23 had no run");
  assert.ok(d.events.some((e) => e.type === "incident"));
  assert.equal(out[0]!.note, "No runs yet");
});

test("jobHistory: the Ticker is judged per hour on whether a run was going", () => {
  const days = historyDays(NOW, 1);
  const start = dayStartMs(days[0]!);
  const runs = [run(1, new Date(start + 30 * MIN).toISOString(), "success", 300), run(2, new Date(start + 7 * HOUR).toISOString(), null)];
  const out = jobHistory(job("ticker"), runs, null, NOW, days);
  assert.ok(out[0]!.red >= 1, "the gap between the two runs");
  assert.ok(out[0]!.ok >= 10);
});

test("hourlyCounts: the last 24 hours, zeros for empty hours", () => {
  const h = Math.floor(NOW / HOUR) * HOUR;
  const out = hourlyCounts([{ hourMs: h, n: 5, firstMs: h, lastMs: h, valueMs: h }], NOW);
  assert.equal(out.length, 24);
  assert.equal(out[23], 5);
  assert.equal(out[0], 0);
});

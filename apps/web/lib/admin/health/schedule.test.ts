import assert from "node:assert/strict";
import test from "node:test";
import { CATCH_UP, TABLE, catchUpDue, cronMatches as tickerCronMatches, gateDecision, lastSlots } from "../../../../../.github/scripts/ticker.mjs";
import { JOBS, TICKER_TABLE, cronMatches, jobVerdict, nextCronMs, nextRunMs, slotsBetween, type RunInfo } from "./schedule.ts";
import { digestRuns, liveTicker } from "./github.ts";

const at = (s: string) => Date.parse(s);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const job = (id: string) => JOBS.find((j) => j.id === id)!;
const run = (over: Partial<RunInfo>): RunInfo => ({
  id: 1,
  status: "completed",
  conclusion: "success",
  event: "workflow_dispatch",
  createdAt: "2026-12-07T12:07:00Z",
  startedAt: "2026-12-07T12:07:00Z",
  updatedAt: "2026-12-07T12:08:00Z",
  url: "https://github.com/getfalconco/falcon/actions/runs/1",
  runNumber: 1,
  ...over,
});

test("the job table is the Ticker's own table", () => {
  assert.deepEqual(TICKER_TABLE, TABLE);
  for (let m = at("2026-12-01T00:00:00Z"); m < at("2026-12-03T00:00:00Z"); m += 7 * 60_000) {
    for (const { cron } of TICKER_TABLE) assert.equal(cronMatches(cron, m), tickerCronMatches(cron, m), `${cron} ${iso(m)}`);
  }
});

test("next run from the Ticker's schedule", () => {
  assert.equal(iso(nextCronMs(job("news-classify").crons, at("2026-12-07T12:23:30Z"))), "2026-12-07T12:37:00.000Z");
  assert.equal(iso(nextCronMs(job("chokepoint-ais").crons, at("2026-12-07T12:23:00Z"))), "2026-12-07T13:23:00.000Z");
  // Options: Friday 22:03, then Saturday 01:30 and 05:30, then Monday 12:30.
  assert.equal(iso(nextCronMs(job("options-daily").crons, at("2026-12-04T23:00:00Z"))), "2026-12-05T01:30:00.000Z");
  assert.equal(iso(nextCronMs(job("options-daily").crons, at("2026-12-05T06:00:00Z"))), "2026-12-07T12:30:00.000Z");
  assert.equal(iso(nextCronMs(job("short-interest").crons, at("2026-12-14T00:00:00Z"))), "2026-12-24T11:30:00.000Z");
  assert.equal(nextCronMs(job("deploy-web").crons, at("2026-12-07T12:00:00Z")), null);
});

test("a running Ticker's next run is its successor; a stopped one waits for its cron", () => {
  const ticker = job("ticker");
  assert.equal(iso(nextRunMs(ticker, run({ status: "in_progress", conclusion: null, startedAt: "2026-12-07T09:41:00Z" }), at("2026-12-07T12:00:00Z"))), "2026-12-07T15:21:00.000Z");
  assert.equal(iso(nextRunMs(ticker, run({ conclusion: "failure" }), at("2026-12-07T12:23:00Z"))), "2026-12-07T12:41:00.000Z");
});

test("the Ticker is red whenever no run of it is going", () => {
  const ticker = job("ticker");
  const now = at("2026-12-07T12:23:00Z");
  assert.equal(jobVerdict(ticker, run({ status: "in_progress", conclusion: null }), now).level, "ok");
  assert.equal(jobVerdict(ticker, run({ conclusion: "failure", updatedAt: "2026-12-07T11:46:00Z" }), now).level, "red");
  assert.equal(jobVerdict(ticker, run({ conclusion: "success", updatedAt: "2026-12-07T12:20:00Z" }), now).level, "ok");
  assert.equal(jobVerdict(ticker, run({ conclusion: "success", updatedAt: "2026-12-07T11:20:00Z" }), now).level, "red");
});

test("missed scheduled runs: amber at one, red at three", () => {
  const now = at("2026-12-07T12:23:00Z");
  const classify = job("news-classify");
  assert.equal(jobVerdict(classify, run({ createdAt: "2026-12-07T12:07:10Z" }), now).level, "ok");
  assert.equal(jobVerdict(classify, run({ createdAt: "2026-12-07T11:52:10Z" }), now).level, "warn");
  assert.equal(jobVerdict(classify, run({ createdAt: "2026-12-07T11:32:12Z" }), now).level, "red");
  assert.equal(jobVerdict(job("chokepoint-ais"), run({ createdAt: "2026-12-07T10:23:40Z" }), now).level, "warn");
  assert.equal(jobVerdict(classify, run({ conclusion: "failure" }), now).level, "red");
  assert.equal(jobVerdict(classify, run({ conclusion: "cancelled" }), now).level, "warn");
  // Options over a weekend: no slots between Saturday 05:30 and Monday 12:30.
  assert.equal(jobVerdict(job("options-daily"), run({ createdAt: "2026-12-05T05:30:20Z" }), at("2026-12-07T12:00:00Z")).level, "ok");
  assert.equal(slotsBetween(job("options-daily").crons, at("2026-12-05T05:32:00Z"), at("2026-12-07T12:00:00Z")), 0);
  assert.equal(jobVerdict(job("deploy-web"), run({ createdAt: "2026-11-01T00:00:00Z" }), now).level, "ok");
});

test("GitHub runs: the latest per workflow and the failures of the last day", () => {
  const api = (id: number, path: string, created: string, conclusion: string | null) => ({
    id,
    name: path,
    path: `.github/workflows/${path}`,
    status: conclusion ? "completed" : "in_progress",
    conclusion,
    event: "schedule",
    created_at: created,
    run_started_at: created,
    updated_at: created,
    html_url: `https://github.com/x/${id}`,
    run_number: id,
  });
  const { latest, failures } = digestRuns(
    [
      api(1, "news-classify.yml", "2026-12-07T11:00:00Z", "failure"),
      api(2, "news-classify.yml", "2026-12-07T11:15:00Z", "success"),
      api(3, "ticker.yml", "2026-12-07T09:41:00Z", "failure"),
      api(4, "ticker.yml", "2026-12-05T09:41:00Z", "failure"),
    ],
    at("2026-12-06T12:00:00Z"),
  );
  assert.equal(latest.get("news-classify.yml")?.id, 2);
  assert.equal(latest.get("ticker.yml")?.conclusion, "failure");
  assert.deepEqual(failures.map((f) => f.id), [1, 3]);
});

test("a fresh Ticker catches up missed slots of the safe jobs, once", () => {
  // Run #26 lost its runner after 10:52 on Monday 2026-12-07; the chain came back at 14:08.
  const restart = at("2026-12-07T14:07:00Z");
  assert.equal(iso(lastSlots(restart - 12 * 3_600_000, restart).get("options-daily.yml") ?? null), "2026-12-07T12:30:00.000Z");
  const latest = new Map<string, number | null>([
    ["options-daily.yml", at("2026-12-07T05:30:40Z")],
    ["news-classify.yml", at("2026-12-07T11:32:12Z")],
    ["chokepoint-ais.yml", at("2026-12-07T13:39:47Z")],
    ["calendar-daily.yml", at("2026-12-07T10:15:03Z")],
  ]);
  assert.deepEqual(catchUpDue(restart, latest).sort(), ["news-classify.yml", "options-daily.yml"]);
  // Idempotent: once a run exists after the latest slot, nothing is due; an unknown latest run (lookup failed) is left alone.
  for (const w of CATCH_UP) latest.set(w, restart);
  assert.deepEqual(catchUpDue(restart, latest), []);
  assert.deepEqual(catchUpDue(restart, new Map(CATCH_UP.map((w) => [w, Infinity]))), []);
  // A workflow with no run at all is due when it has a slot in the window; only CATCH_UP workflows are ever caught up.
  assert.ok(catchUpDue(restart, new Map()).every((w) => CATCH_UP.includes(w)));
  assert.ok(catchUpDue(restart, new Map()).includes("news-classify.yml"));
  // Saturday 12:00: options' last slot is 05:30, already run.
  assert.deepEqual(catchUpDue(at("2026-12-05T12:00:00Z"), new Map([...CATCH_UP.map((w) => [w, at("2026-12-05T11:59:00Z")] as const), ["options-daily.yml", at("2026-12-05T05:31:00Z")]])), []);
});

test("the gate: one ticker at a time, a stalled one replaced", () => {
  const now = at("2026-12-07T11:41:00Z");
  // Nothing going: start.
  assert.deepEqual(gateDecision({ live: [], waiting: [], lastDispatchMs: null }, now), { cancel: [], start: true });
  // A healthy ticker (dispatched 10:52 + 15 min ago is too old, 11:22 is fine): skip.
  assert.deepEqual(gateDecision({ live: [{ id: 26, startedMs: at("2026-12-07T09:41:08Z") }], waiting: [], lastDispatchMs: at("2026-12-07T11:22:03Z") }, now), { cancel: [], start: false });
  // Run #26 after its runner died: nothing since 10:52, so it is cancelled and a new ticker starts.
  assert.deepEqual(gateDecision({ live: [{ id: 26, startedMs: at("2026-12-07T09:41:08Z") }], waiting: [], lastDispatchMs: at("2026-12-07T10:52:03Z") }, now), { cancel: [26], start: true });
  // A ticker that just started has not dispatched yet: healthy.
  assert.deepEqual(gateDecision({ live: [{ id: 27, startedMs: at("2026-12-07T11:30:00Z") }], waiting: [], lastDispatchMs: null }, now), { cancel: [], start: false });
  // A dispatch from before the live ticker started does not vouch for it.
  assert.deepEqual(gateDecision({ live: [{ id: 27, startedMs: at("2026-12-07T11:00:00Z") }], waiting: [], lastDispatchMs: at("2026-12-07T10:59:00Z") }, now).start, true);
  // A successor waiting in the concurrency group takes over: skip, even when the running one is cancelled.
  assert.deepEqual(gateDecision({ live: [{ id: 26, startedMs: at("2026-12-07T09:41:08Z") }], waiting: [{ id: 28 }], lastDispatchMs: null }, now), { cancel: [26], start: false });
});

test("System Health reads the live Ticker, not the newest skipped gate run", () => {
  const api = (id: number, created: string, status: string, conclusion: string | null) => ({
    id,
    name: "Ticker",
    path: ".github/workflows/ticker.yml",
    status,
    conclusion,
    event: "schedule",
    created_at: created,
    run_started_at: created,
    updated_at: created,
    html_url: `https://github.com/x/${id}`,
    run_number: id,
  });
  const runs = [api(3, "2026-12-07T15:41:00Z", "completed", "success"), api(2, "2026-12-07T15:11:00Z", "in_progress", null), api(1, "2026-12-07T14:08:00Z", "in_progress", null)];
  assert.equal(liveTicker(runs)?.id, 1);
  assert.equal(digestRuns(runs, 0).latest.get("ticker.yml")?.id, 1);
  assert.equal(digestRuns([runs[0]!], 0).latest.get("ticker.yml")?.id, 3);
});

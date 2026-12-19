import assert from "node:assert/strict";
import test from "node:test";
import { accessTo, runnerView, STALE_MS, targetOf } from "./runner";
import type { Job } from "./server";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const job = (o: Partial<Job>): Job => ({ id: "j", queue: "research", source: "user", layer: "requested", userId: "owner", state: "running", step: 1, steps: [], payload: {}, runAfter: new Date(NOW - 1000).toISOString(), updatedAt: new Date(NOW - 1000).toISOString(), costUsd: 0, resultDocId: null, error: null, tickers: ["MP"], ...o }) as unknown as Job;

test("accessTo: owner and admin drive, others read shared jobs and drive only abandoned ones", () => {
  assert.deepEqual(accessTo(job({}), "owner", false, NOW), { read: true, drive: true });
  assert.deepEqual(accessTo(job({}), "other", true, NOW), { read: true, drive: true });
  assert.deepEqual(accessTo(job({}), "other", false, NOW), { read: true, drive: false });
  assert.deepEqual(accessTo(job({ updatedAt: new Date(NOW - STALE_MS - 1).toISOString() }), "other", false, NOW), { read: true, drive: true });
  assert.deepEqual(accessTo(job({ layer: "user", updatedAt: new Date(NOW - STALE_MS - 1).toISOString() }), "other", false, NOW), { read: false, drive: false });
  assert.deepEqual(accessTo(job({ state: "done", updatedAt: new Date(NOW - STALE_MS - 1).toISOString() }), "other", false, NOW), { read: true, drive: false });
});

test("targetOf and runnerView: the follow-up after the job, waits, pending", () => {
  const done = job({ state: "done" });
  const child = job({ id: "c", queue: "quant", state: "queued", runAfter: new Date(NOW + 30_000).toISOString() });
  assert.equal(targetOf(done, [child])!.id, "c");
  assert.equal(targetOf(done, [job({ id: "c", state: "done" })]), null);
  const v = runnerView(done, [child], "waiting", NOW);
  assert.equal(v.pending, true);
  assert.equal(v.retryInMs, 30_000);
  assert.equal(v.followUps.length, 1);
  assert.equal(runnerView(done, [], "idle", NOW).pending, false);
});

test("hidden event jobs: driven once the card's own work is done, never shown, pending until they end", () => {
  const done = job({ state: "done" });
  const quant = job({ id: "q", queue: "quant", state: "done" });
  const thesis = job({ id: "t", queue: "thesis", layer: "user", userId: "someone", state: "queued" });
  const later = job({ id: "w", queue: "thesis", layer: "user", userId: "someone", state: "queued", runAfter: new Date(NOW + 30_000).toISOString() });
  assert.equal(targetOf(done, [quant], [later, thesis], NOW)!.id, "t", "a due one first");
  assert.equal(targetOf(job({}), [quant], [thesis], NOW)!.id, "j", "the card's job before any hidden one");
  const v = runnerView(done, [quant], "stepped", NOW, [thesis]);
  assert.equal(v.pending, true);
  assert.equal(v.followUps.length, 1, "hidden jobs are not on the card");
  assert.equal(runnerView(done, [quant], "waiting", NOW, [later]).retryInMs, 30_000);
  assert.equal(runnerView(done, [quant], "idle", NOW, [job({ id: "t", state: "done" })]).pending, false);
});

// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { SCHEMA_VERSION, readDemoPortfolio } from "./demo-portfolio";
import { SAMPLE } from "./invented.fixture";
import { firstDemoPortfolio } from "./sample-trades";
import { secondSample } from "./sample-trades.fixture";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** A row as the first version of this page saved it. */
const firstSample = () => copy({ startingCash: 100_000, startDate: SAMPLE.days[0], signals: SAMPLE.signals });

test("what a new user gets is nothing, and survives being saved", async () => {
  const first = await firstDemoPortfolio();
  const saved = readDemoPortfolio(SCHEMA_VERSION, copy(first));
  assert.deepEqual(saved, first);
  assert.deepEqual([saved.startingCash, saved.signals], [0, []]);
  assert.deepEqual(Object.keys(first), ["startingCash", "startDate", "signals"], "inputs only");
  assert.deepEqual(readDemoPortfolio(SCHEMA_VERSION, copy(secondSample())), secondSample());
});

test("version 1 is still read, and needs its source; in version 2 a signal may have one", async () => {
  assert.deepEqual(readDemoPortfolio(1, firstSample()), firstSample());
  assert.deepEqual(readDemoPortfolio(2, firstSample()), firstSample());
  const second = copy(secondSample());
  assert.throws(() => readDemoPortfolio(1, second), /signal 1 has no sourceUrl/);
  for (const sourceUrl of ["", "javascript:alert(1)", null]) assert.throws(() => readDemoPortfolio(2, { ...second, signals: [{ ...second.signals[0], sourceUrl }] }), /sourceUrl/);
});

test("a row that is not exactly right is refused, never repaired", async () => {
  const good = copy(secondSample());
  const refused = (change: (p: Record<string, any>) => void, version: unknown = SCHEMA_VERSION) => {
    const bad = copy(good) as Record<string, any>;
    change(bad);
    assert.throws(() => readDemoPortfolio(version, bad), /^Error: Saved demo portfolio: /, change.toString());
  };
  for (const version of [0, 3, "2", null]) refused(() => {}, version);
  for (const data of [null, [], "x", 5]) assert.throws(() => readDemoPortfolio(SCHEMA_VERSION, data));
  refused((p) => delete p.signals);
  refused((p) => (p.value = 1));
  refused((p) => (p.startingCash = "100000"));
  refused((p) => (p.startingCash = -1));
  refused((p) => (p.startingCash = null));
  refused((p) => (p.startDate = "2026-02-30"));
  refused((p) => (p.startDate = "yesterday"));
  refused((p) => (p.signals = {}));
  refused((p) => (p.signals = Array.from({ length: 501 }, (_, i) => ({ ...good.signals[0], id: `s${i}` }))));
  refused((p) => (p.signals[1].id = p.signals[0].id));
  refused((p) => (p.signals[0].direction = "up"));
  refused((p) => (p.signals[0].horizonDays = 1.5));
  refused((p) => (p.signals[0].horizonDays = 0));
  refused((p) => (p.signals[0].lockedAt = "2026-06-24"));
  refused((p) => (p.signals[0].lockedAt = "2026-06-24T25:00:00Z"));
  refused((p) => (p.signals[0].reason = " "));
  refused((p) => (p.signals[0].result = 12));
  refused((p) => (p.signals[0] = null));
});

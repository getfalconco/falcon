// Run: pnpm --filter web test
// When a change makes a new version, and how versions tested are counted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EXAMPLES } from "./fixtures/examples";
import { arrange, disconnect, setBody } from "./flow";
import { newWorkflow, type Flow, type Results, type TradeBox, type Workflow } from "./model";
import { invented, turnOff, turnOn, withFlow, withResults } from "./versions";

const START = EXAMPLES[0];
/** A Saturday, and the evening of the Monday after it: the market opened once in between. */
const NOW = "2026-12-26T12:00:00.000Z";
const LATER = "2026-12-28T23:00:00.000Z";
const RESULTS: Results = { trades: 40, result: -0.01, against: 0.002, through: "2026-12-24" };
const hold = (flow: Flow, days: number) => setBody(flow, "action-1", { ...(flow.boxes[2] as TradeBox), days } as TradeBox);
const change = (w: Workflow, days: number) => withFlow(w, hold(w.flow, days), NOW);

test("changes to a draft stay in the same version", () => {
  const w = change(change(START, 21), 22);
  assert.deepEqual([w.version, w.history.length, w.on], [1, 0, false]);
});

test("changing a workflow that is on makes the next version; the old one keeps its flow and results", () => {
  const on = turnOn(START, RESULTS, NOW);
  const w = change(on, 25);
  assert.deepEqual([w.on, w.version, w.ran], [true, 2, null]);
  assert.deepEqual(w.history, [{ version: 1, flow: START.flow, results: RESULTS, until: NOW }]);
  // Its own results come with the next run, and only then can it be left behind with them.
  const ran = withResults(w, { ...RESULTS, trades: 41 }, NOW);
  assert.equal(ran.ran!.trades, 41);
  const third = change(ran, 26);
  assert.deepEqual([third.version, third.history.map((h) => h.results.trades)], [3, [40, 41]]);
  assert.deepEqual(third.history[0], w.history[0]);
});

test("a version that was on stays untouched after it is turned off", () => {
  const w = change(turnOff(turnOn(START, RESULTS, NOW), LATER), 25);
  assert.deepEqual([w.on, w.version, w.history.length], [false, 2, 1]);
  // Version 2 has not been on: it is a draft again.
  assert.equal(change(w, 26).version, 2);
});

test("moving boxes and renaming make no version", () => {
  const on = turnOn(START, RESULTS, NOW);
  const w = withFlow({ ...on, name: "Another name" }, arrange(on.flow), NOW);
  assert.deepEqual([w.version, w.on, w.ran], [1, true, RESULTS]);
  assert.ok(w.flow.boxes.every((b) => b.at));
});

test("on needs a valid flow, and one that no longer is valid goes off", () => {
  const broken = disconnect(START.flow, "event-1", "condition-1");
  const empty = newWorkflow("x");
  assert.equal(turnOn({ ...START, flow: broken }, RESULTS, NOW).on, false);
  assert.equal(turnOn(empty, RESULTS, NOW), empty);
  const w = withFlow(turnOn(START, RESULTS, NOW), broken, NOW);
  assert.deepEqual([w.on, w.version, w.history.length], [false, 2, 1]);
});

test("tested counts every different valid flow once", () => {
  let w = withResults(withResults(START, RESULTS, NOW), RESULTS, NOW);
  assert.equal(w.tested.length, 1);
  for (const days of [21, 22, 21, 20]) w = withResults(change(w, days), RESULTS, NOW);
  assert.equal(w.tested.length, 3);
  assert.equal(withResults(withFlow(w, arrange(w.flow), NOW), RESULTS, NOW).tested.length, 3);
  assert.equal(withResults(newWorkflow("x"), RESULTS, NOW).tested.length, 0);
});

test("a note is no change to a workflow that is on", () => {
  const on = turnOn(START, RESULTS, NOW);
  const next = withFlow(on, { ...on.flow, boxes: [...on.flow.boxes, { id: "note-1", kind: "note", text: "Watch this" }] }, NOW);
  assert.deepEqual([next.version, next.on, next.history.length, next.flow.boxes.length], [on.version, true, 0, on.flow.boxes.length + 1]);
});

test("results from invented prices stay with their version, marked, and real ones start the next", () => {
  const old: Results = { trades: 86, result: 0.0145, against: -0.0113 };
  const before = withResults(turnOn(START, old, NOW), old, NOW);
  assert.ok(invented(before.ran!) && !invented(RESULTS));
  const w = withResults(before, RESULTS, NOW);
  assert.deepEqual([w.version, w.on, w.ran, w.history], [2, true, RESULTS, [{ version: 1, flow: START.flow, results: old, until: NOW }]]);
  // It is the same flow: no more versions were tested than before, and it happens once.
  assert.deepEqual(w.tested, before.tested);
  assert.equal(withResults(w, RESULTS, NOW).version, 2);
  // One that is off now begins as a draft again.
  const off = withResults(turnOff(before, LATER), RESULTS, NOW);
  assert.deepEqual([off.version, off.on, off.ran], [2, false, null]);
});

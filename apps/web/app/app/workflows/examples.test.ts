// Run: pnpm --filter web test
// The three examples of the empty list: that each opens, is complete, and has data for every box.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { EXAMPLES } from "./examples";
import { RULES_OFFERED, cannotConnect, missing, withoutData } from "./flow";
import { EVENTS, NAME_LENGTH, RANKINGS, SECTORS, newWorkflow, readWorkflow, type Offer } from "./model";
import { PACK_FOLDER, readState } from "./pack-files";
import { READY, keyOf, loadAll, put } from "./store";

/** What had no data when the examples were chosen (pack.json of 2026-12-27), for where the data itself is not. */
const WITHOUT = ["event:metric", "rule:news"];
const keys = [...Object.keys(EVENTS).map((k) => `event:${k}`), ...RULES_OFFERED.map((r) => `rule:${r.rule}`), ...Object.keys(RANKINGS).map((k) => `ranking:${k}`)];
const THEN: Offer = { boxes: Object.fromEntries(keys.map((k) => [k, WITHOUT.includes(k) ? "missing" : "real"])), sectors: SECTORS, details: false };

function complete(offer: Offer) {
  for (const { name, flow } of EXAMPLES) {
    assert.deepEqual(missing(flow, offer), [], name);
    assert.equal(withoutData(flow, offer).size, 0, name);
  }
}

test("each example is read back as it is, a new workflow that is off", () => {
  assert.equal(EXAMPLES.length, 3);
  for (const { name, flow } of EXAMPLES) {
    const w = newWorkflow("w-1", name, flow);
    assert.deepEqual(readWorkflow(JSON.stringify(w), cannotConnect), { workflow: w }, name);
    assert.deepEqual([w.on, w.version, w.ran, w.history, w.tested], [false, 1, null, [], []]);
    assert.ok(name.length <= NAME_LENGTH);
  }
});

test("none has anything missing, or a box without data", () => complete(THEN));

test("the data on this machine has every box of them", { skip: !existsSync(path.join(PACK_FOLDER, "pack.json")) && "no data here" }, async () => complete((await readState()).offer));

test("they teach what they were chosen for", () => {
  const boxes = EXAMPLES.map(({ flow }) => flow.boxes.map((b) => (b.kind === "logic" || b.kind === "action" ? b.do : b.kind === "event" ? b.event : b.kind)));
  assert.deepEqual(boxes, [["buyback", "condition", "buy"], ["impairment", "split", "buy", "short"], ["insider", "wait", "buy"]]);
});

test("a copy that was opened is not taken for one of the old ready workflows", () => {
  const items = new Map<string, string>();
  const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } };
  EXAMPLES.forEach(({ name, flow }, i) => put(storage, keyOf(`w-${i}`), newWorkflow(`w-${i}`, name, flow)));
  assert.deepEqual(loadAll(storage).entries.map((e) => e.key), EXAMPLES.map((_, i) => keyOf(`w-${i}`)));
  assert.ok(EXAMPLES.every(({ name }) => !Object.values(READY).some((r) => r.name === name)));
});

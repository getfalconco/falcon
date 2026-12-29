// Run: pnpm --filter web test
// What was saved is told once, and a save that fails is none.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSaving, isShownAt, onSaved, savedNow, takeSaved } from "./saved-now";

test("a save is known while it runs, and afterwards once", async () => {
  const told: boolean[] = [];
  const stop = onSaved(() => told.push(isSaving()));
  let finish = () => {};
  const saving = savedNow(() => new Promise<string>((done) => (finish = () => done("answer"))));
  assert.deepEqual([isSaving(), takeSaved()], [true, false]);
  finish();
  assert.equal(await saving, "answer");
  assert.deepEqual([isSaving(), takeSaved(), takeSaved()], [false, true, false]);
  stop();
  await savedNow(async () => null);
  assert.deepEqual(told, [true, false], "nobody is told who no longer listens");
  takeSaved();
});

test("one that fails throws the same error and leaves the pages as they are", async () => {
  const error = new Error("offline");
  await assert.rejects(savedNow(() => Promise.reject(error)), (e) => e === error);
  assert.deepEqual([isSaving(), takeSaved()], [false, false]);
});

test("the page that shows a save already is known, until something else is saved", async () => {
  await savedNow(async () => null, "/events");
  assert.deepEqual([isShownAt("/events"), isShownAt("/"), takeSaved()], [true, false, true]);
  await savedNow(async () => null);
  assert.equal(isShownAt("/events"), false);
  takeSaved();
});

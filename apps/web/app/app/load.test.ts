// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { refresher } from "./load";

test("repeated clicks run one load, and the next one can start after it", async () => {
  const log: string[] = [];
  const answers: ((n: number) => void)[] = [];
  const refresh = refresher(() => new Promise<number>((resolve) => answers.push(resolve)), {
    start: () => log.push("start"),
    loaded: (n) => log.push(`loaded ${n}`),
    failed: () => log.push("failed"),
  });
  const first = refresh();
  await Promise.all([refresh(), refresh()]);
  assert.deepEqual([log, answers.length], [["start"], 1]);
  answers[0](1);
  await first;
  const second = refresh();
  answers[1](2);
  await second;
  assert.deepEqual(log, ["start", "loaded 1", "start", "loaded 2"]);
});

test("a failed load keeps what was there, and can be tried again", async () => {
  let shown = "old";
  let failures = 0;
  let broken = true;
  const load = async () => {
    if (broken) throw new Error("no connection");
    return "new";
  };
  const refresh = refresher(load, { start: () => {}, loaded: (n) => (shown = n), failed: () => failures++ });
  await refresh();
  assert.deepEqual([shown, failures], ["old", 1]);
  broken = false;
  await refresh();
  assert.deepEqual([shown, failures], ["new", 1]);
});

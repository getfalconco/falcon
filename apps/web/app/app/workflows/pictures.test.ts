import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entry, Run, Way } from "./evidence";
import { MOST } from "./limits";
import { BARS, SQUARES, barsOf, newestAt, perSquare, wentAt } from "./pictures";

test("never more than 120 squares, each for a round number of events", () => {
  assert.equal(perSquare(0), 1);
  assert.equal(perSquare(120), 1);
  assert.equal(perSquare(121), 2);
  assert.equal(perSquare(22, 95), 1);
  assert.equal(perSquare(60, 61), 2);
  assert.equal(perSquare(5_800), 50);
  assert.equal(perSquare(12_345), 200);
  for (let n = 1; n < 2_000_000; n = Math.ceil(n * 1.37)) {
    for (const groups of [[n], [n, 1], [n, n]]) {
      const each = perSquare(...groups);
      assert.ok(groups.reduce((sum, g) => sum + Math.ceil(g / each), 0) <= SQUARES, `${groups}`);
      assert.match(String(each), /^[125]0*$/);
    }
  }
});

const way = (day: number, box: string, output?: "yes" | "no", acts = true): Way =>
  ({ event: { id: `${day}`, ticker: "ABC", lockedAt: new Date(Date.UTC(2026, 0, day)).toISOString() }, steps: [{ box, passed: true, output, ...(acts && { entry: {} }) }] }) as unknown as Way;
const run = (ways: Way[], arrived: Record<string, number>, more: Partial<Run> = {}) =>
  ({ ways, entries: ways.map(() => ({})), listed: { trades: ways.length, others: 0 }, boxes: Object.fromEntries(Object.entries(arrived).map(([id, n]) => [id, { arrived: n }])), ...more }) as unknown as Run;

test("the newest event of a box, only when the run can say for certain", () => {
  const ways = [way(1, "a"), way(2, "b", "no"), way(3, "b", "yes"), way(4, "a")];
  const all = run(ways, { a: 2, b: 2 });
  assert.equal(newestAt(all, "b")!.event.id, "3");
  assert.equal(wentAt(newestAt(all, "b"), "b"), "yes");
  assert.equal(newestAt(all, "c"), null);
  // More came to b than is listed, and the list only goes back to the second day.
  const cut = run(ways.slice(1), { a: 5, b: 9 }, { listed: { trades: 40, others: 0 } });
  assert.equal(newestAt(cut, "b")!.event.id, "3");
  // Stopped ones are listed from the second day on only: one may have come to b after the first.
  const old = run([way(1, "b"), ...Array.from({ length: MOST.stopped }, (_, i) => way(i + 2, "a", undefined, false))], { b: 9, a: 99 }, { listed: { trades: 61, others: 0 } });
  assert.equal(newestAt(old, "b"), null);
});

const trade = (box: string, result: number, status = "closed") => ({ box, status, trade: { result } }) as unknown as Entry;

test("the bars are the newest 24 trades, or none", () => {
  const entries = Array.from({ length: 30 }, (_, i) => trade("a", i / 100, i === 29 ? "open" : "closed"));
  const bars = barsOf({ entries } as unknown as Run, "a", { trades: 200, open: 1 });
  assert.equal(bars.length, BARS);
  assert.deepEqual([bars[0], bars.at(-1)], [{ result: 0.06, open: false }, { result: 0.29, open: true }]);
  assert.equal(barsOf({ entries: entries.slice(0, 7) } as unknown as Run, "a", { trades: 6, open: 1 }).length, 7);
  // Of 30 trades only seven are listed: which ones are missing is not known.
  assert.deepEqual(barsOf({ entries: entries.slice(0, 7) } as unknown as Run, "a", { trades: 30, open: 0 }), []);
});

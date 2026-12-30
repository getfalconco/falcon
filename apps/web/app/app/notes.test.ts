// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DayValue } from "./chart-range";
import { tradingDays } from "./market";
import { MOST_NOTES, notesFor, placeNotes } from "./notes";

const days: DayValue[] = tradingDays("2026-06-01", "2026-12-24").map((date) => ({ date, value: 100_000 }));
const note = (date: string, text = date) => ({ date, text });

test("at most four, the newest among them and the others spread over the time, one for a day", () => {
  const some = ["2026-06-02", "2026-06-03", "2026-08-14", "2026-10-06", "2026-12-21", "2026-12-22", "2026-12-23"].map((d) => note(d));
  const chosen = notesFor([...some, note("2026-12-23", "another")], days);
  assert.deepEqual(chosen.All.map((n) => n.date), ["2026-06-02", "2026-08-14", "2026-10-06", "2026-12-23"]);
  assert.deepEqual(chosen["1W"].map((n) => n.date), ["2026-12-21", "2026-12-22", "2026-12-23"]);
  assert.equal(chosen.All.length, MOST_NOTES);
  assert.deepEqual(notesFor([], days).All, []);
  // Always the same ones, in whatever order they come.
  assert.deepEqual(notesFor([...some].reverse(), days)["6M"], notesFor(some, days)["6M"]);
});

test("labels never touch each other or leave the chart, and as many as fit are shown", () => {
  assert.deepEqual(placeNotes([{ x: 100, width: 80 }, { x: 300, width: 80 }], 400), ["right", "right"]);
  assert.deepEqual(placeNotes([{ x: 100, width: 80 }, { x: 390, width: 80 }], 400), ["right", "left"]);
  assert.deepEqual(placeNotes([{ x: 100, width: 80 }, { x: 110, width: 80 }], 400), ["left", "right"]);
  assert.deepEqual(placeNotes([{ x: 10, width: 80 }, { x: 20, width: 80 }], 400).filter(Boolean).length, 1);
  assert.deepEqual(placeNotes([{ x: 50, width: 500 }], 400), [null]);
  assert.deepEqual(placeNotes([], 400), []);
  // A made up lot of them, on a phone and on a desk.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const room of [265, 700, 1300])
    for (let i = 0; i < 300; i++) {
      const labels = Array.from({ length: MOST_NOTES }, () => ({ x: random() * room, width: 60 + random() * 170 })).sort((a, b) => a.x - b.x);
      const shown = placeNotes(labels, room).flatMap((side, n) => (side ? [side === "right" ? [labels[n].x, labels[n].x + labels[n].width] : [labels[n].x - labels[n].width, labels[n].x]] : []));
      for (const [from, to] of shown) assert.ok(from >= 0 && to <= room);
      for (let n = 1; n < shown.length; n++) assert.ok(shown[n][0] > shown[n - 1][1], JSON.stringify({ labels, shown }));
    }
});

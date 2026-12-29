// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { BOX, drawLine, piecesOf } from "./chart-line";

test("the line changes its side exactly where it crosses the start, not at the next day", () => {
  // Up 10, then 30 down in one day: a third of the way it is at the start again.
  const [up, down, ...rest] = piecesOf([100, 110, 80, 90], 100);
  assert.deepEqual(rest, []);
  assert.deepEqual([up.side, down.side], ["up", "down"]);
  assert.deepEqual(up.spots, [{ at: 0, value: 100 }, { at: 1, value: 110 }, { at: 1 + 1 / 3, value: 100 }]);
  assert.deepEqual(down.spots, [{ at: 1 + 1 / 3, value: 100 }, { at: 2, value: 80 }, { at: 3, value: 90 }]);
});

test("touching the start is no crossing, and a day at the start on both ends has no side", () => {
  const sides = (values: number[]) => piecesOf(values, 100).map((p) => `${p.side} ${p.spots[0].at}-${p.spots.at(-1)!.at}`);
  assert.deepEqual(sides([100, 105, 100, 105]), ["up 0-3"]);
  assert.deepEqual(sides([100, 105, 100, 95]), ["up 0-2", "down 2-3"]);
  assert.deepEqual(sides([100, 100, 95]), ["flat 0-1", "down 1-2"]);
  assert.deepEqual(sides([100]), []);
});

test("drawn: green never goes below the start, red never above it, and both areas end on it", () => {
  const values = [100, 110, 80, 90, 130, 70];
  const { sides, start, top, bottom, x, y } = drawLine(values);
  const heights = (d: string) => [...d.matchAll(/[ML]\S+ (\S+?)(?=[LMZ]|$)/g)].map((m) => Number(m[1]));
  const [up, down] = sides;
  assert.deepEqual(sides.map((s) => s.side), ["up", "down"]);
  assert.ok(heights(up.line + up.area).every((h) => h <= start + 0.01) && heights(down.line + down.area).every((h) => h >= start - 0.01));
  assert.ok(heights(up.area!).some((h) => Math.abs(h - start) < 0.01));
  assert.deepEqual([x(0), x(values.length - 1), y(130), y(70), y(100)], [0, BOX.width, top, bottom, start]);
});

test("a portfolio that never moved is one straight line without any area", () => {
  const { sides, start } = drawLine([50, 50, 50]);
  assert.deepEqual(sides.map((s) => [s.side, s.area]), [["flat", null]]);
  assert.ok(start > 0 && start < BOX.height);
  assert.doesNotMatch(JSON.stringify([drawLine([0, 0]), drawLine([7])]), /null,null|NaN|Infinity/);
});

// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { PERIODS, barOver, grab, indexAt, inOrder, pointsOf, sameRange, type Period } from "./chart-range";
import { sessionOf, tradingDays } from "./market";
import type { Point } from "./portfolio";

/** A portfolio that is worth 100, 101, 102 and so on, at the times that `keep` lets through. */
const pointsFor = (first: string, last: string, keep: (time: string, date: string) => boolean): Point[] =>
  tradingDays(first, last)
    .flatMap((date) => sessionOf(date).filter(({ time }, i, all) => i === all.length - 1 || keep(time, date)).map(({ time, at }) => ({ date, time, at: new Date(at).toISOString() })))
    .map((p, i) => ({ ...p, value: 100 + i, cash: 0, longs: 0, shorts: 0 }));
const at = (p: Point) => `${p.date} ${p.time}`;
const hourly = pointsFor("2026-06-22", "2026-12-24", (time, date) => date >= "2026-12-01" || time === "09:30" || time === "13:30");

test("indexAt: the nearest point, and the first or last one beyond the ends", () => {
  assert.deepEqual([1, 13, 14, 400, -50].map((x) => indexAt(x, 5, 20)), [0, 2, 3, 20, 0]);
});

test("inOrder: the same range whichever way it was dragged", () => {
  assert.deepEqual(inOrder({ from: 9, to: 4 }), { from: 4, to: 9 });
  assert.deepEqual(inOrder({ from: 4, to: 9 }), { from: 4, to: 9 });
});

test("grab: the end within reach moves and the other one stays", () => {
  const place = (i: number) => i * 10;
  assert.deepEqual(grab({ from: 2, to: 8 }, 77, place, 7), { from: 2, to: 8 });
  assert.deepEqual(grab({ from: 2, to: 8 }, 23, place, 7), { from: 8, to: 2 });
  assert.equal(grab({ from: 2, to: 8 }, 50, place, 7), null);
  assert.deepEqual(grab({ from: 2, to: 3 }, 24, place, 7), { from: 3, to: 2 });
});

test("barOver: boxes centered on the ends, and always whole and inside the plot", () => {
  assert.deepEqual(barOver(200, 600, 80, 240, 1000), { left: 160, width: 480 });
  // Against an edge only that side is cut; the other box stays over its line.
  assert.deepEqual(barOver(1, 600, 80, 240, 1000), { left: 0, width: 640 });
  assert.deepEqual(barOver(1, 999, 80, 240, 1000), { left: 0, width: 1000 });
  // Too narrow for its boxes: centered over the range, then kept inside.
  assert.deepEqual(barOver(500, 510, 80, 240, 1000), { left: 385, width: 240 });
  assert.deepEqual(barOver(5, 15, 80, 240, 1000), { left: 0, width: 240 });
  assert.deepEqual(barOver(985, 995, 80, 240, 1000), { left: 760, width: 240 });
  assert.deepEqual(barOver(50, 60, 80, 240, 215), { left: 0, width: 215 });
});

test("pointsOf: where each period starts, and which ones there is not enough data for", () => {
  const daily = pointsFor("2026-06-22", "2026-12-24", () => false);
  const starts = (points: Point[]) => PERIODS.map((name) => pointsOf(name, points)?.points[0].date ?? null);
  assert.deepEqual(starts(daily), [null, "2026-12-17", "2026-11-24", "2026-06-24", "2026-06-22", null, "2026-06-22"]);
  assert.deepEqual(starts(hourly), ["2026-12-23", "2026-12-17", "2026-11-24", "2026-06-24", "2026-06-22", null, "2026-06-22"]);
  // With the year before in it, YTD starts from that year's last close. February 31 is the 28th.
  assert.equal(at(pointsOf("YTD", pointsFor("2026-12-28", "2027-02-10", () => true))!.points[0]), "2026-12-31 16:00");
  assert.equal(at(pointsOf("1M", pointsFor("2027-02-01", "2027-03-31", () => true))!.points[0]), "2027-02-26 16:00");
  assert.deepEqual([[], hourly.slice(0, 1)].map((points) => PERIODS.every((name) => pointsOf(name, points) === null)), [true, true]);
});

test("pointsOf: every period has the opens and the closes, and nothing in between", () => {
  const show = (name: Period, points = hourly) => {
    const { points: p, step } = pointsOf(name, points)!;
    return { step, times: p.map((x) => x.time) };
  };
  const day = ["09:30", "16:00"];
  assert.deepEqual(show("7D"), { step: "half", times: ["16:00", ...day, ...day, ...day, ...day, "09:30", "13:00"] });
  assert.deepEqual(show("1D"), { step: "half", times: ["16:00", "09:30", "13:00"] });
  assert.deepEqual(show("1M").times.slice(0, 8), ["16:00", ...day, "09:30", "13:00", ...day, "09:30"]);
  assert.deepEqual(show("MAX").times.length, 2 * tradingDays("2026-06-22", "2026-12-24").length);
  // The same moment has the same value everywhere.
  const week = pointsOf("7D", hourly)!.points;
  assert.deepEqual(pointsOf("MAX", hourly)!.points.slice(-week.length), week);
});

test("pointsOf: without opens it falls back to closes, 1D then has no chart, and a missing open stays out", () => {
  const daily = pointsFor("2026-11-02", "2026-12-24", () => false);
  assert.deepEqual([pointsOf("7D", daily)!.step, pointsOf("7D", daily)!.points.length, pointsOf("1M", daily)!.step, pointsOf("1D", daily)], ["day", 6, "day", null]);
  const gap = hourly.filter((p) => at(p) !== "2026-12-22 09:30");
  assert.deepEqual(pointsOf("7D", gap)!.points, pointsOf("7D", hourly)!.points.filter((p) => at(p) !== "2026-12-22 09:30"));
});

test("sameRange: the same two moments in newer data, or nothing", () => {
  assert.deepEqual(sameRange({ from: 2, to: 0 }, ["a", "b", "c"], ["z", "a", "b", "c"]), { from: 3, to: 1 });
  assert.equal(sameRange({ from: 0, to: 2 }, ["a", "b", "c"], ["b", "c"]), null);
});

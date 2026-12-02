// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/power-passengers/math.test.ts
// Power and travel: days from rows, the same days 52 weeks earlier, year to date on the same calendar days, the 3-year average, ranges, hours, the year chart.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  buildResponse,
  changeOn3Years,
  changeOnYear,
  dailyFromRows,
  dayOfYear,
  formatEnergy,
  formatPct,
  formatPeople,
  hourStats,
  pairedChange,
  range52,
  sameDayLastYear,
  smooth,
  valueOn,
  yearLines,
  yearToDate,
  type Daily,
} from "./math";

const near = (a: number | null, b: number, eps = 1e-9) => assert.ok(a !== null && Math.abs(a - b) < eps, `${a} != ${b}`);

/** A daily series from `from` with value f(day, index). */
function series(from: string, to: string, f: (day: string, i: number) => number | null): Daily {
  const v: (number | null)[] = [];
  for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) v.push(f(d, i));
  return { from, v };
}

test("days from rows: gaps stay null", () => {
  const d = dailyFromRows([
    { day: "2026-12-01", value: 3 },
    { day: "2026-11-28", value: 1 },
  ])!;
  assert.deepEqual(d, { from: "2026-11-28", v: [1, null, null, 3] });
  assert.equal(valueOn(d, "2026-12-01"), 3);
  assert.equal(valueOn(d, "2026-12-02"), null);
});

test("7 days on the year: the same weekdays 364 days earlier", () => {
  // Flat 100 a day, then +10% from 2026-01-01 on.
  const d = series("2024-12-01", "2026-12-01", (day) => (day >= "2026-01-01" ? 110 : 100));
  near(changeOnYear(d, "2026-12-01", 7), 0.1);
  near(changeOnYear(d, "2026-12-01", 28), 0.1);
  // 364 days before 2026-01-03 is 2025-01-04: both sides inside the step only from 2026-01-01.
  near(changeOnYear(d, "2026-01-07", 7), 0.1);
  // Weekday pattern: weekends 50, weekdays 100. A 364-day lag keeps weekdays aligned: 0%.
  const w = series("2024-01-01", "2026-12-01", (day) => ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) ? 50 : 100));
  near(changeOnYear(w, "2026-12-01", 7), 0);
  near(changeOnYear(w, "2026-12-01", 1), 0);
});

test("changes need 80% of the days paired, else null", () => {
  const d = series("2025-01-01", "2026-12-01", () => 100);
  d.v[d.v.length - 1] = null;
  near(changeOnYear(d, "2026-12-01", 7), 0); // 6 of 7 pairs: enough
  d.v[d.v.length - 2] = null;
  assert.equal(changeOnYear(d, "2026-12-01", 7), null, "5 of 7 is under 80%");
  // A missing day a year earlier drops the pair too.
  const e = series("2025-01-01", "2026-12-01", (day) => (day >= "2026-01-01" ? 120 : 100));
  e.v[e.v.length - 1 - 364] = null;
  near(pairedChange(e.v, e.v.length - 1, 7, [364]), 0.2);
});

test("3-year average: the mean of the same days 52, 104 and 156 weeks earlier", () => {
  // Each year +10 a day: 2023 = 100, 2024 = 110, 2025 = 120, 2026 = 130 (by 364-day blocks from a Monday).
  const start = "2023-01-02";
  const d = series(start, "2026-12-01", (_day, i) => 100 + 10 * Math.floor(i / 364));
  const end = "2026-12-01";
  const i = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  const cur = 100 + 10 * Math.floor(i / 364);
  near(changeOn3Years(d, end, 7), cur / (cur - 20) - 1);
  assert.equal(changeOn3Years(series("2025-01-01", end, () => 1), end), null, "no history 156 weeks back");
});

test("year to date: 1 Jan to the day against the same calendar days, leap days kept", () => {
  // 2024 is a leap year: 1 Jan to 1 Mar is 61 days in 2024, 60 in 2025.
  const d = series("2024-01-01", "2025-03-01", () => 10);
  const y = yearToDate(d, "2025-03-01");
  assert.equal(y.total, 600);
  near(y.change, 600 / 610 - 1);
  assert.equal(sameDayLastYear("2024-02-29"), "2023-02-28");
  assert.equal(sameDayLastYear("2026-12-01"), "2025-12-01");
  // Weekday choice does not matter for year to date: calendar days.
  const e = series("2025-01-01", "2026-12-01", (day) => (day >= "2026-01-01" ? 103 : 100));
  near(yearToDate(e, "2026-12-01").change, 0.03);
});

test("52-week range: lowest and highest of the last 364 days", () => {
  const d = series("2025-01-01", "2026-12-01", (day) => (day === "2025-12-25" ? 50 : day === "2026-07-20" ? 200 : day === "2025-12-01" ? 1 : 100));
  const r = range52(d, "2026-12-01")!;
  assert.equal(r.low, 50);
  assert.equal(r.lowDay, "2025-12-25");
  assert.equal(r.high, 200);
  assert.equal(r.now, 100);
});

test("hours: high, low, mean over 14 days, changes on the hour, day and week before", () => {
  const mw = Array.from({ length: 400 }, (_, i) => 100 + (i % 24));
  mw[399] = 150;
  const h = hourStats("2026-11-16T01:00:00Z", mw)!;
  assert.equal(h.mw.length, 336);
  assert.equal(h.high!.mw, 150);
  assert.equal(h.low!.mw, 100);
  assert.equal(h.last!.hour, "2026-12-02T16:00:00Z");
  near(h.last!.h1, 150 / (100 + (398 % 24)) - 1);
  near(h.last!.h24, 150 / (100 + (375 % 24)) - 1);
});

test("year chart: 1 Mar is always day 60, three earlier years in the band, smoothing", () => {
  assert.equal(dayOfYear("2025-03-01"), 60);
  assert.equal(dayOfYear("2024-03-01"), 60);
  assert.equal(dayOfYear("2024-02-29"), 59);
  assert.deepEqual(smooth([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  const d = series("2023-01-01", "2026-03-10", (day) => Number(day.slice(0, 4)) - 2000);
  const y = yearLines(d, "2026-03-10", 1);
  assert.deepEqual(y.lines.map((l) => l.year), [2026, 2025, 2024, 2023]);
  assert.equal(y.lines[0]!.v[dayOfYear("2026-03-10")], 26);
  assert.equal(y.lines[0]!.v[dayOfYear("2026-03-11")], null);
  assert.equal(y.band.lo[10], 23);
  assert.equal(y.band.hi[10], 25);
  near(y.onYear[dayOfYear("2026-02-01")], 26 / 25 - 1);
});

test("buildResponse: latest day, the week grid on the latest end, rounded daily values", () => {
  const d = series("2023-01-01", "2026-12-01", () => 1000.4);
  const res = buildResponse(
    [
      { id: "US48", label: "Lower 48 states", kind: "power", daily: d, hourly: null },
      { id: "TSA", label: "Air passengers", kind: "air", daily: series("2025-01-01", "2026-11-30", () => 2), hourly: null },
    ],
    { source: "cache", notes: [], fetchedAt: "2026-12-02T18:00:00Z" },
  );
  assert.equal(res.asOf.power, "2026-12-01");
  assert.equal(res.asOf.air, "2026-11-30");
  assert.equal(res.weekEnds.length, 52);
  assert.equal(res.weekEnds[51], "2026-12-01");
  assert.equal(res.series[0]!.daily.v[0], 1000);
  near(res.series[0]!.d7, 0);
  assert.equal(res.series[1]!.weeks[51], null, "air ends a day before the grid's last week");
});

test("formats", () => {
  assert.equal(formatPct(-0.0234), "−2.3%");
  assert.equal(formatPct(0.003), "+0.3%");
  assert.equal(formatPct(0.00001), "0.0%");
  assert.equal(formatEnergy(11_090_000), "11.09 TWh");
  assert.equal(formatEnergy(231_400), "231 GWh");
  assert.equal(formatPeople(2_209_122), "2.21M");
  assert.equal(formatPeople(825_784_362), "826M");
});

// Run: node node_modules/.pnpm/tsx@4.22.4/node_modules/tsx/dist/cli.mjs --test apps/web/lib/chokepoints/stats.test.ts
// The chokepoint card numbers (lib/chokepoints/stats.ts): windows, the partial newest day, gaps, the tanker
// change and the display helpers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, avgText, chokepointOrder, chokepointStats, isPartialDay, signedPct, type DailyRow } from "./stats";

/** `totals` as consecutive days ending on `end`, tankers a third of the total unless given. */
function days(end: string, totals: number[], tankers?: number[]): DailyRow[] {
  return totals.map((total, i) => ({ date: addDays(end, i - totals.length + 1), total, tanker: tankers?.[i] ?? Math.round(total / 3) }));
}

test("Bosporus, 29 Nov 2026: a newest day of 1 after ~50 a day is partial and left out", () => {
  // PortWatch's real totals for 22 to 29 Nov 2026.
  const rows = days("2026-11-29", [69, 51, 64, 43, 59, 52, 34, 1], [12, 16, 15, 13, 26, 13, 10, 1]);
  assert.equal(isPartialDay(rows), true);
  const s = chokepointStats(rows, 10);
  assert.deepEqual(s.lastDay, { date: "2026-11-28", total: 34, tanker: 10 });
  assert.deepEqual(s.partial, { date: "2026-11-29", total: 1 });
  // 7 days ending 28 Nov: 22 to 28 Nov.
  assert.equal(s.avg7!.toFixed(1), "53.1");
  assert.equal(s.tanker7, 15);
  // The series ends on the anchor too; days before the data are null.
  assert.equal(s.series.from, "2026-11-19");
  assert.deepEqual(s.series.totals, [null, null, null, 69, 51, 64, 43, 59, 52, 34]);
});

test("a route that is really quiet (Hormuz, 0 to 4 a day) is not flagged", () => {
  const rows = days("2026-11-29", [4, 1, 1, 0, 1, 2, 3, 2, 3]);
  assert.equal(isPartialDay(rows), false);
  const s = chokepointStats(rows);
  assert.equal(s.partial, null);
  assert.equal(s.lastDay!.date, "2026-11-29");
  assert.equal(s.lastDay!.total, 3);
});

test("a normal dip is not partial; under a quarter of the median is", () => {
  assert.equal(isPartialDay(days("2026-11-29", [40, 42, 38, 41, 44, 39, 40, 12])), false);
  assert.equal(isPartialDay(days("2026-11-29", [40, 42, 38, 41, 44, 39, 40, 9])), true);
  // Too little history to judge.
  assert.equal(isPartialDay(days("2026-11-29", [40, 42, 1])), false);
});

test("7-day and 1-year windows are calendar days ending on the anchor", () => {
  // 400 days: 10 a day, then the last 7 at 20; tankers 4, then 2.
  const totals = [...Array<number>(393).fill(10), ...Array<number>(7).fill(20)];
  const tankers = [...Array<number>(393).fill(4), ...Array<number>(7).fill(2)];
  const s = chokepointStats(days("2026-11-28", totals, tankers));
  assert.equal(s.avg7, 20);
  // 358 days at 10 and 7 at 20 in the 365-day window; older rows are outside it.
  assert.equal(s.avg365, (358 * 10 + 7 * 20) / 365);
  assert.equal(s.tanker7, 2);
  assert.equal(s.tanker365, (358 * 4 + 7 * 2) / 365);
  assert.equal(s.tankerVsYearPct, (2 / ((358 * 4 + 14) / 365) - 1) * 100);
  assert.equal(s.series.totals.length, 90);
});

test("a day missing from the source is left out of the mean, not counted as zero", () => {
  const rows = days("2026-11-28", [10, 10, 10, 10, 10, 10, 10]).filter((r) => r.date !== "2026-11-25");
  const s = chokepointStats(rows, 7);
  assert.equal(s.avg7, 10);
  assert.deepEqual(s.series.totals, [10, 10, 10, null, 10, 10, 10]);
});

test("unsorted input and duplicate dates are normalised", () => {
  const rows: DailyRow[] = [
    { date: "2026-11-28", total: 5, tanker: 1 },
    { date: "2026-11-27", total: 3, tanker: 1 },
    { date: "2026-11-28", total: 7, tanker: 2 },
  ];
  const s = chokepointStats(rows);
  assert.deepEqual(s.lastDay, { date: "2026-11-28", total: 7, tanker: 2 });
  assert.equal(s.avg7, 5);
});

test("no tankers in the year gives no tanker change; no rows gives nothing", () => {
  assert.equal(chokepointStats(days("2026-11-28", [3, 3, 3], [0, 0, 0])).tankerVsYearPct, null);
  const empty = chokepointStats([]);
  assert.equal(empty.lastDay, null);
  assert.equal(empty.avg7, null);
  assert.deepEqual(empty.series.totals, []);
});

test("display: signed percent with a real minus sign, averages, key routes first", () => {
  assert.equal(signedPct(-29.4), "−29%");
  assert.equal(signedPct(12.5), "+13%");
  assert.equal(signedPct(0.2), "0%");
  assert.equal(signedPct(null), "");
  assert.equal(avgText(43.43), "43.4");
  assert.equal(avgText(1204.2), "1,204");
  const ids = ["chokepoint10", "chokepoint1", "chokepoint7", "chokepoint3", "chokepoint6"].sort(chokepointOrder);
  assert.deepEqual(ids, ["chokepoint6", "chokepoint3", "chokepoint1", "chokepoint7", "chokepoint10"]);
});

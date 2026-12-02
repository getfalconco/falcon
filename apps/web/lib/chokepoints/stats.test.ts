// Run: node node_modules/.pnpm/tsx@4.22.4/node_modules/tsx/dist/cli.mjs --test apps/web/lib/chokepoints/stats.test.ts
// The chokepoint card numbers (lib/chokepoints/stats.ts): windows, the partial newest day, gaps, the tanker
// change, the display helpers and the AIS nowcast merge (PortWatch first, nowcast after it).
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, avgText, chokepointOrder, chokepointStats, isPartialDay, lastCompleteDate, nowcastInfo, signedPct, type DailyRow, type NowcastDay } from "./stats";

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

/** Nowcast days: estimate = raw * 2 when ok. */
const nc = (date: string, raw: number, status: NowcastDay["status"] = "ok"): NowcastDay => ({
  date,
  raw,
  rawTanker: Math.round(raw / 3),
  estimate: status === "ok" ? raw * 2 : null,
  tankerEstimate: status === "ok" ? Math.round(raw / 3) * 2 : null,
  factor: status === "ok" ? 2 : null,
  status,
});

test("nowcast: preliminary days fill in after PortWatch's last complete day, up to `through`", () => {
  const pw = days("2026-11-28", [50, 50, 50, 50, 50, 50, 50]);
  const now = [nc("2026-11-27", 10), nc("2026-11-28", 10), nc("2026-11-29", 20), nc("2026-11-30", 21), nc("2026-12-01", 22), nc("2026-12-02", 5)];
  const s = chokepointStats(pw, 10, now, "2026-12-01");
  // PortWatch's own 27 and 28 Nov win; 29 Nov to 1 Dec are the nowcast's; 2 Dec is after `through`.
  assert.deepEqual(s.lastDay, { date: "2026-12-01", total: 44, tanker: 14, preliminary: true });
  assert.deepEqual(s.series.totals, [50, 50, 50, 50, 50, 50, 50, 40, 42, 44]);
  assert.equal(s.series.preliminaryFrom, "2026-11-29");
  assert.equal(s.avg7!.toFixed(2), ((50 * 4 + 40 + 42 + 44) / 7).toFixed(2));
});

test("nowcast: a day PortWatch publishes later replaces the preliminary number", () => {
  const now = [nc("2026-11-29", 20), nc("2026-11-30", 21)];
  const before = chokepointStats(days("2026-11-28", [50, 50, 50, 50, 50, 50, 50]), 3, now, "2026-11-30");
  assert.deepEqual(before.series.totals, [50, 40, 42]);
  const after = chokepointStats(days("2026-11-29", [50, 50, 50, 50, 50, 50, 50, 55]), 3, now, "2026-11-30");
  assert.deepEqual(after.series.totals, [50, 55, 42]);
  assert.equal(after.series.preliminaryFrom, "2026-11-30");
  // PortWatch through the last nowcast day: nothing preliminary is left.
  const final = chokepointStats(days("2026-11-30", [50, 50, 50, 50, 50, 50, 50, 55, 56]), 3, now, "2026-11-30");
  assert.deepEqual(final.lastDay, { date: "2026-11-30", total: 56, tanker: Math.round(56 / 3) });
  assert.equal(final.series.preliminaryFrom, undefined);
});

test("nowcast: PortWatch's partial newest day is replaced by the nowcast for that date", () => {
  const pw = days("2026-11-29", [69, 51, 64, 43, 59, 52, 34, 1]);
  const s = chokepointStats(pw, 3, [nc("2026-11-29", 25), nc("2026-11-30", 26)], "2026-11-30");
  assert.equal(s.partial, null);
  assert.deepEqual(s.series.totals, [34, 50, 52]);
  assert.equal(lastCompleteDate(pw), "2026-11-28");
  // Without a nowcast for 29 Nov the partial day is still named and left out.
  const t = chokepointStats(pw, 3, [nc("2026-11-30", 26)], "2026-11-30");
  assert.deepEqual(t.partial, { date: "2026-11-29", total: 1 });
  assert.deepEqual(t.series.totals, [34, null, 52]);
});

test("nowcast: insufficient or incomplete days add no number; the summary says why", () => {
  const pw = days("2026-11-28", [3, 1, 3, 3, 4, 4, 1]);
  const now = [nc("2026-11-29", 0, "insufficient"), nc("2026-11-30", 1, "insufficient"), nc("2026-12-01", 0, "incomplete")];
  const s = chokepointStats(pw, 3, now, "2026-11-30");
  assert.deepEqual(s, chokepointStats(pw, 3));
  const info = nowcastInfo(now, lastCompleteDate(pw), "2026-11-30", { factor: null, overlapDays: 3, share: null, reason: "3 overlap days with PortWatch, need 7" });
  assert.equal(info.status, "insufficient");
  assert.equal(info.days.length, 2);
  assert.match(info.reason, /overlap days/);
  assert.equal(nowcastInfo([], "2026-11-28", "2026-11-30", null).status, "none");
  const ok = nowcastInfo([nc("2026-11-29", 20)], "2026-11-28", "2026-11-30", { factor: 2, overlapDays: 20, share: 0.5, reason: "" });
  assert.equal(ok.status, "ok");
  assert.equal(ok.days[0]!.raw, 20);
});

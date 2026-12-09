// Run: cd apps/web && node <tsx cli> --test lib/admin/spending/aggregate.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  axisLabels,
  dayList,
  dayLineWindow,
  databentoLine,
  fmtPct,
  fmtUsd,
  heatCells,
  monthEnd,
  niceMax,
  projectMonthEnd,
  rangeFor,
  summarize,
  toCsv,
  type DayRow,
  type SpendingResponse,
} from "./aggregate";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("databentoLine maps callers by their prefix", () => {
  assert.equal(databentoLine("options-daily@2026-12-08T20:45Z"), "db-options-daily");
  assert.equal(databentoLine("prices-daily@2026-12-08T20:40Z"), "db-prices-daily");
  assert.equal(databentoLine("backfill-straddle@2026-11-16T19:50Z"), "db-straddle");
  assert.equal(databentoLine("sightings-options@2026-12-01T10:00Z"), "db-sightings-options");
  assert.equal(databentoLine("desk-iv"), "db-desk");
  assert.equal(databentoLine("desk-flow"), "db-desk");
  assert.equal(databentoLine("dev-pcr-probe"), "db-other");
  assert.equal(databentoLine("databento-check@2026-11-16T21:06Z"), "db-other");
});

test("rangeFor: this month, last month, 30 and 90 days", () => {
  assert.deepEqual(rangeFor("month", "2026-12-09"), { from: "2026-12-01", to: "2026-12-31", label: "Dec 1 - Dec 31, 2026" });
  assert.deepEqual(rangeFor("last-month", "2026-12-09"), { from: "2026-11-01", to: "2026-11-30", label: "Nov 1 - Nov 30, 2026" });
  assert.deepEqual(rangeFor("30d", "2026-12-09"), { from: "2026-11-10", to: "2026-12-09", label: "Nov 10 - Dec 9, 2026" });
  assert.equal(rangeFor("90d", "2026-01-15").label, "Oct 18, 2025 - Jan 15, 2026");
  assert.equal(rangeFor("last-month", "2026-01-15").from, "2025-12-01");
  assert.equal(monthEnd("2028-02-10"), "2028-02-29");
});

test("fmtUsd: four decimals under a dollar, two above, thousands separated", () => {
  assert.equal(fmtUsd(0), "$0.00");
  assert.equal(fmtUsd(0.0832), "$0.0832");
  assert.equal(fmtUsd(0.00001), "<$0.0001");
  assert.equal(fmtUsd(12.414), "$12.41");
  assert.equal(fmtUsd(1204), "$1,204.00");
  assert.equal(fmtUsd(-0.0692), "-$0.0692");
  assert.equal(fmtPct(0.374), "37%");
  assert.equal(fmtPct(0.004), "<1%");
  assert.equal(fmtPct(0), "0%");
});

test("projectMonthEnd: a new line runs at its own average, not diluted over 7 days", () => {
  const rows: DayRow[] = [
    // An old line at $1 a day for weeks.
    ...Array.from({ length: 20 }, (_, i) => ({ day: `2026-11-${String(i + 10).padStart(2, "0")}`, line: "db-options-daily" as const, usd: 1, count: 1 })),
    ...["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"].map((day) => ({ day, line: "db-options-daily" as const, usd: 1, count: 1 })),
    // A line that started on Dec 7 at $10 a day.
    { day: "2026-12-07", line: "news-process-auto", usd: 10, count: 100 },
    { day: "2026-12-08", line: "news-process-auto", usd: 10, count: 100 },
    // Today so far.
    { day: "2026-12-09", line: "news-process-auto", usd: 4, count: 40 },
  ];
  const p = projectMonthEnd(rows, "2026-12-09");
  close(p.runRate, 11); // $1 + $10
  close(p.mtd, 8 + 20 + 4);
  // Dec 1-8 ($28) + today at the run rate ($11, more than the $4 so far) + 22 days left at $11.
  close(p.projected, 28 + 11 + 22 * 11);
});

test("projectMonthEnd: today counts as spent when it already passed the run rate; no data projects nothing", () => {
  const rows: DayRow[] = [
    { day: "2026-12-08", line: "news-classify", usd: 1, count: 1 },
    { day: "2026-12-09", line: "news-classify", usd: 5, count: 5 },
  ];
  const p = projectMonthEnd(rows, "2026-12-09");
  close(p.runRate, 1);
  close(p.projected, 1 + 5 + 22);
  assert.deepEqual(projectMonthEnd([], "2026-12-09"), { projected: 0, runRate: 0, mtd: 0 });
});

test("dayLineWindow spreads a per-day line over the 24 hour windows", () => {
  const byDay = new Map([
    ["2026-12-09", 2],
    ["2026-12-08", 4],
    ["2026-12-07", 8],
  ]);
  // 06:00 New York: all of today, three quarters of yesterday.
  close(dayLineWindow(byDay, "2026-12-09", 0.25), 2 + 3);
  // The 24 hours before: a quarter of yesterday, three quarters of the day before.
  close(dayLineWindow(byDay, "2026-12-09", 0.25, 1), 1 + 6);
});

test("niceMax and heatCells", () => {
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(0.9), 1);
  assert.equal(niceMax(13), 20);
  assert.equal(niceMax(22), 25);
  assert.equal(niceMax(40.1), 50);
  assert.deepEqual(heatCells(0, 0, 10, 10), { databento: 0, anthropic: 0 });
  assert.deepEqual(heatCells(9, 1, 10, 10), { databento: 1, anthropic: 9 });
  // A tiny Databento day still fills one cell; a tiny Anthropic part next to it still shows.
  assert.deepEqual(heatCells(0, 0.01, 10, 10), { databento: 1, anthropic: 0 });
  assert.deepEqual(heatCells(0.2, 2, 10, 10), { databento: 1, anthropic: 1 });
  assert.deepEqual(heatCells(30, 0, 10, 10), { databento: 0, anthropic: 10 });
});

const DATA: SpendingResponse = {
  generatedAt: "2026-12-09T17:00:00.000Z",
  today: "2026-12-09",
  todayElapsed: 0.5,
  days: [
    { day: "2026-11-30", line: "db-options-daily", usd: 0.9, count: 2 },
    { day: "2026-12-07", line: "news-process-auto", usd: 6, count: 60 },
    { day: "2026-12-08", line: "news-classify", usd: 1, count: 3000 },
    { day: "2026-12-08", line: "db-options-daily", usd: 1, count: 2 },
    { day: "2026-12-09", line: "news-process-auto", usd: 2, count: 20 },
  ],
  last24h: [
    { line: "news-process-auto", usd: 2, count: 20 },
    { line: "db-options-daily", usd: 1, count: 2 },
  ],
  prev24h: [{ line: "news-classify", usd: 1, count: 3000 }],
  errors: [{ line: "sightings-judge", message: "relation does not exist" }],
  events: [],
  notes: [],
};

test("summarize: totals, shares, windows and the daily average for a source and range", () => {
  const all = summarize(DATA, "all", "2026-12-01", "2026-12-31");
  close(all.total, 10);
  close(all.mtd, 10);
  close(all.last24h, 3);
  close(all.prev24h, 1);
  const auto = all.lines.find((t) => t.line.id === "news-process-auto")!;
  close(auto.usd, 8);
  close(auto.share, 0.8);
  assert.equal(auto.count, 80);
  assert.equal(all.lines.find((t) => t.line.id === "sightings-judge")!.error, "relation does not exist");
  assert.equal(all.lines.find((t) => t.line.id === "help-chat")!.line.tracked, false);
  // From the first day with spend (Dec 7) to today: 3 days.
  assert.equal(all.avgDays, 3);
  close(all.dailyAvg, 10 / 3);
  assert.equal(all.daily.length, 31);
  assert.deepEqual(all.daily[7], { day: "2026-12-08", anthropic: 1, databento: 1 });

  const db = summarize(DATA, "databento", "2026-11-10", "2026-12-09");
  close(db.total, 1.9);
  close(db.last24h, 1);
  close(db.prev24h, 0);
  assert.ok(db.lines.every((t) => t.line.source === "databento"));
  assert.equal(db.avgDays, 10);
});

test("toCsv writes the range's rows for the source, oldest first", () => {
  const csv = toCsv(DATA, "anthropic", "2026-12-01", "2026-12-31");
  assert.equal(
    csv,
    ["day,source,line,count,unit,usd", '2026-12-07,Anthropic,"News Process, auto",60,stories,6.000000', "2026-12-08,Anthropic,News classification,3000,stories,1.000000", '2026-12-09,Anthropic,"News Process, auto",20,stories,2.000000', ""].join(
      "\n",
    ),
  );
});

test("axisLabels: month starts always, regular ticks only where they do not crowd one", () => {
  const days = dayList("2026-10-25", "2026-11-12");
  const got = [...axisLabels(days, 5)].sort((a, b) => a - b).map((i) => days[i]);
  // Oct 25; Oct 30 and Nov 4 sit 2 and 3 days from Nov 1 (closer than 4): dropped; Nov 9.
  assert.deepEqual(got, ["2026-10-25", "2026-11-01", "2026-11-09"]);
});

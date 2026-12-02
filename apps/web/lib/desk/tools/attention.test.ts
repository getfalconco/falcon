import assert from "node:assert/strict";
import test from "node:test";
import { multiples, toTenths, type AttentionSubject } from "@/lib/attention/math";
import { fieldSource, sourceOf } from "../citations";
import { normalizeChart } from "../chart-spec";
import { COMPUTED_LABEL, attentionListResult, attentionSubjectResult, matchSubject, normalAt, peaksOf } from "./attention";
import { deskToolCommand } from "./command";

const id = (q: string) => matchSubject(q)[0]?.subject.id ?? null;

test("subjects match by ticker, name, title and alias, in English and Turkish", () => {
  assert.equal(id("NVDA"), "NVDA");
  assert.equal(id("$NVDA"), "NVDA");
  assert.equal(id("NVDA'ya"), "NVDA");
  assert.equal(id("Nvidia"), "NVDA");
  assert.equal(id("nvidia'nın"), "NVDA");
  assert.equal(id("Nvidai"), "NVDA");
  assert.equal(id("GOOG"), "GOOGL");
  assert.equal(id("Google"), "GOOGL");
  assert.equal(id("BRK.B"), "BRK-B");
  assert.equal(id("Berkshire"), "BRK-B");
  assert.equal(id("Ford"), "F");
  assert.equal(id("F"), "F");
  assert.equal(id("Apple Inc."), "AAPL");
  assert.equal(id("Meta"), "META");
  assert.equal(id("Facebook"), "META");
  assert.equal(id("bitcoin"), "w:Bitcoin");
  assert.equal(id("Altın"), "w:Gold_as_an_investment");
  assert.equal(id("yapay zeka"), "w:Artificial_intelligence");
  assert.equal(id("AI"), "w:Artificial_intelligence");
  assert.equal(id("Hürmüz"), "w:Strait_of_Hormuz");
  assert.equal(id("Strait of Hormuz"), "w:Strait_of_Hormuz");
  assert.equal(id("inflation"), "w:Inflation");
  assert.equal(id("OpenAI"), "w:OpenAI");
  // GameStop is not in the S&P 500 and not curated.
  assert.equal(id("GME"), null);
  assert.equal(id("GameStop"), null);
  assert.equal(id(""), null);
});

/** A subject over `n` days: 100 readers a day with spikes, multiples computed as the server does. */
function subject(n: number, spikes: Record<number, number>): AttentionSubject {
  const views = Array.from({ length: n }, (_, i) => spikes[i] ?? 100 + (i % 3));
  const m = multiples(views).map(toTenths);
  return { id: "NVDA", label: "Nvidia", title: "Nvidia", group: "semis", kind: "company", ticker: "NVDA", sector: "Information Technology", m, v: views, peak: -1, total: views.reduce((a, b) => a + b, 0) };
}

const START = "2025-10-28";
const W = { start: START, end: "2026-12-01", source: "cache", notes: [] };

test("one subject: latest, 7- and 30-day context, peaks, series and chart", () => {
  const n = 400;
  const s = subject(n, { [n - 1]: 450, [n - 3]: 1200, [n - 20]: 300, [n - 200]: 900 });
  const r = attentionSubjectResult(s, { tickers: ["NVDA"] }, W, 90, { query: "NVDA", via: "ticker NVDA" });
  assert.equal(r.latest.date, "2026-12-01");
  assert.equal(r.latest.readers, 450);
  assert.equal(r.latest.normal, 101);
  assert.equal(r.latest.multiple, 4.5);
  assert.equal(r.last7.from, "2026-11-25");
  assert.equal(r.last7.highDays, 2);
  assert.equal(r.last7.maxMultiple, 8);
  assert.equal(r.last7.maxMultipleDate, "2026-11-29");
  assert.equal(r.last30.highDays, 3);
  // Peaks in the window only (the day 200 back is outside 90 days), highest first, capped flagged.
  assert.deepEqual(r.peaks.map((p) => [p.date, p.multiple, p.capped ?? false]), [["2026-11-29", 8, true], ["2026-11-12", 3, false]]);
  assert.deepEqual(r.window.mostReaders, { date: "2026-11-29", readers: 1200 });
  // Two days at the cap: the one with more readers leads.
  const twin = subject(n, { [n - 1]: 900, [n - 10]: 2000 });
  assert.deepEqual(peaksOf(twin, START, n - 90, n - 1).map((p) => p.date), ["2026-11-22", "2026-12-01"]);
  assert.equal(r.series.length, 90);
  assert.equal(r.window.days, 90);
  assert.deepEqual(r.series[89], ["2026-12-01", 450, 4.5]);
  assert.equal(r.subject.article, "https://en.wikipedia.org/wiki/Nvidia");
  assert.match(r.meaning, /not sentiment/);

  // show_chart takes the chart unchanged.
  const chart = normalizeChart(r.chart);
  assert.ok(chart.ok, JSON.stringify(chart));
  assert.equal(r.chart.series.length, 2);
  assert.equal(r.chart.series[0]!.points.length, 90);

  // Citations: readers read Wikimedia; the multiple reads Falcon's computation.
  const base = sourceOf("attention", { subject: "NVDA" }, r);
  assert.match(base.label, /^Wikimedia pageviews/);
  assert.equal(base.as_of, "2026-12-01");
  assert.match(fieldSource(r, "latest.readers", base).label, /^Wikimedia/);
  assert.equal(fieldSource(r, "latest.multiple", base).label, COMPUTED_LABEL);
  assert.equal(fieldSource(r, "peaks[0].multiple", base).label, COMPUTED_LABEL);
  assert.match(fieldSource(r, "last7.avgReaders", base).label, /^Computed by Falcon from Wikimedia/);
});

test("normal needs 30 earlier days; peaks keep a week apart", () => {
  const s = subject(60, { 40: 500, 42: 600, 55: 300 });
  assert.equal(normalAt(s, 10), null);
  assert.equal(normalAt(s, 40), 101);
  assert.deepEqual(peaksOf(s, START, 0, 59).map((p) => p.date), ["2025-12-09", "2025-12-22"]);
});

test("no subject: the day's most-above-normal list", () => {
  const a = subject(120, { 119: 800 });
  const b = { ...subject(120, { 119: 200 }), id: "w:Bitcoin", label: "Bitcoin", title: "Bitcoin", group: "crypto", kind: "topic" as const, ticker: null, sector: null };
  const c = { ...subject(120, {}), id: "AAPL", label: "Apple", title: "Apple_Inc.", ticker: "AAPL" };
  const r = attentionListResult([c, b, a], { ...W, listed: 594 }, 2, null);
  assert.equal(r.day, "2026-02-24");
  assert.equal(r.counted, 3);
  assert.equal(r.highCount, 2);
  assert.deepEqual(r.top.map((t) => [t.label, t.ticker, t.multiple]), [["Nvidia", "NVDA", 7.9], ["Bitcoin", null, 2]]);
  assert.ok(r.top[0]!.avgMultiple7d! > 1);
  assert.match(r.summary, /Nvidia/);
  const base = sourceOf("attention", {}, r);
  assert.match(base.label, /^Wikimedia pageviews/);
  assert.equal(fieldSource(r, "top[0].multiple", base).label, COMPUTED_LABEL);
  assert.match(fieldSource(r, "top[0].readers", base).label, /^Wikimedia/);
});

test("commands: /attention SUBJECT, /attention", () => {
  assert.equal(deskToolCommand("attention", { subject: "NVDA" }).cmd, "/attention NVDA");
  assert.equal(deskToolCommand("attention", { subject: "Strait of Hormuz" }).cmd, '/attention "Strait of Hormuz"');
  assert.equal(deskToolCommand("attention", {}).cmd, "/attention");
  assert.equal(deskToolCommand("attention", { group: "crypto" }).cmd, "/attention --group crypto");
});

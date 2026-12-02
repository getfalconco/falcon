// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/attention/math.test.ts
// The Attention page's numbers: median, the multiple of the 90 days before, the 8x cap, the day summary.
import assert from "node:assert/strict";
import { test } from "node:test";
import { daySummary, formatMultiple, formatReaders, fromTenths, median, multiples, peakIndex, summaryText, toTenths, type AttentionSubject } from "./math";

test("median: odd, even, unsorted, empty", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([10]), 10);
  assert.equal(median([]), null);
});

test("multiple: views over the median of the days before, that day left out", () => {
  // 30 days of 100, then 250: 2.5x. The baseline never includes the day itself.
  const views = [...Array(30).fill(100), 250, 100];
  const m = multiples(views, 90, 8, 30);
  assert.equal(m[29], null, "29 days of history is not enough");
  assert.equal(m[30], 2.5);
  // Day 31: baseline is 30 x 100 and one 250, median still 100.
  assert.equal(m[31], 1);
});

test("multiple: the baseline is a sliding 90-day median", () => {
  // 90 days at 100, then 90 days at 400: once the window holds only 400s the multiple is back to 1.
  const views = [...Array(90).fill(100), ...Array(91).fill(400)];
  const m = multiples(views);
  assert.equal(m[90], 4, "first day of the step: 400 / 100");
  // At day 180 the 90 days before are 90..179, all 400.
  assert.equal(m[180], 1);
  // Matches a plain recomputation everywhere.
  for (let i = 30; i < views.length; i++) {
    const base = views.slice(Math.max(0, i - 90), i);
    assert.equal(m[i], Math.min(8, views[i]! / Math.max(1, median(base)!)), `day ${i}`);
  }
});

test("multiple: capped at 8x, a median under 1 counts as 1, gaps skipped", () => {
  const spike = multiples([...Array(40).fill(10), 5000], 90, 8, 30);
  assert.equal(spike[40], 8);
  const zeros = multiples([...Array(40).fill(0), 3], 90, 8, 30);
  assert.equal(zeros[40], 3, "median 0 -> denominator 1");
  const gaps = multiples([...Array(35).fill(null), ...Array(30).fill(50), 100], 90, 8, 30);
  assert.equal(gaps[64], null, "29 real days before");
  assert.equal(gaps[65], 2, "nulls are not part of the baseline");
  assert.equal(multiples([...Array(40).fill(10), null], 90, 8, 30)[40], null, "no views that day");
});

test("tenths, peak and formats", () => {
  assert.equal(toTenths(1.34), 13);
  assert.equal(toTenths(null), -1);
  assert.equal(fromTenths(13), 1.3);
  assert.equal(fromTenths(-1), null);
  assert.equal(peakIndex([-1, 12, 30, 30, 5]), 3, "the latest on a tie");
  assert.equal(peakIndex([-1, -1]), -1);
  assert.equal(formatReaders(577_512), "577.5K");
  assert.equal(formatReaders(977), "977");
  assert.equal(formatReaders(1_240_000), "1.24M");
  assert.equal(formatMultiple(1.3), "1.3x");
  assert.equal(formatMultiple(8), "8x+");
});

const subject = (id: string, m: number[], v: number[], group = "tech"): AttentionSubject => ({
  id,
  label: id,
  title: id,
  group,
  kind: "company",
  ticker: id,
  sector: null,
  m,
  v,
  peak: peakIndex(m),
  total: v.reduce((a, b) => a + Math.max(0, b), 0),
});

test("day summary: counts at 1.5x or more, readers in all, top list ordered", () => {
  const subjects = [
    subject("A", [10, 19], [100, 977]),
    subject("B", [10, 15], [200, 300]),
    subject("C", [10, 9], [300, 270]),
    subject("D", [10, -1], [50, -1], "geopolitics"),
    subject("E", [10, 15], [10, 400]),
  ];
  const s = daySummary(subjects, 1, "2025-11-28", 3);
  assert.equal(s.counted, 4, "D has no multiple that day");
  assert.equal(s.high, 3, "A 1.9x, B 1.5x, E 1.5x");
  assert.equal(s.readers, 977 + 300 + 270 + 400);
  assert.deepEqual(
    s.top.map((r) => [r.id, r.multiple, r.readers]),
    [
      ["A", 1.9, 977],
      ["E", 1.5, 400],
      ["B", 1.5, 300],
    ],
    "by multiple, then readers",
  );
  assert.equal(s.text, "No subject stood far above its normal. 3 of 4 subjects were at one and a half times their normal or more. 1,947 readers in all.");
});

test("summary sentence: the lead subject by how far it stood out", () => {
  const top = (multiple: number) => [{ id: "X", label: "Strait of Malacca", group: "geopolitics", readers: 10, multiple }];
  assert.match(summaryText({ counted: 10, high: 1, readers: 10, top: top(2.4) }), /^Strait of Malacca led at 2\.4 times its normal\. 1 of 10 subjects was at/);
  assert.match(summaryText({ counted: 10, high: 1, readers: 10, top: top(4.2) }), /^Strait of Malacca stood far above its normal, at 4\.2 times\./);
  assert.match(summaryText({ counted: 10, high: 1, readers: 10, top: top(8) }), /^Strait of Malacca drew 8 times its normal or more\./);
  assert.equal(summaryText({ counted: 0, high: 0, readers: 0, top: [] }), "No readership data for this day.");
});

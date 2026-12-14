// Run: node --import tsx --test ../../apps/web/lib/earnings-estimate.test.ts (from packages/engine)
// The earnings card's no-options form (Falcon's estimate alone: the median of the last 8 reaction moves) and its copy.
import assert from "node:assert/strict";
import { test } from "node:test";
import { nyInstantMs } from "../../../packages/engine/src/study/abnormal.ts";
import { NO_OPTIONS_REASONS, buildEstimateCard, earningsWhen, pct1, type EstimateInputs } from "./earnings-estimate";
import { buildEarningsCard } from "./earnings-move";

// Sunday 2026-11-29 noon New York; the report Thursday 2026-12-03 before the open.
const NOW = nyInstantMs("2026-11-29", 12 * 60);
const HISTORY = [0.02, 0.04, 0.06, 0.08, 0.1, 0.03, 0.05, 0.07, 0.09].map((move, i) => ({ eventDate: `${2024 + Math.floor(i / 4)}-${String((i % 4) * 3 + 1).padStart(2, "0")}-15`, move }));
const base = (): EstimateInputs => ({ ticker: "XYZ", nowMs: NOW, release: { date: "2026-12-03", time: "before_open", estimated: false }, history: HISTORY });

test("pct1: one decimal, <0.1% when it rounds to 0", () => {
  assert.equal(pct1(0.08200094962837172), "8.2%");
  assert.equal(pct1(0.127739876083178), "12.8%");
  assert.equal(pct1(0.03), "3.0%");
  assert.equal(pct1(0.0004), "<0.1%");
  assert.equal(pct1(0), "<0.1%");
});

test("earningsWhen: weekday within a week, the date from a week out, every report time in plain words", () => {
  assert.equal(earningsWhen("2026-12-14", "after_close", 0), "Earnings Monday, after the close");
  assert.equal(earningsWhen("2026-12-15", "before_open", 1), "Earnings Tuesday, before the open");
  assert.equal(earningsWhen("2026-12-17", "during", 3), "Earnings Thursday, during market hours");
  assert.equal(earningsWhen("2026-12-18", "unknown", 4), "Earnings Friday, time not announced");
  assert.equal(earningsWhen("2026-12-21", "after_close", 7), "Earnings Dec 21, after the close");
});

test("the estimate is the median of the last 8 moves before today", () => {
  const { card, reason } = buildEstimateCard(base());
  assert.equal(reason, null);
  // The last 8 of 9: 0.04 ... 0.09, median (0.06 + 0.07) / 2.
  assert.ok(Math.abs(card!.expected - 0.065) < 1e-12);
  assert.equal(card!.moves.length, 8);
  assert.deepEqual([card!.kind, card!.date, card!.time, card!.daysAway], ["estimate", "2026-12-03", "before_open", 4]);
});

test("the same date rules as the full card; too little history gives none", () => {
  assert.equal(buildEstimateCard({ ...base(), release: null }).reason, "no upcoming earnings date");
  assert.equal(buildEstimateCard({ ...base(), release: { date: "2026-12-03", time: "before_open", estimated: true } }).reason, "the earnings date is an estimate");
  assert.equal(buildEstimateCard({ ...base(), release: { date: "2026-12-03", time: "before_open", estimated: false, conflict: true } }).reason, "sources disagree on the earnings date");
  assert.match(buildEstimateCard({ ...base(), release: { date: "2027-01-20", time: "before_open", estimated: false } }).reason!, /not within/);
  assert.equal(buildEstimateCard({ ...base(), history: HISTORY.slice(0, 3) }).reason, "only 3 past earnings reactions");
});

test("the full card's no-options reasons are the ones the estimate stands in for", () => {
  const full = buildEarningsCard({ ...base(), straddle: null, closes: [], skipDays: new Set(), params: null });
  assert.ok(NO_OPTIONS_REASONS.includes(full.reason!));
});

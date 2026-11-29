/**
 * No look-ahead for Phase 1b: c, w, the v2 forecast and its 80% and 50%
 * interval quantiles made on session D (in the backtest and in the live
 * parameters) are identical when the data after D is removed; the
 * Method B daily variance ignores prices after the session before the snapshot.
 * Run from the repo root:
 *   pnpm --dir packages/engine exec node --import tsx --test ../../research/earnings-forecast/model_v2.test.ts
 */

import test from "node:test";
import assert from "node:assert/strict";
import { rng } from "./model.ts";
import { C_GRID, W_GRID, dailyVariance, eventImpliedA, eventImpliedB, fitCW, liveParams, predictV2, totalVar, v2Forecast, K, type V2In } from "./model_v2.ts";

function synthetic(seed: number): V2In[] {
  const rand = rng(seed);
  const out: V2In[] = [];
  const day = (i: number) => new Date(Date.UTC(2025, 0, 2) + i * 86_400_000).toISOString().slice(0, 10);
  for (let t = 0; t < 120; t++) {
    const vol = 0.02 + 0.08 * rand();
    for (let q = 0; q < 8; q++) {
      const i = q * 91 + Math.floor(rand() * 30);
      const y = Math.abs(vol * (rand() * 2 - 1) * 1.5);
      out.push({ id: `T${t}:${day(i + 1)}`, snapshot: day(i), eventDate: day(i + 1), ie: vol * (0.7 + 0.6 * rand()), naive: rand() < 0.1 ? null : vol * (0.5 + rand()), realized: y, eligible: rand() > 0.03 });
    }
  }
  return out;
}

function cut(evs: readonly V2In[], d: string): V2In[] {
  return evs.filter((e) => e.snapshot <= d).map((e) => (e.eventDate > d ? { ...e, realized: null, eligible: false } : e));
}

test("c, w, v2 and the 80% and 50% interval quantiles for session D do not change when data after D is removed", () => {
  const evs = synthetic(3);
  const full = new Map(predictV2(evs).preds.map((p) => [p.id, p]));
  const snaps = [...new Set(evs.map((e) => e.snapshot))].sort();
  let checked = 0;
  let withInterval = 0;
  let cwSeen = new Set<string>();
  for (const d of snaps.filter((_, i) => i % 7 === 0)) {
    for (const p of predictV2(cut(evs, d)).preds) {
      if (evs.find((e) => e.id === p.id)!.snapshot !== d) continue;
      assert.deepEqual(p, full.get(p.id), `${p.id} made on ${d} changed`);
      checked++;
      if (p.lo !== null) {
        withInterval++;
        // The 50% interval exists with the 80% one and sits inside it.
        assert.ok(p.lo50 !== null && p.hi50 !== null, `${p.id} has no 50% interval`);
        assert.ok(p.lo <= p.lo50 && p.lo50 <= p.hi50 && p.hi50 <= p.hi!, `${p.id} intervals out of order`);
      } else assert.equal(p.lo50, null);
      if (p.c !== null) cwSeen.add(`${p.c}/${p.w}`);
    }
  }
  assert.ok(checked > 100, `only ${checked} checked`);
  assert.ok(withInterval > 30, `only ${withInterval} with an interval`);
  assert.ok(cwSeen.size >= 1);
});

test("a changed future outcome leaves every earlier c, w, v2 and both intervals unchanged", () => {
  const evs = synthetic(5);
  const base = predictV2(evs).preds;
  const sorted = [...evs].filter((e) => e.eligible && e.ie !== null && e.naive !== null).sort((a, b) => (a.eventDate < b.eventDate ? -1 : 1));
  const mid = sorted[Math.floor(sorted.length * 0.6)]!;
  const bumped = evs.map((e) => (e.id === mid.id ? { ...e, realized: e.realized! * 40 + 0.5 } : e));
  const after = new Map(predictV2(bumped).preds.map((p) => [p.id, p]));
  let later = 0;
  for (const p of base) {
    const snap = evs.find((e) => e.id === p.id)!.snapshot;
    if (snap <= mid.eventDate) assert.deepEqual(after.get(p.id), p, `${p.id} changed`);
    else if (JSON.stringify(after.get(p.id)) !== JSON.stringify(p)) later++;
  }
  assert.ok(later > 0, "the outcome should feed later intervals");
});

test("live parameters for session D use only data known before D and match the backtest's own forecasts", () => {
  const evs = synthetic(7);
  const snaps = [...new Set(evs.map((e) => e.snapshot))].sort();
  const full = new Map(predictV2(evs).preds.map((p) => [p.id, p]));
  const prevDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let checked = 0;
  for (const d of snaps.filter((_, i) => i % 9 === 0)) {
    const live = liveParams(evs, d);
    // Removing everything from D on, or changing every outcome from D on, changes nothing.
    assert.deepEqual(liveParams(cut(evs, prevDay(d)), d), live, `live params for ${d} changed when later data was removed`);
    const bumped = evs.map((e) => (e.eventDate >= d && e.realized !== null ? { ...e, realized: e.realized * 7 + 0.3 } : e));
    assert.deepEqual(liveParams(bumped, d), live, `live params for ${d} changed with a later outcome`);
    if (!live) continue;
    assert.ok(live.qLo < live.qLo50 && live.qLo50 < live.qHi50 && live.qHi50 < live.qHi);
    // The same numbers as the backtest's forecast for an event made on D.
    for (const e of evs.filter((x) => x.snapshot === d && x.ie !== null && x.naive !== null)) {
      const p = full.get(e.id)!;
      const f = v2Forecast(e.ie!, e.naive!, live);
      for (const [a, b] of [[f.v2, p.v2], [f.lo, p.lo], [f.hi, p.hi], [f.lo50, p.lo50], [f.hi50, p.hi50]] as const) assert.ok(b !== null && Math.abs(a - b) < 1e-12, `${e.id}: ${a} vs ${b}`);
      checked++;
    }
  }
  assert.ok(checked > 20, `only ${checked} checked`);
});

test("fits use only events before the month and follow the grid", () => {
  const evs = synthetic(9);
  const { fits } = predictV2(evs);
  for (const f of fits) {
    if (f.c === null) continue;
    assert.ok(C_GRID.includes(f.c) && W_GRID.includes(f.w!));
    const n = evs.filter((e) => e.eligible && e.ie !== null && e.naive !== null && e.realized !== null && e.eventDate < `${f.month}-01`).length;
    assert.equal(f.nFit, n);
  }
  // Exact data: y = 0.5 ie, naive useless -> c = 0.5, w = 1.
  const rows = Array.from({ length: 50 }, (_, i) => ({ ie: 0.02 + i * 0.001, naive: 0.3, y: 0.5 * (0.02 + i * 0.001) }));
  assert.deepEqual({ c: fitCW(rows).c, w: fitCW(rows).w }, { c: 0.5, w: 1 });
});

test("Method B variance ignores prices after the session before the snapshot", () => {
  const rand = rng(1);
  const closes: Array<{ date: string; close: number }> = [];
  let p = 50;
  for (let i = 0; i < 60; i++) {
    p *= 1 + (rand() - 0.5) * 0.04;
    closes.push({ date: new Date(Date.UTC(2025, 2, 1) + i * 86_400_000).toISOString().slice(0, 10), close: p });
  }
  const prevOf = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const last = closes[40]!.date;
  const a = dailyVariance(closes, prevOf, last, new Set([closes[35]!.date]));
  const changed = closes.map((c, i) => (i > 40 ? { ...c, close: c.close * 3 } : c));
  const b = dailyVariance(changed, prevOf, last, new Set([closes[35]!.date]));
  assert.deepEqual(a, b);
  assert.equal(a!.n, 20);
});

test("event-only implied move algebra", () => {
  // Straddle 8% over 5 sessions with s = 1.5% a day: E^2 = V1 - 4 s^2.
  const v1 = totalVar(0.08);
  const b = eventImpliedB(0.08, 5, 0.015 ** 2);
  assert.ok(Math.abs(b.e2 - (v1 - 4 * 0.015 ** 2)) < 1e-15);
  assert.ok(Math.abs(b.move - K * Math.sqrt(b.e2)) < 1e-15);
  // T1 = 1: nothing removed.
  assert.ok(Math.abs(eventImpliedB(0.08, 1, 0.01).move - 0.08) < 1e-12);
  // Too much daily variance: fallback to the raw straddle.
  assert.deepEqual(eventImpliedB(0.03, 10, 0.02 ** 2).fallback, true);
  // Method A recovers s^2 and E^2 exactly.
  const s2 = 0.012 ** 2;
  const e2 = 0.06 ** 2;
  const a = eventImpliedA(4 * s2 + e2, 5, 14 * s2 + e2, 15, 0.1);
  assert.ok(Math.abs(a.s2 - s2) < 1e-15 && Math.abs(a.e2 - e2) < 1e-15);
});

/**
 * No look-ahead: predictions made on session D are identical whether or not
 * the data dated after D exists. Run from the repo root:
 *   pnpm --dir packages/engine exec node --import tsx --test ../../research/earnings-forecast/model.test.ts
 */

import test from "node:test";
import assert from "node:assert/strict";
import { predict, truncateAt, quantileSorted, wilson, rng, type HistMove, type Target } from "./model.ts";

/** A synthetic universe: 60 tickers in 4 sectors, quarterly releases over ~3 years of sessions. */
function synthetic(seed: number): { targets: Target[]; history: HistMove[] } {
  const rand = rng(seed);
  const day = (i: number) => new Date(Date.UTC(2024, 0, 2) + i * 86_400_000).toISOString().slice(0, 10);
  const targets: Target[] = [];
  const history: HistMove[] = [];
  for (let t = 0; t < 60; t++) {
    const ticker = `T${t}`;
    const sector = `S${t % 4}`;
    const vol = 0.03 + 0.08 * rand();
    for (let q = 0; q < 12; q++) {
      const i = q * 91 + Math.floor(rand() * 20);
      const eventDate = day(i + 1);
      const move = Math.abs(vol * (rand() * 2 - 1) * 1.6);
      history.push({ ticker, eventDate, move });
      if (q >= 4) {
        const implied = vol * (0.8 + 0.6 * rand());
        targets.push({ id: `${ticker}:${eventDate}`, ticker, sector, snapshot: day(i), eventDate, implied, realized: move, eligible: rand() > 0.05 });
      }
    }
  }
  return { targets, history };
}

test("predictions for session D do not change when data after D is removed", () => {
  const { targets, history } = synthetic(7);
  const full = new Map(predict(targets, history).map((p) => [p.id, p]));
  const snaps = [...new Set(targets.map((t) => t.snapshot))].sort();
  let checked = 0;
  let scored = 0;
  for (const d of snaps.filter((_, i) => i % 5 === 0)) {
    const cut = truncateAt(targets, history, d);
    const preds = predict(cut.targets, cut.history);
    for (const p of preds) {
      const t = targets.find((x) => x.id === p.id)!;
      if (t.snapshot !== d) continue;
      assert.deepEqual(p, full.get(p.id), `prediction ${p.id} made on ${d} changed`);
      checked++;
      if (p.falcon !== null) scored++;
    }
  }
  assert.ok(checked > 50, `only ${checked} predictions checked`);
  assert.ok(scored > 20, `only ${scored} warmed-up predictions checked`);
});

test("a future outcome that changes leaves earlier predictions unchanged, and moves later ones", () => {
  const { targets, history } = synthetic(11);
  const base = predict(targets, history);
  const last = [...targets].sort((a, b) => (a.eventDate < b.eventDate ? 1 : -1))[0]!;
  const bumped = targets.map((t) => (t.id === last.id ? { ...t, realized: (t.realized ?? 0) * 10 } : t));
  const after = new Map(predict(bumped, history).map((p) => [p.id, p]));
  for (const p of base) assert.deepEqual(after.get(p.id), p);
  // Sanity: a mid-sample outcome change does move some later prediction.
  const mid = [...targets].filter((t) => t.eligible).sort((a, b) => (a.eventDate < b.eventDate ? -1 : 1))[Math.floor(targets.length / 2)]!;
  const bumped2 = targets.map((t) => (t.id === mid.id ? { ...t, realized: (t.realized ?? 0) * 50 + 1 } : t));
  const after2 = new Map(predict(bumped2, history).map((p) => [p.id, p]));
  const changed = base.filter((p) => JSON.stringify(after2.get(p.id)) !== JSON.stringify(p));
  assert.ok(changed.length > 0);
  for (const p of changed) assert.ok(targets.find((t) => t.id === p.id)!.snapshot > mid.eventDate, `${p.id} changed though made before ${mid.eventDate}`);
});

test("shrinkage, warm-up and naive minimum follow the spec", () => {
  const mk = (i: number, ticker: string, sector: string, implied: number, realized: number): Target => {
    const d = new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    const e = new Date(Date.UTC(2025, 0, 1) + (i + 1) * 86_400_000).toISOString().slice(0, 10);
    return { id: `${ticker}:${e}`, ticker, sector, snapshot: d, eventDate: e, implied, realized, eligible: true };
  };
  // 100 past events in sector A with r = 0.5; then one target in A whose stock has 2 past r of 1.0.
  const ts: Target[] = [];
  for (let i = 0; i < 98; i++) ts.push(mk(i * 2, `P${i}`, "A", 0.1, 0.05));
  ts.push(mk(300, "X", "A", 0.1, 0.1), mk(302, "X", "A", 0.1, 0.1), mk(400, "X", "A", 0.1, 0.07));
  const hist: HistMove[] = [0.01, 0.02, 0.03, 0.04].map((m, i) => ({ ticker: "X", eventDate: `2024-0${i + 1}-15`, move: m }));
  const p = predict(ts, hist);
  assert.equal(predict(ts, hist.slice(1)).find((q) => q.id === ts[ts.length - 1]!.id)!.naive, null, "fewer than 4 past moves: no naive forecast");
  const x = p.find((q) => q.id === ts[ts.length - 1]!.id)!;
  assert.equal(x.universeN, 100);
  assert.equal(x.warm, true);
  assert.equal(x.nStock, 2);
  assert.ok(Math.abs(x.k! - (2 * 1 + 8 * 0.5) / 10) < 1e-12);
  assert.equal(x.pool, "sector");
  assert.ok(Math.abs(x.naive! - 0.025) < 1e-12);
  const early = p.find((q) => q.id === ts[10]!.id)!;
  assert.equal(early.warm, false);
  assert.equal(early.falcon, null);
});

test("helpers", () => {
  assert.equal(quantileSorted([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantileSorted([1, 2, 3, 4, 5], 0.1), 1.4);
  const w = wilson(80, 100);
  assert.ok(w.lo > 0.70 && w.lo < 0.72);
});

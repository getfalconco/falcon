/**
 * Earnings move forecast, Phase 1b: the event-only implied move and Falcon v2.
 * Pure: no fs, no network, no clock.
 *
 *   V = ((straddle / spot) / 0.798)^2          total variance to an expiry
 *   Method A: V1 = (T1 - 1) s^2 + E^2, V2 = (T2 - 1) s^2 + E^2  (two expiries)
 *   Method B: s^2 = daily variance of the 20 latest non-earnings close-to-close
 *             returns known before the snapshot; E^2 = V1 - (T1 - 1) s^2
 *   event implied move = 0.798 sqrt(E^2); E^2 <= 0 falls back to the raw straddle.
 *
 *   Falcon v2 = w (c x event implied) + (1 - w) naive, with c and w universe
 *   wide, refit at the start of each calendar month on past events only
 *   (reaction session before the month's first day), grid c 0.30..1.50 by
 *   0.05, w 0..1 by 0.05, minimizing MAE. Its 80% interval: v2 x exp of the
 *   10th / 90th percentiles of log(realized / v2) over past events' own
 *   point-in-time v2 forecasts (reaction session before the snapshot).
 */

import { quantileSorted } from "./model.ts";

export const K = Math.sqrt(2 / Math.PI); // 0.798
export const V2_PARAMS = { minFit: 100, minResid: 100, sigmaDays: 20, sigmaMin: 15 } as const;
export const C_GRID = Array.from({ length: 25 }, (_, i) => Math.round((0.3 + 0.05 * i) * 100) / 100);
export const W_GRID = Array.from({ length: 21 }, (_, i) => Math.round(0.05 * i * 100) / 100);

export type EventImplied = { move: number; e2: number; fallback: boolean };

/** Total variance from a straddle fraction. Pure. */
export const totalVar = (straddleFrac: number) => (straddleFrac / K) ** 2;

/** Method B: one expiry and the stock's own daily variance. Pure. */
export function eventImpliedB(straddleFrac: number, t1: number, s2: number): EventImplied {
  const e2 = totalVar(straddleFrac) - (t1 - 1) * s2;
  return e2 > 0 ? { move: K * Math.sqrt(e2), e2, fallback: false } : { move: straddleFrac, e2, fallback: true };
}

/** Method A: two expiries (T2 > T1 sessions). Pure. */
export function eventImpliedA(v1: number, t1: number, v2: number, t2: number, straddleFrac: number): EventImplied & { s2: number } {
  const s2 = (v2 - v1) / (t2 - t1);
  const e2 = v1 - (t1 - 1) * s2;
  return e2 > 0 ? { move: K * Math.sqrt(e2), e2, fallback: false, s2 } : { move: straddleFrac, e2, fallback: true, s2 };
}

/**
 * Daily variance (mean squared close-to-close return) of the latest `n`
 * returns ending on or before `lastSession`, skipping returns on reaction
 * days and split days and returns across a missing session. `closes` is the
 * stock's sessions oldest first. Null with fewer than `min` returns. Pure.
 */
export function dailyVariance(
  closes: ReadonlyArray<{ date: string; close: number }>,
  prevOf: (d: string) => string,
  lastSession: string,
  skip: ReadonlySet<string>,
  n: number = V2_PARAMS.sigmaDays,
  min: number = V2_PARAMS.sigmaMin,
): { s2: number; n: number } | null {
  const out: number[] = [];
  let i = closes.length - 1;
  while (i > 0 && closes[i]!.date > lastSession) i--;
  for (; i > 0 && out.length < n; i--) {
    const a = closes[i - 1]!;
    const b = closes[i]!;
    if (b.date > lastSession || skip.has(b.date) || prevOf(b.date) !== a.date || !(a.close > 0) || !(b.close > 0)) continue;
    const r = b.close / a.close - 1;
    out.push(r * r);
  }
  if (out.length < min) return null;
  return { s2: out.reduce((x, y) => x + y, 0) / out.length, n: out.length };
}

/** One event as Falcon v2 sees it. */
export type V2In = {
  id: string;
  snapshot: string;
  eventDate: string;
  /** Event-only implied move (fraction), null when unavailable. */
  ie: number | null;
  /** Naive forecast (Phase 1, point in time), null when unavailable. */
  naive: number | null;
  realized: number | null;
  eligible: boolean;
};

export type V2Out = { id: string; month: string; c: number | null; w: number | null; nFit: number; v2: number | null; lo: number | null; hi: number | null; nResid: number };
export type MonthFit = { month: string; nFit: number; c: number | null; w: number | null; mae: number | null };

/** Grid search of c and w minimizing MAE. Ties keep the first (smallest c, then smallest w). Pure. */
export function fitCW(rows: ReadonlyArray<{ ie: number; naive: number; y: number }>): { c: number; w: number; mae: number } {
  let best = { c: C_GRID[0]!, w: W_GRID[0]!, mae: Infinity };
  for (const c of C_GRID) {
    for (const w of W_GRID) {
      let s = 0;
      for (const r of rows) s += Math.abs(w * c * r.ie + (1 - w) * r.naive - r.y);
      const mae = s / rows.length;
      if (mae < best.mae - 1e-15) best = { c, w, mae };
    }
  }
  return best;
}

const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

/** Falcon v2 for every event with ie and naive. Point in time throughout. Pure. */
export function predictV2(events: readonly V2In[]): { preds: V2Out[]; fits: MonthFit[] } {
  const usable = events.filter((e) => e.ie !== null && e.naive !== null);
  const past = events
    .filter((e) => e.eligible && e.ie !== null && e.naive !== null && e.realized !== null)
    .sort((a, b) => (a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : 0));
  // Monthly fits.
  const months = [...new Set(usable.map((e) => monthStart(e.snapshot)))].sort();
  const fits = new Map<string, MonthFit>();
  for (const m of months) {
    const rows = past.filter((e) => e.eventDate < m).map((e) => ({ ie: e.ie!, naive: e.naive!, y: e.realized! }));
    if (rows.length < V2_PARAMS.minFit) {
      fits.set(m, { month: m.slice(0, 7), nFit: rows.length, c: null, w: null, mae: null });
      continue;
    }
    const f = fitCW(rows);
    fits.set(m, { month: m.slice(0, 7), nFit: rows.length, c: f.c, w: f.w, mae: f.mae });
  }
  // Point forecasts.
  const v2Of = new Map<string, number | null>();
  for (const e of usable) {
    const f = fits.get(monthStart(e.snapshot))!;
    v2Of.set(e.id, f.c === null ? null : f.w! * f.c * e.ie! + (1 - f.w!) * e.naive!);
  }
  // Intervals from past events' own forecasts, by snapshot session.
  const resid = past
    .filter((e) => v2Of.get(e.id) != null && v2Of.get(e.id)! > 0)
    .map((e) => ({ d: e.eventDate, lr: Math.log(e.realized! / v2Of.get(e.id)!) }));
  const preds: V2Out[] = [];
  const snaps = [...new Set(usable.map((e) => e.snapshot))].sort();
  const pool: number[] = [];
  let i = 0;
  const bySnap = new Map<string, V2In[]>();
  for (const e of usable) bySnap.set(e.snapshot, [...(bySnap.get(e.snapshot) ?? []), e]);
  for (const s of snaps) {
    while (i < resid.length && resid[i]!.d < s) pool.push(resid[i++]!.lr);
    const sorted = [...pool].sort((a, b) => a - b);
    const ok = sorted.length >= V2_PARAMS.minResid;
    const qLo = ok ? quantileSorted(sorted, 0.1) : null;
    const qHi = ok ? quantileSorted(sorted, 0.9) : null;
    for (const e of bySnap.get(s)!) {
      const f = fits.get(monthStart(s))!;
      const v2 = v2Of.get(e.id) ?? null;
      preds.push({
        id: e.id,
        month: f.month,
        c: f.c,
        w: f.w,
        nFit: f.nFit,
        v2,
        lo: v2 !== null && qLo !== null ? v2 * Math.exp(qLo) : null,
        hi: v2 !== null && qHi !== null ? v2 * Math.exp(qHi) : null,
        nResid: sorted.length,
      });
    }
  }
  return { preds, fits: [...fits.values()] };
}

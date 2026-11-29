/**
 * Falcon v2 earnings move forecast: the one copy of the model's math, used by
 * the backtest (research/earnings-forecast: model.ts, model_v2.ts, run_v2.ts)
 * and by the website's earnings card (apps/web/lib/earnings-move.ts).
 * Validated in research/earnings-forecast/report_v2.md.
 * Pure: no fs, no network, no clock.
 *
 *   V = ((straddle / spot) / 0.798)^2          total variance to an expiry
 *   Method A: V1 = (T1 - 1) s^2 + E^2, V2 = (T2 - 1) s^2 + E^2  (two expiries)
 *   Method B: s^2 = daily variance of the 20 latest non-earnings close-to-close
 *             returns known before the snapshot; E^2 = V1 - (T1 - 1) s^2
 *   event implied move = 0.798 sqrt(E^2); E^2 <= 0 falls back to the raw straddle.
 *
 *   naive = median absolute move of the stock's last 8 earnings reactions
 *           before the snapshot session, at least 4.
 *
 *   Falcon v2 = w (c x event implied) + (1 - w) naive, with c and w universe
 *   wide, refit at the start of each calendar month on past events only
 *   (reaction session before the month's first day), grid c 0.30..1.50 by
 *   0.05, w 0..1 by 0.05, minimizing MAE. Its 80% interval: v2 x exp of the
 *   10th / 90th percentiles of log(realized / v2) over past events' own
 *   point-in-time v2 forecasts (reaction session before the snapshot); its
 *   50% interval the same with the 25th / 75th percentiles.
 */

import { nyseSessions } from "../study/abnormal.ts";
import { nextSession } from "../study/earnings-events.ts";

export const K = Math.sqrt(2 / Math.PI); // 0.798
export const V2_PARAMS = { minFit: 100, minResid: 100, sigmaDays: 20, sigmaMin: 15, qLo: 0.1, qHi: 0.9, qLo50: 0.25, qHi50: 0.75 } as const;
export const NAIVE_PARAMS = { last: 8, min: 4 } as const;
export const C_GRID = Array.from({ length: 25 }, (_, i) => Math.round((0.3 + 0.05 * i) * 100) / 100);
export const W_GRID = Array.from({ length: 21 }, (_, i) => Math.round(0.05 * i * 100) / 100);

/* ------------------------------------------------------------------ statistics */

/** Sample quantile with linear interpolation between order statistics (R type 7) of a sorted array. Pure. */
export function quantileSorted(s: readonly number[], p: number): number | null {
  if (s.length === 0) return null;
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  const a = s[lo]!;
  const b = s[hi]!;
  if (lo === hi || a === b) return a;
  return a + (h - lo) * (b - a);
}

export function median(xs: readonly number[]): number | null {
  return quantileSorted([...xs].sort((a, b) => a - b), 0.5);
}

/* ------------------------------------------------------------------ naive */

/** A past absolute reaction of a stock (any earnings release with a valid move). */
export type HistMove = { ticker: string; eventDate: string; move: number };

/** historical_events flags that make a reaction move unusable for the naive model. */
export const NAIVE_BAD_FLAGS = ["cik_mismatch", "price_source_disagree", "before_first_price", "amended", "missing_price"] as const;

/** A historical_events earnings row as a naive history move, or null when its move is unusable. Pure. */
export function historyMoveOf(r: { ticker: string; event_date: string; flags: readonly string[] | null; stock_return_d0: number | null }): HistMove | null {
  if (r.stock_return_d0 === null || !Number.isFinite(r.stock_return_d0)) return null;
  if ((r.flags ?? []).some((f) => (NAIVE_BAD_FLAGS as readonly string[]).includes(f))) return null;
  return { ticker: r.ticker, eventDate: r.event_date, move: Math.abs(r.stock_return_d0) };
}

/**
 * Naive forecast: the median of the stock's last 8 moves that reacted before
 * `snapshot`, null with fewer than 4. `moves` is one stock's history sorted by
 * eventDate. Pure.
 */
export function naiveMove(moves: ReadonlyArray<Pick<HistMove, "eventDate" | "move">>, snapshot: string): { naive: number | null; n: number } {
  const hs = moves.filter((h) => h.eventDate < snapshot).slice(-NAIVE_PARAMS.last);
  return { naive: hs.length >= NAIVE_PARAMS.min ? median(hs.map((h) => h.move)) : null, n: hs.length };
}

/* ------------------------------------------------------------------ event-only implied move */

export type EventImplied = { move: number; e2: number; fallback: boolean };

/** Total variance from a straddle fraction. Pure. */
export const totalVar = (straddleFrac: number) => (straddleFrac / K) ** 2;

/** Trading sessions after the snapshot session up to and including the expiry. Pure. */
export function sessionsTo(snapshot: string, expiry: string): number {
  return expiry <= snapshot ? 0 : nyseSessions(nextSession(snapshot), expiry).length;
}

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

/* ------------------------------------------------------------------ Falcon v2 */

/** One event as Falcon v2 sees it. */
export type V2In = {
  id: string;
  snapshot: string;
  eventDate: string;
  /** Event-only implied move (fraction), null when unavailable. */
  ie: number | null;
  /** Naive forecast (point in time), null when unavailable. */
  naive: number | null;
  realized: number | null;
  eligible: boolean;
};

/** lo / hi: the 80% interval; lo50 / hi50: the 50% interval. */
export type V2Out = {
  id: string;
  month: string;
  c: number | null;
  w: number | null;
  nFit: number;
  v2: number | null;
  lo: number | null;
  hi: number | null;
  lo50: number | null;
  hi50: number | null;
  nResid: number;
};
export type MonthFit = { month: string; nFit: number; c: number | null; w: number | null; mae: number | null };

/** The v2 point forecast. Pure. */
export const v2Point = (c: number, w: number, ie: number, naive: number) => w * c * ie + (1 - w) * naive;

/** Grid search of c and w minimizing MAE. Ties keep the first (smallest c, then smallest w). Pure. */
export function fitCW(rows: ReadonlyArray<{ ie: number; naive: number; y: number }>): { c: number; w: number; mae: number } {
  let best = { c: C_GRID[0]!, w: W_GRID[0]!, mae: Infinity };
  for (const c of C_GRID) {
    for (const w of W_GRID) {
      let s = 0;
      for (const r of rows) s += Math.abs(v2Point(c, w, r.ie, r.naive) - r.y);
      const mae = s / rows.length;
      if (mae < best.mae - 1e-15) best = { c, w, mae };
    }
  }
  return best;
}

export const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

/** Past events usable for fits and residuals, by reaction session. Pure. */
function pastOf(events: readonly V2In[]): V2In[] {
  return events
    .filter((e) => e.eligible && e.ie !== null && e.naive !== null && e.realized !== null)
    .sort((a, b) => (a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : 0));
}

/** The fit of month `m` (YYYY-MM-01): every past event that reacted before it, at least minFit. Pure. */
function fitMonth(past: readonly V2In[], m: string): MonthFit {
  const rows = past.filter((e) => e.eventDate < m).map((e) => ({ ie: e.ie!, naive: e.naive!, y: e.realized! }));
  if (rows.length < V2_PARAMS.minFit) return { month: m.slice(0, 7), nFit: rows.length, c: null, w: null, mae: null };
  const f = fitCW(rows);
  return { month: m.slice(0, 7), nFit: rows.length, c: f.c, w: f.w, mae: f.mae };
}

type ResidQ = { qLo: number | null; qHi: number | null; qLo50: number | null; qHi50: number | null };

/** The 80% and 50% intervals' log quantiles from a sorted pool of log(realized / v2), null below minResid. Pure. */
function residQuantiles(sorted: readonly number[]): ResidQ {
  const q = (p: number) => (sorted.length >= V2_PARAMS.minResid ? quantileSorted(sorted, p) : null);
  return { qLo: q(V2_PARAMS.qLo), qHi: q(V2_PARAMS.qHi), qLo50: q(V2_PARAMS.qLo50), qHi50: q(V2_PARAMS.qHi50) };
}

/** Falcon v2 for every event with ie and naive. Point in time throughout. Pure. */
export function predictV2(events: readonly V2In[]): { preds: V2Out[]; fits: MonthFit[] } {
  const usable = events.filter((e) => e.ie !== null && e.naive !== null);
  const past = pastOf(events);
  // Monthly fits.
  const months = [...new Set(usable.map((e) => monthStart(e.snapshot)))].sort();
  const fits = new Map<string, MonthFit>();
  for (const m of months) fits.set(m, fitMonth(past, m));
  // Point forecasts.
  const v2Of = new Map<string, number | null>();
  for (const e of usable) {
    const f = fits.get(monthStart(e.snapshot))!;
    v2Of.set(e.id, f.c === null ? null : v2Point(f.c, f.w!, e.ie!, e.naive!));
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
    const { qLo, qHi, qLo50, qHi50 } = residQuantiles(sorted);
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
        lo50: v2 !== null && qLo50 !== null ? v2 * Math.exp(qLo50) : null,
        hi50: v2 !== null && qHi50 !== null ? v2 * Math.exp(qHi50) : null,
        nResid: sorted.length,
      });
    }
  }
  return { preds, fits: [...fits.values()] };
}

/* ------------------------------------------------------------------ live use */

/** The universe parameters a forecast made on session `asOf` uses (the committed JSON the website reads). */
export type V2LiveParams = {
  /** The session the parameters are point in time for (YYYY-MM-DD). */
  asOf: string;
  /** The monthly fit in force on asOf (YYYY-MM). */
  fitMonth: string;
  c: number;
  w: number;
  /** Past events in the fit (reacted before the month's first day). */
  nFit: number;
  /** 10th / 90th percentiles of log(realized / v2) over past events' own v2 forecasts that reacted before asOf. */
  qLo: number;
  qHi: number;
  /** 25th / 75th percentiles of the same pool (the 50% interval, the card's likely range). */
  qLo50: number;
  qHi50: number;
  nResid: number;
};

/**
 * The parameters predictV2 would use for a forecast whose snapshot session is
 * `asOf`: the fit of asOf's month and the residual quantiles of every past
 * event that reacted before asOf. Null when either is not available yet. Pure.
 */
export function liveParams(events: readonly V2In[], asOf: string): V2LiveParams | null {
  const known = events.filter((e) => e.snapshot < asOf).map((e) => (e.eventDate >= asOf ? { ...e, realized: null, eligible: false } : e));
  const fit = fitMonth(pastOf(known), monthStart(asOf));
  if (fit.c === null || fit.w === null) return null;
  const own = new Map(predictV2(known).preds.map((p) => [p.id, p.v2]));
  const pool = pastOf(known)
    .filter((e) => e.eventDate < asOf && (own.get(e.id) ?? 0) > 0)
    .map((e) => Math.log(e.realized! / own.get(e.id)!))
    .sort((a, b) => a - b);
  const { qLo, qHi, qLo50, qHi50 } = residQuantiles(pool);
  if (qLo === null || qHi === null || qLo50 === null || qHi50 === null) return null;
  return { asOf, fitMonth: fit.month, c: fit.c, w: fit.w, nFit: fit.nFit, qLo, qHi, qLo50, qHi50, nResid: pool.length };
}

/** The v2 forecast with its 80% (lo, hi) and 50% (lo50, hi50) intervals from live parameters. Pure. */
export function v2Forecast(
  ie: number,
  naive: number,
  p: Pick<V2LiveParams, "c" | "w" | "qLo" | "qHi" | "qLo50" | "qHi50">,
): { v2: number; lo: number; hi: number; lo50: number; hi50: number } {
  const v2 = v2Point(p.c, p.w, ie, naive);
  return { v2, lo: v2 * Math.exp(p.qLo), hi: v2 * Math.exp(p.qHi), lo50: v2 * Math.exp(p.qLo50), hi50: v2 * Math.exp(p.qHi50) };
}

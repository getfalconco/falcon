/**
 * Earnings move forecast, Phase 1: the three point-in-time models and the
 * statistics used to score them. Pure: no fs, no network, no clock.
 *
 * Every parameter a prediction uses comes from events whose reaction close is
 * strictly before the prediction's snapshot session (the 15:45 New York
 * options snapshot). An event whose reaction session equals the snapshot
 * session closes at 16:00, after the snapshot, so it is not used.
 */

/** One earnings event that has (or may have) an options snapshot. */
export type Target = {
  id: string;
  ticker: string;
  sector: string;
  /** Snapshot session: the last session before the reaction window (YYYY-MM-DD). */
  snapshot: string;
  /** Reaction session: the session whose close ends the reaction window. */
  eventDate: string;
  /** Implied absolute move as a fraction of spot (null: no snapshot). */
  implied: number | null;
  /** Realized absolute raw move (null: not known yet or excluded). */
  realized: number | null;
  /** True when the event passed every exclusion and can be scored and used as a past event. */
  eligible: boolean;
};

/** A past absolute reaction of a stock, for the naive model (any earnings release with a valid move). */
export type HistMove = { ticker: string; eventDate: string; move: number };

export type Prediction = {
  id: string;
  implied: number | null;
  naive: number | null;
  naiveN: number;
  falcon: number | null;
  k: number | null;
  kStock: number | null;
  nStock: number;
  kSector: number | null;
  sectorN: number;
  kAll: number | null;
  universeN: number;
  /** "sector" or "universe": which pool the shrink target and the interval came from. */
  pool: "sector" | "universe" | null;
  lo: number | null;
  hi: number | null;
  warm: boolean;
};

export const PARAMS = { naiveLast: 8, naiveMin: 4, m: 8, sectorMin: 20, warmup: 100, qLo: 0.1, qHi: 0.9 } as const;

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

type Pool = { r: number[]; logr: number[] };

function stats(p: Pool) {
  const r = [...p.r].sort((a, b) => a - b);
  const l = [...p.logr].sort((a, b) => a - b);
  return { n: r.length, med: quantileSorted(r, 0.5), qLo: quantileSorted(l, PARAMS.qLo), qHi: quantileSorted(l, PARAMS.qHi) };
}

/**
 * Predictions for every target with an implied move. Point in time: the
 * pools for a target hold only eligible targets (and, for the naive model,
 * history moves) with eventDate < target.snapshot. Pure.
 */
export function predict(targets: readonly Target[], history: readonly HistMove[]): Prediction[] {
  // Past ratios, ordered by reaction session.
  const past = targets
    .filter((t) => t.eligible && t.implied !== null && t.implied > 0 && t.realized !== null)
    .map((t) => ({ ticker: t.ticker, sector: t.sector, eventDate: t.eventDate, r: t.realized! / t.implied! }))
    .sort((a, b) => (a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : 0));
  const histBy = new Map<string, HistMove[]>();
  for (const h of history) histBy.set(h.ticker, [...(histBy.get(h.ticker) ?? []), h]);
  for (const hs of histBy.values()) hs.sort((a, b) => (a.eventDate < b.eventDate ? -1 : 1));

  const snapshots = [...new Set(targets.filter((t) => t.implied !== null).map((t) => t.snapshot))].sort();
  const out = new Map<string, Prediction>();
  const all: Pool = { r: [], logr: [] };
  const bySector = new Map<string, Pool>();
  const byStock = new Map<string, number[]>();
  let i = 0;
  for (const snap of snapshots) {
    while (i < past.length && past[i]!.eventDate < snap) {
      const p = past[i++]!;
      const lr = Math.log(p.r);
      all.r.push(p.r);
      all.logr.push(lr);
      const s = bySector.get(p.sector) ?? { r: [], logr: [] };
      s.r.push(p.r);
      s.logr.push(lr);
      bySector.set(p.sector, s);
      byStock.set(p.ticker, [...(byStock.get(p.ticker) ?? []), p.r]);
    }
    const u = stats(all);
    const sectorStats = new Map<string, ReturnType<typeof stats>>();
    for (const t of targets) {
      if (t.snapshot !== snap || t.implied === null) continue;
      // Naive: median of the stock's previous 8 moves, at least 4.
      const hs = (histBy.get(t.ticker) ?? []).filter((h) => h.eventDate < snap).slice(-PARAMS.naiveLast);
      const naive = hs.length >= PARAMS.naiveMin ? median(hs.map((h) => h.move)) : null;
      // Falcon v1.
      if (!sectorStats.has(t.sector)) sectorStats.set(t.sector, stats(bySector.get(t.sector) ?? { r: [], logr: [] }));
      const sec = sectorStats.get(t.sector)!;
      const useSector = sec.n >= PARAMS.sectorMin;
      const target = useSector ? sec : u;
      const rs = byStock.get(t.ticker) ?? [];
      const n = rs.length;
      const kStock = n ? median(rs) : null;
      const warm = u.n >= PARAMS.warmup;
      let k: number | null = null;
      if (warm && target.med !== null) k = n ? (n * kStock! + PARAMS.m * target.med) / (n + PARAMS.m) : target.med;
      out.set(t.id, {
        id: t.id,
        implied: t.implied,
        naive,
        naiveN: hs.length,
        falcon: k === null ? null : t.implied * k,
        k,
        kStock,
        nStock: n,
        kSector: sec.med,
        sectorN: sec.n,
        kAll: u.med,
        universeN: u.n,
        pool: warm ? (useSector ? "sector" : "universe") : null,
        lo: warm && target.qLo !== null ? t.implied * Math.exp(target.qLo) : null,
        hi: warm && target.qHi !== null ? t.implied * Math.exp(target.qHi) : null,
        warm,
      });
    }
  }
  return targets.filter((t) => out.has(t.id)).map((t) => out.get(t.id)!);
}

/**
 * The data as it stood at the close of session `d`: events whose snapshot is
 * after d are gone, outcomes (realized moves) of reactions after d are
 * unknown, history moves after d are gone. Used by the look-ahead test. Pure.
 */
export function truncateAt(targets: readonly Target[], history: readonly HistMove[], d: string): { targets: Target[]; history: HistMove[] } {
  return {
    targets: targets.filter((t) => t.snapshot <= d).map((t) => (t.eventDate > d ? { ...t, realized: null, eligible: false } : t)),
    history: history.filter((h) => h.eventDate <= d),
  };
}

/* ------------------------------------------------------------------ statistics */

/** mulberry32 seeded PRNG in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Paired cluster bootstrap of mean(d): clusters drawn with replacement, the
 * statistic is the pooled mean of the drawn clusters' d. Returns the point
 * estimate, the 2.5% / 97.5% percentiles and the share of draws >= 0. Pure.
 */
export function clusterBootstrapMean(d: readonly number[], keys: readonly string[], reps: number, seed: number): { est: number; lo: number; hi: number; pGe0: number; clusters: number } {
  const groups = new Map<string, { s: number; n: number }>();
  d.forEach((x, i) => {
    const g = groups.get(keys[i]!) ?? { s: 0, n: 0 };
    g.s += x;
    g.n += 1;
    groups.set(keys[i]!, g);
  });
  const gs = [...groups.values()];
  const tot = gs.reduce((a, g) => a + g.s, 0);
  const cnt = gs.reduce((a, g) => a + g.n, 0);
  const rand = rng(seed);
  const draws: number[] = [];
  let ge0 = 0;
  for (let b = 0; b < reps; b++) {
    let s = 0;
    let n = 0;
    for (let j = 0; j < gs.length; j++) {
      const g = gs[Math.floor(rand() * gs.length)]!;
      s += g.s;
      n += g.n;
    }
    const m = s / n;
    draws.push(m);
    if (m >= 0) ge0++;
  }
  draws.sort((a, b) => a - b);
  return { est: tot / cnt, lo: quantileSorted(draws, 0.025)!, hi: quantileSorted(draws, 0.975)!, pGe0: ge0 / reps, clusters: gs.length };
}

/** Cluster bootstrap of a median (for the universe ratio). Pure. */
export function clusterBootstrapMedian(x: readonly number[], keys: readonly string[], reps: number, seed: number): { est: number; lo: number; hi: number } {
  const groups = new Map<string, number[]>();
  x.forEach((v, i) => groups.set(keys[i]!, [...(groups.get(keys[i]!) ?? []), v]));
  const gs = [...groups.values()];
  const rand = rng(seed);
  const draws: number[] = [];
  for (let b = 0; b < reps; b++) {
    const s: number[] = [];
    for (let j = 0; j < gs.length; j++) s.push(...gs[Math.floor(rand() * gs.length)]!);
    draws.push(median(s)!);
  }
  draws.sort((a, b) => a - b);
  return { est: median(x)!, lo: quantileSorted(draws, 0.025)!, hi: quantileSorted(draws, 0.975)! };
}

/** Wilson score interval (95%) of k successes in n. Pure. */
export function wilson(k: number, n: number, z = 1.959964): { p: number; lo: number; hi: number } {
  if (n === 0) return { p: NaN, lo: NaN, hi: NaN };
  const p = k / n;
  const den = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { p, lo: (c - h) / den, hi: (c + h) / den };
}

export function mean(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

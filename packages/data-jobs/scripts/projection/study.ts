/**
 * The test of the projections: rows of (stock, start day) with what each method said and what came. The plan is
 * research/projection/PLAN.md; the models are the ones of src/, nothing is counted a second way.
 */

import type { Shares } from "../../src/buyback.ts";
import { printed, splitsBetween, type Firm, type Market } from "../../src/market.ts";
import { betaOf, freeze, LEVELS, middleMove, movesOf, ownWidth, pulled, reasonFor, shapeFor, sizeOn, SIZES, usualWidths, type Params, type Reason, type Size } from "../../src/projection.ts";
import { FEATURES, figureFeatures, insidersOf, ranksOf, reactionOf, ridge, shiftOf, trendOf, type Financials, type Trades, type Weights } from "../../src/projection-v2.ts";
import type { Rates } from "../../src/treasury.ts";
import { checkDays, type Opened } from "./guard.ts";

/** The own widths that are tried, as in the plan. */
export const TRIED = (["square", "size"] as const).flatMap((measure) => [21, 42, 63].flatMap((half) => [0.3, 0.5, 0.7].map((recent) => ({ measure, half, recent }))));
export const PULLS = [30, 60, 120];

export type Outcome = { /** The log move, with splits. Null: a day in between cannot be compared. */ move: number | null; /** It left the market or stopped trading before, and its last price counts. */ early: boolean };
/** What came `sessions` later. Null when that day is not over yet. Pure. */
export function outcomeOf(m: Market, f: Firm, day: number, sessions: number): Outcome | null {
  const end = day + sessions;
  if (end >= m.days.length) return null;
  if (f.breaks.some((d) => d > day && d <= end)) return { move: null, early: false };
  const last = (from: number) => {
    for (let d = Math.min(from, f.first + f.length - 1); d >= f.first; d--) if (m.close[f.start + d - f.first]! > 0) return d;
    return -1;
  };
  const [a, b] = [last(day), last(end)];
  const close = (d: number) => printed(m, f, d) * splitsBetween(f, a, d);
  return { move: Math.log(close(b) / close(a)), early: f.first + f.length - 1 < end };
}

export type Row = {
  cik: number; day: number; month: string; size: Size; sector: string; n: number;
  /** One daily width for each of TRIED, and the usual one of the group for each. */
  own: Float64Array; usual: Float64Array;
  /** The plain root of the mean square of its last year: method (b). And the average of all stocks: method (a). */
  plain: number; average: number;
  beta: number; rate3: number; rate12: number;
  y3: number | null; y12: number | null; early: boolean; /** No longer listed today. */ gone: boolean;
  ranks: number[];
};
export type Rows = { rows: Row[]; reasons: Partial<Record<Reason, number>>; /** Outcomes across an unclear split. */ unclear: number; early: number; /** For each feature of version 2, for how many rows it is known. */ known: number[] };

export type Extra = { financials: Financials; bought: Trades; /** Earnings releases by company, seconds, oldest first. */ releases: ReadonlyMap<number, readonly number[]>; /** The exchange's closing instants. */ closes: readonly number[]; /** Who is no longer listed today: only to show how much today's list flatters. */ gone: ReadonlySet<number> };

export function buildRows(m: Market, days: readonly string[], shares: Shares, rates: Rates, extra: Extra | null, opened: Opened | null, year = false): Rows {
  checkDays(days, opened);
  const out: Rows = { rows: [], reasons: {}, unclear: 0, early: 0, known: FEATURES.map(() => 0) };
  for (const date of days) {
    const day = m.days.indexOf(date);
    const list: Row[] = [];
    const values: Array<Array<number | null>> = [];
    for (const [k, f] of m.firms.entries()) {
      if (k === m.spy) continue;
      const i = freeze(m, f, day, shares, rates);
      if (!i) continue;
      const moves = movesOf(i.closes, i.splits);
      const none = reasonFor(i, moves);
      if (none) {
        out.reasons[none] = (out.reasons[none] ?? 0) + 1;
        continue;
      }
      const market = movesOf(i.market);
      const [then, later] = [outcomeOf(m, f, day, 63), year ? outcomeOf(m, f, day, 252) : null];
      if (!then) throw new Error(`${date}: its outcome is not over`);
      const plain = ownWidth(moves, { measure: "square", half: 1, recent: 0 });
      list.push({
        cik: f.cik, day, month: date.slice(0, 7), size: i.size, sector: i.sector, n: moves.length,
        own: Float64Array.from(TRIED, (t) => ownWidth(moves, t)), usual: new Float64Array(TRIED.length), plain, average: 0,
        beta: betaOf(moves, market), rate3: i.rates.months3, rate12: i.rates.year1,
        y3: then.move, y12: later?.move ?? null, early: then.early, gone: extra?.gone.has(f.cik) ?? false, ranks: [],
      });
      if (extra) {
        const now = extra.closes[day]!;
        const { value } = sizeOn(m, f, day, i.closes.findLast((c) => c !== null)!, shares);
        const figures = figureFeatures(extra.financials(f.cik, now), value);
        const more = { ...figures, trend: trendOf(moves), "insider buying": insidersOf(extra.bought, f.cik, extra.closes[Math.max(0, day - 126)]!, now, value), "last results": reactionOf((extra.releases.get(f.cik) ?? []).filter((t) => t <= now), extra.closes.slice(0, day + 1), moves, market, plain) };
        values.push(FEATURES.map((x) => more[x]));
        FEATURES.forEach((x, n) => (out.known[n]! += more[x] === null ? 0 : 1));
      }
    }
    const average = list.reduce((a, r) => a + r.plain, 0) / list.length;
    for (const r of list) r.average = average;
    TRIED.forEach((_, t) => {
      const usual = usualWidths(list.map((r) => ({ size: r.size, sector: r.sector, own: r.own[t]! })));
      for (const r of list) r.usual[t] = usual(r.size, r.sector);
    });
    FEATURES.forEach((_, x) => ranksOf(values.map((v) => v[x]!)).forEach((rank, k) => (list[k]!.ranks[x] = rank)));
    for (const r of list) {
      // An unknown outcome stays in the groups of its day and is in no measure.
      if (r.y3 === null) out.unclear++;
      else if (r.early) out.early++;
      out.rows.push(r);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ methods */

/** What a method says of each row before the shape is known: the middle and the width of the log move. */
export type Said = { middle: Float64Array; width: Float64Array };

export function saidByV1(rows: readonly Row[], p: Pick<Params, "measure" | "half" | "recent" | "pull" | "middle">, sessions: 63 | 252 = 63): Said {
  const t = TRIED.findIndex((x) => x.measure === p.measure && x.half === p.half && x.recent === p.recent);
  const width = Float64Array.from(rows, (r) => pulled(r.own[t]!, r.usual[t]!, r.n, p.pull) * Math.sqrt(sessions));
  return { width, middle: Float64Array.from(rows, (r, i) => (p.middle === "formula" ? middleMove(sessions === 63 ? r.rate3 : r.rate12, r.beta, sessions, width[i]!) : 0)) };
}
/** The two methods to compare with: the last close, and the average width of all stocks or the stock's own of the last year. */
export const saidByA = (rows: readonly Row[], sessions = 63): Said => ({ middle: new Float64Array(rows.length), width: Float64Array.from(rows, (r) => r.average * Math.sqrt(sessions)) });
export const saidByB = (rows: readonly Row[], sessions = 63): Said => ({ middle: new Float64Array(rows.length), width: Float64Array.from(rows, (r) => r.plain * Math.sqrt(sessions)) });

export function quantile(sorted: ArrayLike<number>, q: number): number {
  const at = q * (sorted.length - 1);
  const k = Math.floor(at);
  return k + 1 < sorted.length ? sorted[k]! + (at - k) * (sorted[k + 1]! - sorted[k]!) : sorted[k]!;
}
const PERCENTS = Array.from({ length: 99 }, (_, k) => (k + 1) / 100);
/** The percent points `at` of the standardised outcomes, less their own median. */
export function shapeOf(y: readonly number[], said: Said, use: (row: number) => boolean, at: readonly number[] = PERCENTS): number[] {
  const z: number[] = [];
  for (let i = 0; i < y.length; i++) if (use(i)) z.push((y[i]! - said.middle[i]!) / said.width[i]!);
  if (!z.length) throw new Error("no outcomes to take a shape from");
  const sorted = Float64Array.from(z).sort();
  const middle = quantile(sorted, 0.5);
  return at.map((q) => quantile(sorted, q) - middle);
}

/** The five points of each row, in turn, as log moves. */
export const pointsOf = (said: Said, shape: (row: number) => readonly number[]): Float64Array => {
  const out = new Float64Array(said.middle.length * 5);
  for (let i = 0; i < said.middle.length; i++) {
    const z = shape(i);
    for (let k = 0; k < 5; k++) out[i * 5 + k] = said.middle[i]! + said.width[i]! * z[k]!;
  }
  return out;
};
/** With the shape of the development period, taken from the months other than the row's own. */
export function leftOut(rows: readonly Row[], y: readonly number[], said: Said, bySize = false): Float64Array {
  const shapes = new Map<string, number[]>();
  return pointsOf(said, (i) => {
    const { month, size } = rows[i]!;
    const key = bySize ? `${month} ${size}` : month;
    if (!shapes.has(key)) shapes.set(key, shapeOf(y, said, (k) => rows[k]!.month !== month && (!bySize || rows[k]!.size === size), LEVELS));
    return shapes.get(key)!;
  });
}

/* ------------------------------------------------------------------ measures */

export const pinball = (y: number, q: number, level: number): number => (y >= q ? level * (y - q) : (1 - level) * (q - y));

/** Per row: the mean loss over the five levels. `ratio`: in plain price ratios, not logs. */
export function lossesOf(y: readonly number[], points: Float64Array, ratio = false): Float64Array {
  const [of, out] = [ratio ? Math.exp : (v: number) => v, new Float64Array(y.length)];
  for (let i = 0; i < y.length; i++) for (let k = 0; k < 5; k++) out[i]! += pinball(of(y[i]!), of(points[i * 5 + k]!), LEVELS[k]!) / 5;
  return out;
}

export type Measure = { n: number; in50: number; in80: number; loss: number; /** The share of outcomes above the middle. */ above: number };
export function measure(y: readonly number[], points: Float64Array, losses: Float64Array, use: (row: number) => boolean): Measure {
  let [n, in50, in80, loss, above] = [0, 0, 0, 0, 0];
  for (let i = 0; i < y.length; i++) {
    if (!use(i)) continue;
    const [p10, p25, p50, p75, p90] = points.subarray(i * 5, i * 5 + 5) as unknown as [number, number, number, number, number];
    const v = y[i]!;
    n++;
    if (v >= p25 && v <= p75) in50++;
    if (v >= p10 && v <= p90) in80++;
    if (v > p50) above++;
    loss += losses[i]!;
  }
  return { n, in50: in50 / n, in80: in80 / n, loss: loss / n, above: above / n };
}

/** The numbers 0 to 1 of a seed, always the same ones (mulberry32). */
export function dice(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whole months drawn again, 2,000 times: the 5th and the 95th percentile of the mean of `values`. */
export function interval(rows: readonly Pick<Row, "month">[], values: (row: number) => number, draws = 2000, seed = 20261229): [number, number] {
  const months = new Map<string, { sum: number; n: number }>();
  rows.forEach((r, i) => {
    const m = months.get(r.month) ?? { sum: 0, n: 0 };
    m.sum += values(i);
    m.n++;
    months.set(r.month, m);
  });
  const list = [...months.values()];
  const next = dice(seed);
  const means = Float64Array.from({ length: draws }, () => {
    let [sum, n] = [0, 0];
    for (let k = 0; k < list.length; k++) {
      const m = list[Math.floor(next() * list.length)]!;
      sum += m.sum;
      n += m.n;
    }
    return sum / n;
  }).sort();
  return [quantile(means, 0.05), quantile(means, 0.95)];
}

/** Everything the plan asks of one method. `y` belongs to `rows`. */
export function report(rows: readonly Row[], y: readonly number[], points: Float64Array) {
  const losses = lossesOf(y, points);
  const by = (key: (r: Row) => string, order?: readonly string[]) => Object.fromEntries((order ?? [...new Set(rows.map(key))].sort()).filter((k) => rows.some((r) => key(r) === k)).map((k) => [k, measure(y, points, losses, (i) => key(rows[i]!) === k)]));
  const inside = (low: number, high: number) => interval(rows, (i) => (y[i]! >= points[i * 5 + low]! && y[i]! <= points[i * 5 + high]! ? 1 : 0));
  const ratio = lossesOf(y, points, true);
  return {
    losses,
    all: measure(y, points, losses, () => true),
    intervals: { in50: inside(1, 3), in80: inside(0, 4), loss: interval(rows, (i) => losses[i]!) },
    ratioLoss: ratio.reduce((a, b) => a + b, 0) / ratio.length,
    today: measure(y, points, losses, (i) => !rows[i]!.gone),
    size: by((r) => r.size, SIZES),
    sector: by((r) => r.sector),
    month: by((r) => r.month),
  };
}
export type Report = ReturnType<typeof report>;

/** The rules of section 8, on the numbers of the final test. */
export function verdictOn(v1: Report, a: Report, b: Report): { rule: string; kept: boolean }[] {
  const within = (v: number, low: number, high: number) => v >= low && v <= high;
  return [
    { rule: "50% range between 45% and 55%, 80% range between 75% and 85%", kept: within(v1.all.in50, 0.45, 0.55) && within(v1.all.in80, 0.75, 0.85) },
    { rule: "no size group off by more than 10 points", kept: SIZES.every((s) => v1.size[s] && within(v1.size[s].in50, 0.4, 0.6) && within(v1.size[s].in80, 0.7, 0.9)) },
    { rule: "pinball loss below (a)", kept: v1.all.loss < a.all.loss },
    { rule: "pinball loss not above (b)", kept: v1.all.loss <= b.all.loss },
  ];
}

/* ------------------------------------------------------------------ version 2 */

export const PENALTIES = [0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1];
/** Months of start days this far apart share no outcome. */
const APART = 4;
const monthOf = (r: Pick<Row, "month">) => Number(r.month.slice(0, 4)) * 12 + Number(r.month.slice(5));
const weightsFrom = (b: readonly number[]) => Object.fromEntries(FEATURES.map((f, k) => [f, b[k]!])) as Weights;
const ranksIn = (r: Row) => Object.fromEntries(FEATURES.map((f, k) => [f, r.ranks[k]!]));
/** Version 1 with its middle moved by the weights. */
export const saidByV2 = (rows: readonly Row[], one: Said, weights: (row: number) => Weights): Said => ({ width: one.width, middle: Float64Array.from(rows, (r, i) => one.middle[i]! + one.width[i]! * shiftOf(weights(i), ranksIn(r))) });

/** Section 9 of the plan: the penalty on months whose outcomes the fit has not seen, then the weights on all of them. */
export function fitV2(rows: readonly Row[], y: readonly number[], one: Said, bySize: boolean) {
  const x = Float64Array.from(rows.flatMap((r) => r.ranks));
  const z = rows.map((_, i) => (y[i]! - one.middle[i]!) / one.width[i]!);
  const days = new Map<number, { sum: number; n: number }>();
  rows.forEach((r, i) => {
    const d = days.get(r.day) ?? { sum: 0, n: 0 };
    d.sum += z[i]!;
    d.n++;
    days.set(r.day, d);
  });
  const target = z.map((v, i) => v - days.get(rows[i]!.day)!.sum / days.get(rows[i]!.day)!.n);
  const months = [...new Set(rows.map((r) => r.month))];
  // The shape is version 1's: only the middle moves.
  const base = leftOut(rows, y, one, bySize);
  const tried = PENALTIES.map((penalty) => {
    const fitted = new Map(months.map((m) => [m, weightsFrom(ridge(x, target, FEATURES.length, penalty, (i) => Math.abs(monthOf(rows[i]!) - monthOf({ month: m })) >= APART))]));
    const said = saidByV2(rows, one, (i) => fitted.get(rows[i]!.month)!);
    const points = base.map((q, k) => q + said.middle[Math.floor(k / 5)]! - one.middle[Math.floor(k / 5)]!);
    return { penalty, points, loss: report(rows, y, points).all.loss };
  });
  const best = tried.reduce((a, b) => (b.loss < a.loss ? b : a));
  return { tried: tried.map(({ penalty, loss }) => ({ penalty, loss })), penalty: best.penalty, points: best.points, one: base, weights: weightsFrom(ridge(x, target, FEATURES.length, best.penalty)) };
}

/* ------------------------------------------------------------------ the final test */

export type Frozen = { v1: Params & { /** The five points of the shapes of (a) and (b). */ compared: { a: number[]; b: number[] } }; v2: Weights | null };
const FIVE = LEVELS.map((q) => Math.round(q * 100) - 1);

/** Every method with what was frozen, and what the plan makes of it. Nothing is fitted here. */
export function judge(all: readonly Row[], frozen: Frozen, sessions: 63 | 252) {
  const of = (r: Row) => (sessions === 63 ? r.y3 : r.y12);
  const rows = all.filter((r) => of(r) !== null);
  if (!rows.length) return null;
  const y = rows.map((r) => of(r)!);
  const five = new Map(SIZES.map((s) => [s, ((shape) => FIVE.map((k) => shape[k]!))(shapeFor(frozen.v1.shape, s))]));
  const own = (i: number) => five.get(rows[i]!.size)!;
  const said = saidByV1(rows, frozen.v1, sessions);
  const v1 = report(rows, y, pointsOf(said, own));
  const a = report(rows, y, pointsOf(saidByA(rows, sessions), () => frozen.v1.compared.a));
  const b = report(rows, y, pointsOf(saidByB(rows, sessions), () => frozen.v1.compared.b));
  const v2 = frozen.v2 && report(rows, y, pointsOf(saidByV2(rows, said, () => frozen.v2!), own));
  const against = (p: Report, q: Report) => ({ difference: p.all.loss - q.all.loss, interval: interval(rows, (i) => p.losses[i]! - q.losses[i]!) });
  const [one, two] = [verdictOn(v1, a, b), v2 && verdictOn(v2, a, b)];
  const gain = v2 && against(v2, v1);
  return {
    reports: { "Version 1": v1, ...(v2 ? { "Version 2": v2 } : {}), "(a)": a, "(b)": b } as Record<string, Report>,
    v1AgainstA: against(v1, a), v1AgainstB: against(v1, b), v2AgainstV1: gain,
    v1: { rules: one, passed: one.every((r) => r.kept) },
    v2: two && gain && { rules: two, replaces: two.every((r) => r.kept) && gain.difference < 0 && gain.interval[1] < 0 },
  };
}

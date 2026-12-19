import { finishCurve, nominalStart, type EquityCurve, type EquityPoint, type EquityRange } from "./equity";
import type { AllTime } from "./positions-view";

/**
 * Pure: the Today page's "Falcon vs Yours" card (today/TodayPositions.tsx).
 * Two portfolios side by side: the member's, and Falcon's. Falcon's starts as
 * a copy of the member's (same holdings, weights, value and cost), so today
 * both lines, both values and both weight columns match and "vs. You" is
 * 0.00%. `falconTwin` is the one place that says what Falcon holds; a
 * portfolio Falcon manages later replaces the copy there without changing the
 * card. Nothing here trades, stores or advises: it compares numbers the
 * member's own holdings already give.
 *
 * The lines are the member's real history (holdings snapshots x market
 * prices, /api/portfolio/equity, lib/workspace/equity.ts) as time-weighted
 * returns (an import or a clear is no gain or loss), each scaled to end at
 * its live total; the copy reads the same history.
 */

/* ------------------------------------------------------------------ ranges */

export type TwinRange = "1D" | "7D" | "1M" | "3M" | "1Y" | "All";
export const TWIN_RANGES: readonly TwinRange[] = ["1D", "7D", "1M", "3M", "1Y", "All"];
export const DEFAULT_TWIN_RANGE: TwinRange = "All";

/** The equity timeframe each range reads; All asks for the longest one (5 years), drawn from the account's first day. */
export const TWIN_QUERY: Record<TwinRange, EquityRange> = { "1D": "1D", "7D": "1W", "1M": "1M", "3M": "3M", "1Y": "1Y", All: "5Y" };

/**
 * Pure: which ranges have history for their whole span. 1D and All always
 * do (All starts on the account's first day); the others only when they
 * start on or after it (`firstAt`, the first holdings snapshot), so a range
 * is never drawn from a shorter history than it names. All on while the
 * first day is not known yet.
 */
export function twinRangesOn(firstAt: number | null, nowMs: number): Record<TwinRange, boolean> {
  const out = {} as Record<TwinRange, boolean>;
  for (const r of TWIN_RANGES) {
    const from = r === "1D" || r === "All" ? null : nominalStart(TWIN_QUERY[r], nowMs);
    out[r] = from === null || firstAt === null || from >= firstAt;
  }
  return out;
}

/* ------------------------------------------------------------------ the two portfolios */

/** One line of a portfolio: a position, or the cash in one currency (kind "cash"). */
export type TwinHolding = {
  key: string;
  kind: string;
  symbol: string;
  ticker: string | null;
  label: string;
  /** Share of the portfolio's value, cash included, percent; null when it cannot be told (another currency). */
  weight: number | null;
};

export type TwinSide = {
  /** Value, cash included, in the card's currency. */
  value: number;
  /** Today's (or the last session's) move. */
  day: { amount: number; pct: number } | null;
  /** Since what was paid, at the current prices; null unless every position has a cost basis. */
  costReturn: number | null;
  /** The money result since bought (or as a screenshot showed it); null when unknown. */
  allTime: AllTime | null;
  holdings: TwinHolding[];
};

/** Where Falcon's portfolio comes from: for now always a copy of the member's. */
export type TwinSource = "copy";

export type Twin = { falcon: TwinSide; yours: TwinSide; source: TwinSource };

/** Pure: Falcon's portfolio beside the member's. For now an exact copy: same holdings, weights, value, cost and moves. */
export function falconTwin(yours: TwinSide): Twin {
  return { yours, falcon: { ...yours, holdings: yours.holdings.map((h) => ({ ...h })) }, source: "copy" };
}

/** One row of the comparison table; a weight is null where that portfolio does not hold it. */
export type TwinRow = { holding: TwinHolding; falcon: number | null; yours: number | null };

/**
 * Pure: every holding of either portfolio once, with its weight in each
 * (null where one does not hold it), the largest first (Falcon's weight, then
 * the member's), cash last, then by label.
 */
export function twinRows(falcon: readonly TwinHolding[], yours: readonly TwinHolding[]): TwinRow[] {
  const rows = new Map<string, TwinRow>();
  for (const h of falcon) rows.set(h.key, { holding: h, falcon: h.weight ?? 0, yours: null });
  for (const h of yours) {
    const row = rows.get(h.key);
    if (row) row.yours = h.weight ?? 0;
    else rows.set(h.key, { holding: h, falcon: null, yours: h.weight ?? 0 });
  }
  const size = (r: TwinRow) => Math.max(r.falcon ?? -1, r.yours ?? -1);
  return Array.from(rows.values()).sort(
    (a, b) =>
      Number(a.holding.kind === "cash") - Number(b.holding.kind === "cash") ||
      (b.falcon ?? -1) - (a.falcon ?? -1) ||
      size(b) - size(a) ||
      a.holding.label.localeCompare(b.holding.label),
  );
}

/* ------------------------------------------------------------------ curves and returns */

/** One moment of the chart: the member's value and Falcon's. */
export type TwinPoint = { t: number; yours: number; falcon: number };

export type TwinCurves = { points: TwinPoint[]; yours: EquityCurve; falcon: EquityCurve };

/**
 * Pure: each portfolio's own history (values and return index, no
 * benchmark). Falcon's copy reads the member's; a managed portfolio brings
 * its own here.
 */
export function twinSeries(points: readonly EquityPoint[]): { yours: EquityPoint[]; falcon: EquityPoint[] } {
  const plain = (ps: readonly EquityPoint[]): EquityPoint[] => ps.map((p) => ({ t: p.t, v: p.v, spy: null, ...(typeof p.r === "number" ? { r: p.r } : {}) }));
  // Falcon (source "copy") reads the member's history again, not the member's finished line.
  return { yours: plain(points), falcon: plain(points) };
}

/**
 * Pure: both lines, each from its own history through finishCurve (the
 * time-weighted return, scaled to end at its live total at `nowMs`), never
 * before the account's first day. While Falcon's is the copy, the two lines
 * are the same.
 */
export function twinCurves(points: readonly EquityPoint[], twin: Twin, nowMs: number, firstAt: number | null): TwinCurves {
  const series = twinSeries(points);
  const yours = finishCurve(series.yours, twin.yours.value, nowMs, firstAt);
  const falcon = finishCurve(series.falcon, twin.falcon.value, nowMs, firstAt);
  const falconAt = new Map(falcon.points.map((p) => [p.t, p.v]));
  const out: TwinPoint[] = yours.points.map((p) => ({ t: p.t, yours: p.v, falcon: falconAt.get(p.t) ?? p.v }));
  return { points: out, yours, falcon };
}

/**
 * Both returns on the same basis, so they compare: "cost" since what was
 * paid when both portfolios have a cost basis for every position, else
 * "range" over the chart's range. `vs`: Falcon's minus the member's, in
 * percentage points. Null where a figure is not known.
 */
export type TwinReturns = { basis: "cost" | "range"; falcon: number | null; yours: number | null; vs: number | null };

export function twinReturns(twin: Twin, curves: Pick<TwinCurves, "yours" | "falcon"> | null): TwinReturns {
  if (twin.falcon.costReturn !== null && twin.yours.costReturn !== null) {
    return { basis: "cost", falcon: twin.falcon.costReturn, yours: twin.yours.costReturn, vs: twin.falcon.costReturn - twin.yours.costReturn };
  }
  const falcon = curves && curves.falcon.points.length > 1 ? curves.falcon.pct : null;
  const yours = curves && curves.yours.points.length > 1 ? curves.yours.pct : null;
  return { basis: "range", falcon, yours, vs: falcon !== null && yours !== null ? falcon - yours : null };
}

/**
 * Pure: the y centres of the two end labels, pushed apart to at least `gap`
 * pixels around their midpoint and kept inside [top, bottom]; the first
 * stays above when they meet.
 */
export function spreadLabels(a: number, b: number, gap: number, top: number, bottom: number): [number, number] {
  if (Math.abs(a - b) >= gap) return [clamp(a, top, bottom), clamp(b, top, bottom)];
  const upper = a <= b ? "a" : "b";
  let mid = (a + b) / 2;
  mid = clamp(mid, top + gap / 2, bottom - gap / 2);
  const hi = mid - gap / 2;
  const lo = mid + gap / 2;
  return upper === "a" ? [hi, lo] : [lo, hi];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

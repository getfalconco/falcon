import { finishCurve, nominalStart, type EquityCurve, type EquityPoint, type EquityRange } from "./equity";
import type { AllTime } from "./positions-view";

/**
 * Pure: the Today page's portfolio card (today/TodayPositions.tsx) and its
 * chart (today/PortfolioChart.tsx): the member's holdings with their weights,
 * the ranges and the value line. The lines are real history (holdings
 * snapshots x market prices, /api/portfolio/equity, lib/workspace/equity.ts)
 * as time-weighted returns (an import or a clear is no gain or loss), scaled
 * to end at the live total. Nothing here trades, stores or advises.
 */

/* ------------------------------------------------------------------ ranges */

export type ChartRange = "1D" | "7D" | "1M" | "3M" | "1Y" | "All";
export const CHART_RANGES: readonly ChartRange[] = ["1D", "7D", "1M", "3M", "1Y", "All"];
export const DEFAULT_CHART_RANGE: ChartRange = "All";

/** The equity timeframe each range reads; All asks for the longest one (5 years), drawn from the account's first day. */
export const CHART_QUERY: Record<ChartRange, EquityRange> = { "1D": "1D", "7D": "1W", "1M": "1M", "3M": "3M", "1Y": "1Y", All: "5Y" };

/**
 * Pure: which ranges have history for their whole span. 1D and All always
 * do (All starts on the account's first day); the others only when they
 * start on or after it (`firstAt`, the first holdings snapshot), so a range
 * is never drawn from a shorter history than it names. All on while the
 * first day is not known yet.
 */
export function chartRangesOn(firstAt: number | null, nowMs: number): Record<ChartRange, boolean> {
  const out = {} as Record<ChartRange, boolean>;
  for (const r of CHART_RANGES) {
    const from = r === "1D" || r === "All" ? null : nominalStart(CHART_QUERY[r], nowMs);
    out[r] = from === null || firstAt === null || from >= firstAt;
  }
  return out;
}

/* ------------------------------------------------------------------ the portfolio */

/** One line of a portfolio: a position, or the cash in one currency (kind "cash"). */
export type PortfolioHolding = {
  key: string;
  kind: string;
  symbol: string;
  ticker: string | null;
  label: string;
  /** Share of the portfolio's value, cash included, percent; null when it cannot be told (another currency). */
  weight: number | null;
};

export type PortfolioSide = {
  /** Value, cash included, in the card's currency. */
  value: number;
  /** Today's (or the last session's) move. */
  day: { amount: number; pct: number } | null;
  /** Since what was paid, at the current prices; null unless every position has a cost basis. */
  costReturn: number | null;
  /** The money result since bought (or as a screenshot showed it); null when unknown. */
  allTime: AllTime | null;
  holdings: PortfolioHolding[];
};

/** Pure: the holdings for the table, the largest first, cash last, then by label. */
export function portfolioRows(holdings: readonly PortfolioHolding[]): PortfolioHolding[] {
  return [...holdings].sort(
    (a, b) => Number(a.kind === "cash") - Number(b.kind === "cash") || (b.weight ?? -1) - (a.weight ?? -1) || a.label.localeCompare(b.label),
  );
}

/* ------------------------------------------------------------------ curve and return */

/**
 * Pure: the member's line from their history through finishCurve (the
 * time-weighted return, scaled to end at the live total at `nowMs`), never
 * before the account's first day.
 */
export function portfolioCurve(points: readonly EquityPoint[], value: number, nowMs: number, firstAt: number | null): EquityCurve {
  const plain = points.map((p) => ({ t: p.t, v: p.v, spy: null, ...(typeof p.r === "number" ? { r: p.r } : {}) }));
  return finishCurve(plain, value, nowMs, firstAt);
}

/**
 * The member's return: "cost" since what was paid when every position has a
 * cost basis, else "range" over the chart's range. Null when not known.
 */
export type PortfolioReturn = { basis: "cost" | "range"; pct: number | null };

export function portfolioReturn(side: Pick<PortfolioSide, "costReturn">, curve: Pick<EquityCurve, "points" | "pct"> | null): PortfolioReturn {
  if (side.costReturn !== null) return { basis: "cost", pct: side.costReturn };
  return { basis: "range", pct: curve && curve.points.length > 1 ? curve.pct : null };
}

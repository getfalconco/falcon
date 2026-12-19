import { finishCurve, nominalStart, type EquityCurve, type EquityPoint, type EquityRange, type HoldingsSnapshot, type SnapshotPosition } from "./equity";
import type { AllTime } from "./positions-view";

/**
 * Pure: the Today page's "Falcon vs Yours" card (today/TodayPositions.tsx).
 * Two portfolios side by side: the member's, and Falcon Duo, a
 * paper copy of the member's portfolio that Falcon improves in their style
 * (the Analyst Office's Twin: twin_books and twin_trades). Until Falcon has made its first changes (no paper trade
 * yet) both sides show the member's portfolio (same holdings, weights, value
 * and cost), so both lines, both values and both weight columns match and
 * "vs. You" is 0.00%. Once it has traded, `falconTwin` shows Falcon Duo's own
 * value, weights and returns from the server's answer (FalconAnswer,
 * /api/portfolio/equity?twin=1). Nothing here trades, stores or advises.
 *
 * The lines are real history (holdings snapshots x market prices,
 * /api/portfolio/equity, lib/workspace/equity.ts) as time-weighted returns
 * (an import or a clear is no gain or loss), each scaled to end at its live
 * total. Falcon's history is the member's until the copy started, then the
 * copy's own (twinSnapshots), its paper trades counted as rebalances inside
 * it, not money in or out.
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

/** Where Falcon's portfolio comes from: the copy of the member's (no paper trade yet), or the Twin's own book. */
export type TwinSource = "copy" | "twin";

/** Falcon's history points (its own, from the server) when the source is "twin". */
export type Twin = { falcon: TwinSide; yours: TwinSide; source: TwinSource; falconPoints?: EquityPoint[] };

/** One paper trade as the card shows it: what the copy did, when. */
export type FalconTrade = { at: number; ticker: string; side: "buy" | "sell"; verb: "trimmed" | "sold all of" | "added to" | "bought" };

/**
 * Falcon's side as the server computes it (lib/office/twin-server.ts) from
 * the Twin's book at live prices: present only once the copy has traded.
 * Weights in percent of the copy's value; no quantities.
 */
export type FalconAnswer = {
  currency: string;
  seededAt: number;
  value: number;
  day: { amount: number; pct: number } | null;
  costReturn: number | null;
  holdings: { ticker: string; weight: number }[];
  /** Cash, percent of the copy's value. */
  cash: number;
  /** Newest first. */
  trades: FalconTrade[];
  points: EquityPoint[];
};

/**
 * Pure: Falcon's portfolio beside the member's. Without a paper trade (no
 * answer, no trades, or another currency) an exact copy: same holdings,
 * weights, value, cost and moves. With trades, the copy's own figures; each
 * holding keeps the member's row (logo, label) when the member holds it too.
 */
export function falconTwin(yours: TwinSide, falcon: FalconAnswer | null = null, currency: string | null = null): Twin {
  if (!falcon || !falcon.trades.length || (currency !== null && falcon.currency !== currency)) {
    return { yours, falcon: { ...yours, holdings: yours.holdings.map((h) => ({ ...h })) }, source: "copy" };
  }
  const byTicker = new Map(yours.holdings.filter((h) => h.ticker).map((h) => [h.ticker!, h]));
  const holdings: TwinHolding[] = falcon.holdings
    .filter((h) => h.weight > 0)
    .map((h) => {
      const mine = byTicker.get(h.ticker);
      return mine ? { ...mine, weight: h.weight } : { key: `twin|${h.ticker}`, kind: "stock", symbol: h.ticker, ticker: h.ticker, label: h.ticker, weight: h.weight };
    });
  if (falcon.cash >= 0.005) holdings.push({ key: `cash:${falcon.currency}`, kind: "cash", symbol: falcon.currency, ticker: null, label: falcon.currency, weight: falcon.cash });
  return { yours, falcon: { value: falcon.value, day: falcon.day, costReturn: falcon.costReturn, allTime: null, holdings }, source: "twin", falconPoints: falcon.points };
}

/* ------------------------------------------------------------------ the copy's history */

/** The Twin's book as the history needs it: what it started from, its cash now, its paper fills (any order). */
export type TwinBookHistory = {
  seededAt: number;
  currency: string;
  seed: readonly { ticker: string; shares: number }[];
  /** Cash now (after every fill). */
  cash: number;
  trades: readonly { at: number; ticker: string; side: "buy" | "sell"; shares: number; fillPrice: number }[];
};

/** Pure: the copy's cash when it started: today's cash with every fill since undone. */
export function twinSeedCash(book: Pick<TwinBookHistory, "cash" | "trades" | "seededAt">): number {
  return book.cash + book.trades.filter((t) => t.at >= book.seededAt).reduce((s, t) => s + (t.side === "buy" ? 1 : -1) * t.shares * t.fillPrice, 0);
}

const twinPosition = (ticker: string, quantity: number, currency: string): SnapshotPosition => ({ account_id: "twin", kind: "stock", symbol: ticker, ticker, quantity, multiplier: 1, currency, price: null });

/**
 * Pure: Falcon's holdings over time, as snapshots: the member's own before
 * the copy started, the copy's seed from `seededAt` (a new segment: money in
 * or out there is no gain or loss), then one snapshot per paper trade
 * (source "twin_trade", a rebalance: snapshotPoints keeps it in the same
 * segment). The seed's cash is today's cash with the fills undone.
 */
export function twinSnapshots(member: readonly HoldingsSnapshot[], book: TwinBookHistory): HoldingsSnapshot[] {
  const trades = [...book.trades].filter((t) => t.at >= book.seededAt).sort((a, b) => a.at - b.at);
  let cash = twinSeedCash(book);
  const shares = new Map<string, number>();
  for (const p of book.seed) if (p.shares > 0) shares.set(p.ticker, (shares.get(p.ticker) ?? 0) + p.shares);
  const snap = (at: number, source: HoldingsSnapshot["source"]): HoldingsSnapshot => ({
    at,
    source,
    positions: [...shares].filter(([, n]) => n > 1e-9).map(([t, n]) => twinPosition(t, n, book.currency)),
    cash: [{ account_id: "twin", currency: book.currency, cash }],
  });
  const out: HoldingsSnapshot[] = member.filter((s) => s.at < book.seededAt).map((s) => ({ ...s }));
  out.push(snap(book.seededAt, "twin_seed"));
  for (const t of trades) {
    const n = t.shares * t.fillPrice;
    shares.set(t.ticker, Math.max(0, (shares.get(t.ticker) ?? 0) + (t.side === "buy" ? t.shares : -t.shares)));
    cash += t.side === "buy" ? -n : n;
    // Never two snapshots at one instant: a fill in the same millisecond as the one before moves 1 ms on.
    const at = Math.max(t.at, out[out.length - 1]!.at + 1);
    out.push(snap(at, "twin_trade"));
  }
  return out;
}

/** Pure: how the card words each paper trade (sold to nothing, sold part, bought more, bought new), newest first. */
export function twinTradeViews(book: Pick<TwinBookHistory, "seed" | "trades" | "seededAt">): FalconTrade[] {
  const shares = new Map<string, number>();
  for (const p of book.seed) shares.set(p.ticker, (shares.get(p.ticker) ?? 0) + p.shares);
  const out: FalconTrade[] = [];
  for (const t of [...book.trades].filter((x) => x.at >= book.seededAt).sort((a, b) => a.at - b.at)) {
    const before = shares.get(t.ticker) ?? 0;
    const after = Math.max(0, before + (t.side === "buy" ? t.shares : -t.shares));
    shares.set(t.ticker, after);
    out.push({ at: t.at, ticker: t.ticker, side: t.side, verb: t.side === "sell" ? (after <= 1e-9 ? "sold all of" : "trimmed") : before > 1e-9 ? "added to" : "bought" });
  }
  return out.reverse();
}

/**
 * Pure: Falcon's figures at live prices (percent figures as the card shows
 * them). Day: the positions' move since the prior close, when every position
 * has one. Cost return: what the copy is worth now against what it started
 * from at cost (its seed cash plus every seed position at what was paid),
 * over the seed's cost; null unless every seed position has a cost. With no
 * trade this equals the member's return since what was paid.
 */
export function falconFigures(
  positions: readonly { ticker: string; shares: number }[],
  cash: number,
  quotes: ReadonlyMap<string, { price: number; change: number | null }>,
  seed: readonly { ticker: string; shares: number; cost: number | null }[],
  seedCash: number,
): Pick<FalconAnswer, "value" | "day" | "costReturn" | "holdings" | "cash"> | null {
  let value = cash;
  let day = 0;
  let dayKnown = true;
  const rows: { ticker: string; value: number }[] = [];
  for (const p of positions) {
    if (!(p.shares > 0)) continue;
    const q = quotes.get(p.ticker);
    if (!q || !(q.price > 0)) return null;
    value += p.shares * q.price;
    rows.push({ ticker: p.ticker, value: p.shares * q.price });
    if (q.change === null) dayKnown = false;
    else day += p.shares * q.change;
  }
  if (!(value > 0)) return null;
  const paid = seed.every((p) => p.cost !== null && p.cost > 0) && seed.length ? seed.reduce((s, p) => s + p.shares * p.cost!, 0) : null;
  return {
    value,
    day: dayKnown && rows.length && value - day > 0 ? { amount: day, pct: (day / (value - day)) * 100 } : null,
    costReturn: paid ? ((value - (seedCash + paid)) / paid) * 100 : null,
    holdings: rows.map((r) => ({ ticker: r.ticker, weight: (r.value / value) * 100 })).sort((a, b) => b.weight - a.weight),
    cash: (cash / value) * 100,
  };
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
 * benchmark). The copy reads the member's; the Twin brings its own
 * (`falconPoints`, from twinSnapshots on the server).
 */
export function twinSeries(points: readonly EquityPoint[], falconPoints: readonly EquityPoint[] | null = null): { yours: EquityPoint[]; falcon: EquityPoint[] } {
  const plain = (ps: readonly EquityPoint[]): EquityPoint[] => ps.map((p) => ({ t: p.t, v: p.v, spy: null, ...(typeof p.r === "number" ? { r: p.r } : {}) }));
  // The copy (source "copy") reads the member's history again, not the member's finished line.
  return { yours: plain(points), falcon: plain(falconPoints && falconPoints.length ? falconPoints : points) };
}

/**
 * Pure: both lines, each from its own history through finishCurve (the
 * time-weighted return, scaled to end at its live total at `nowMs`), never
 * before the account's first day. While Falcon's is the copy, the two lines
 * are the same.
 */
export function twinCurves(points: readonly EquityPoint[], twin: Twin, nowMs: number, firstAt: number | null): TwinCurves {
  const series = twinSeries(points, twin.source === "twin" ? twin.falconPoints ?? null : null);
  const yours = finishCurve(series.yours, twin.yours.value, nowMs, firstAt);
  const falcon = finishCurve(series.falcon, twin.falcon.value, nowMs, firstAt);
  // Falcon's value at each of the member's times: its point there, else its last one before (its line steps), else its first.
  const fp = falcon.points;
  let j = 0;
  const out: TwinPoint[] = yours.points.map((p) => {
    if (!fp.length) return { t: p.t, yours: p.v, falcon: p.v };
    while (j + 1 < fp.length && fp[j + 1]!.t <= p.t) j++;
    return { t: p.t, yours: p.v, falcon: fp[j]!.v };
  });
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

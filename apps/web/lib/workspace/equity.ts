import { STOCK_LIKE, contractSize, quoteSymbol, type PortfolioAccount, type PortfolioPosition, type PositionKind } from "../portfolio-holdings";
import { addDays, isNyseEarlyClose, isNyseSession, nyInstantMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { CLOSE_MIN, EARLY_CLOSE_MIN, OPEN_MIN, nyDate } from "./market-status";

/**
 * Pure: the equity curve (/api/portfolio/equity) from the member's real
 * history. Falcon records a snapshot of the holdings every time they change
 * (an import, a paper account, Clear portfolio, a pruned ticker list:
 * lib/portfolio-store.ts, table public.portfolio_holdings_history), and the
 * curve is rebuilt from those snapshots x market prices:
 *
 *   value(t)   cash of the snapshot in force at t + each of its positions x
 *              multiplier x the price at t (the last bar at or before t)
 *   start      the first snapshot (the moment the member connected: the
 *              account's first day). Nothing is drawn before it, neither the
 *              curve nor SPY: a timeframe that begins earlier starts there
 *              and says so ("Since Nov 18", historyStart, rangeCoverage)
 *   steps      at a snapshot's time the holdings change, so the value steps
 *   return     the time-weighted index (returnIndex, `r`): moved by prices
 *              only, never by a change of holdings (an import, a clear, a
 *              reset), so money coming or going is no gain or loss
 *   held       options, futures and others are held at the price recorded in
 *              the snapshot (the import's) until a newer snapshot: no
 *              reliable free history for contracts
 *   timeline   the exchange-traded symbols' bars (crypto's 24/7 bars only when
 *              nothing else is priced), plus the snapshot times
 *   now        the live total closes the curve (finishCurve), so it ends at the
 *              Positions card's figure; the drawn line is the index scaled to
 *              end there
 */

export type EquityRange = "1D" | "1W" | "1M" | "3M" | "YTD" | "1Y" | "5Y";
/** The timeframes; 5Y is the longest history fetched. */
export const EQUITY_RANGES: readonly EquityRange[] = ["1D", "1W", "1M", "3M", "YTD", "1Y", "5Y"];
export const DEFAULT_RANGE: EquityRange = "1M";

/** One symbol's closes, oldest first: epoch ms and prices of the same length; `prev` is the close before the range (1D: yesterday's). */
export type PriceSeries = { t: number[]; c: number[]; prev?: number };

/* ------------------------------------------------------------------ snapshots */

/** Stored sources, then the Twin's (lib/workspace/twin.ts twinSnapshots, never stored): its start, and a paper trade (a rebalance, not money in or out). */
export type SnapshotSource = "broker" | "screenshot" | "csv" | "paper" | "clear" | "prune" | "initial" | "twin_seed" | "twin_trade";

/** One position as a snapshot keeps it: what was held, never what it cost. */
export type SnapshotPosition = {
  account_id: string;
  kind: PositionKind;
  symbol: string;
  ticker: string | null;
  quantity: number;
  multiplier: number;
  currency: string;
  /** The price at the snapshot (the import's), for positions without a price history here (options, futures, others). */
  price: number | null;
};

export type SnapshotCash = { account_id: string; currency: string; cash: number };

/** The full holdings from a moment on, until the next snapshot. */
export type HoldingsSnapshot = { at: number; source: SnapshotSource; positions: SnapshotPosition[]; cash: SnapshotCash[] };

/** Pure: the holdings as a snapshot keeps them (positions with a quantity; balances with cash), in a stable order. */
export function snapshotOf(accounts: readonly PortfolioAccount[], positions: readonly PortfolioPosition[]): Pick<HoldingsSnapshot, "positions" | "cash"> {
  const accountCurrency = new Map(accounts.map((a) => [a.id, a.currency]));
  const ps: SnapshotPosition[] = positions
    .filter((p) => p.quantity !== null && Number.isFinite(p.quantity) && p.quantity !== 0)
    .map((p) => {
      const size = contractSize(p);
      const price = p.price ?? (p.marketValue !== null && p.quantity ? p.marketValue / (p.quantity * size) : null);
      return {
        account_id: p.accountId,
        kind: p.kind,
        symbol: p.symbol,
        ticker: p.ticker,
        quantity: p.quantity!,
        multiplier: size,
        currency: p.currency ?? accountCurrency.get(p.accountId) ?? "USD",
        price: price !== null && Number.isFinite(price) ? price : null,
      };
    })
    .sort((a, b) => a.account_id.localeCompare(b.account_id) || a.kind.localeCompare(b.kind) || a.symbol.localeCompare(b.symbol));
  const cash: SnapshotCash[] = accounts
    .filter((a) => a.cash !== null && Number.isFinite(a.cash))
    .map((a) => ({ account_id: a.id, currency: a.currency ?? "USD", cash: a.cash! }))
    .sort((a, b) => a.account_id.localeCompare(b.account_id) || a.currency.localeCompare(b.currency));
  return { positions: ps, cash };
}

/** Pure: whether two snapshots hold the same things (prices left out: a new import price alone is no change). */
export function sameHoldings(a: Pick<HoldingsSnapshot, "positions" | "cash">, b: Pick<HoldingsSnapshot, "positions" | "cash">): boolean {
  const key = (s: Pick<HoldingsSnapshot, "positions" | "cash">) =>
    JSON.stringify([s.positions.map((p) => [p.account_id, p.kind, p.symbol, p.quantity, p.multiplier, p.currency]), s.cash.map((c) => [c.account_id, c.currency, c.cash])]);
  return key(a) === key(b);
}

/** Pure: the symbol a snapshot position's price series is looked up by; null when it is held at its recorded price. */
export function seriesSymbol(p: Pick<SnapshotPosition, "kind" | "symbol" | "ticker" | "currency">): string | null {
  if (!STOCK_LIKE.has(p.kind) && p.kind !== "crypto") return null;
  return quoteSymbol({ kind: p.kind, symbol: p.symbol, ticker: p.ticker, currency: p.currency });
}

/** Pure: the snapshots that matter from `from` on: the last one in force at `from`, then every later one up to `nowMs`. */
export function snapshotsInRange(snapshots: readonly HoldingsSnapshot[], from: number, nowMs: number): HoldingsSnapshot[] {
  const sorted = [...snapshots].filter((s) => s.at <= nowMs).sort((a, b) => a.at - b.at);
  let first = 0;
  for (let i = 0; i < sorted.length; i++) if (sorted[i]!.at <= from) first = i;
  return sorted.slice(first);
}

/* ------------------------------------------------------------------ the curve */

export type EquityPoint = {
  t: number;
  v: number;
  /** SPY, raw until finishCurve scales it to the first value. */
  spy: number | null;
  /** The time-weighted return index (returnIndex): 1 at the first point, moved by prices only; absent from an older answer. */
  r?: number;
};

export type EquityCurve = {
  points: EquityPoint[];
  start: number | null;
  end: number | null;
  change: number | null;
  pct: number | null;
  /** SPY's move over the same points, percent; null without SPY. */
  spyPct: number | null;
  /** When the member's history begins (the first snapshot); null without one. */
  firstAt: number | null;
};

/**
 * Pure: the time-weighted return index of a curve's values, 1 at the first.
 * `segments[i]` names the holdings in force at point i (a snapshot): between
 * two points of the same holdings the index moves by their values' ratio;
 * across a change of holdings (an import, a clear, a reset, a broker linked
 * or removed) it holds still, so money coming or going is no gain or loss. A
 * stretch worth nothing holds still too, and the index goes on from there
 * when holdings come back.
 */
export function returnIndex(values: readonly number[], segments: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const a = values[i - 1];
    const b = values[i]!;
    out.push(i === 0 ? 1 : segments[i] === segments[i - 1] && a! > 0 && b > 0 ? out[i - 1]! * (b / a!) : out[i - 1]!);
  }
  return out;
}

/** The last close at or before `t` (series oldest first), or null before the first. */
function closeAt(s: PriceSeries, t: number, from: { i: number }): number | null {
  if (from.i > 0 && s.t[from.i]! > t) from.i = 0;
  while (from.i + 1 < s.t.length && s.t[from.i + 1]! <= t) from.i++;
  return s.t[from.i]! <= t ? s.c[from.i]! : null;
}

const usable = (s: PriceSeries | null | undefined): s is PriceSeries => !!s && s.t.length > 0 && s.t.length === s.c.length;

/**
 * Pure: the curve's points from `from` (the timeframe's start; for 1D the
 * session's) to `nowMs`, never before the first snapshot. Values in
 * `currency` only (other currencies are left out, as in the total). With
 * `fromPrevious` (1D), when the holdings were already in force before the
 * session, the first point is yesterday's close, so the day's change matches
 * the Positions card's "today". Each point carries its return index `r`
 * (returnIndex over the snapshot in force). A snapshot `continues` says is a
 * rebalance (the Twin's paper trades: value moved between cash and shares,
 * none in or out) stays in the segment before it, so the index moves through
 * it. The live end point is finishCurve's.
 */
export function snapshotPoints({
  snapshots,
  series,
  from,
  nowMs,
  currency,
  spy = null,
  fromPrevious = false,
  continues,
}: {
  snapshots: readonly HoldingsSnapshot[];
  series: Readonly<Record<string, PriceSeries>>;
  from: number;
  nowMs: number;
  currency: string;
  spy?: PriceSeries | null;
  fromPrevious?: boolean;
  continues?: (s: HoldingsSnapshot) => boolean;
}): { points: EquityPoint[]; firstAt: number | null } {
  const all = [...snapshots].sort((a, b) => a.at - b.at);
  if (!all.length) return { points: [], firstAt: null };
  const firstAt = all[0]!.at;
  const start = Math.max(from, firstAt);
  if (start > nowMs) return { points: [], firstAt };
  const inRange = snapshotsInRange(all, start, nowMs);

  const held = (s: HoldingsSnapshot) => s.positions.filter((p) => p.currency === currency);
  const priced = new Set<string>();
  const sessions = new Set<string>();
  for (const s of inRange)
    for (const p of held(s)) {
      const sym = seriesSymbol(p);
      if (!sym || !usable(series[sym])) continue;
      priced.add(sym);
      if (p.kind !== "crypto") sessions.add(sym);
    }
  const clock = (sessions.size ? [...sessions] : [...priced]).map((s) => series[s]!);
  if (!clock.length && usable(spy)) clock.push(spy);

  const times = new Set<number>([start]);
  for (const s of clock) for (const t of s.t) if (t > start && t <= nowMs) times.add(t);
  // A snapshot inside the range: the old holdings just before it, the new ones from it, so the curve steps.
  for (const s of inRange)
    if (s.at > start) {
      times.add(s.at - 1);
      times.add(s.at);
    }
  const timeline = [...times].sort((a, b) => a - b);

  const cursors = new Map<string, { i: number }>();
  const cur = (sym: string) => cursors.get(sym) ?? (cursors.set(sym, { i: 0 }), cursors.get(sym)!);
  const spyCursor = { i: 0 };
  const valueAt = (s: HoldingsSnapshot, t: number, usePrev: boolean) => {
    let v = s.cash.filter((c) => c.currency === currency).reduce((sum, c) => sum + c.cash, 0);
    for (const p of held(s)) {
      const sym = seriesSymbol(p);
      const ser = sym ? series[sym] : undefined;
      let price: number | null = null;
      if (usable(ser)) price = usePrev && typeof ser.prev === "number" ? ser.prev : closeAt(ser, t, cur(sym!)) ?? p.price ?? ser.c[0]!;
      else price = p.price;
      if (price !== null) v += p.quantity * p.multiplier * price;
    }
    return v;
  };

  // Segment of each snapshot in force: its own, or the one before it for a rebalance.
  const segmentOf: number[] = [];
  inRange.forEach((s, i) => segmentOf.push(i > 0 && continues?.(s) ? segmentOf[i - 1]! : i));
  let k = 0;
  const points: EquityPoint[] = [];
  const segments: number[] = [];
  const inForce = (t: number) => {
    while (k + 1 < inRange.length && inRange[k + 1]!.at <= t) k++;
    return inRange[k]!;
  };
  if (fromPrevious && inRange[0]!.at < start) {
    const s = inRange[0]!;
    const syms = held(s).map(seriesSymbol).filter((x): x is string => x !== null && usable(series[x]));
    if (syms.length && syms.every((x) => typeof series[x]!.prev === "number")) {
      points.push({ t: start - 1, v: valueAt(s, start, true), spy: usable(spy) && typeof spy.prev === "number" ? spy.prev : null });
      segments.push(0);
    }
  }
  for (const t of timeline) {
    points.push({ t, v: valueAt(inForce(t), t, false), spy: usable(spy) ? closeAt(spy, t, spyCursor) : null });
    segments.push(segmentOf[k]!);
  }
  const index = returnIndex(points.map((p) => p.v), segments);
  points.forEach((p, i) => (p.r = index[i]!));
  return { points, firstAt };
}

/**
 * Pure: the curve closed with the live total at `nowMs` (the Positions
 * card's figure), never before the account's first day: points before
 * `firstAt` are dropped (a server or cache that still sends a lead-in draws
 * nothing there). With the return index on every point, the line drawn is
 * the index scaled to end at the live total, and the change is the index's:
 * the live total links to the last point (the same holdings, its move since
 * that bar), so holdings coming or going never read as a gain or a loss.
 * Without it (an older answer), the raw values, the change counted from the
 * first point. SPY is rebased to the line's value at the first point, so
 * both start together on the account's first day.
 */
export function finishCurve(points: readonly EquityPoint[], total: number, nowMs: number, firstAt: number | null): EquityCurve {
  const out = points.filter((p) => firstAt === null || p.t >= firstAt).map((p) => ({ ...p }));
  if (!out.length) return { points: [], start: null, end: null, change: null, pct: null, spyPct: null, firstAt };
  const lastSpy = [...out].reverse().find((p) => p.spy !== null)?.spy ?? null;
  const indexed = out.every((p) => typeof p.r === "number" && Number.isFinite(p.r) && p.r > 0);
  const last = out[out.length - 1]!;
  const rLive = indexed ? (last.v > 0 && total > 0 ? (last.r! * total) / last.v : last.r!) : undefined;
  if (nowMs > last.t) out.push({ t: nowMs, v: total, spy: lastSpy, ...(rLive !== undefined ? { r: rLive } : {}) });
  else {
    last.v = total;
    if (rLive !== undefined) last.r = rLive;
  }
  if (indexed) for (const p of out) p.v = (p.r! / rLive!) * total;
  const v0 = out[0]!.v;
  // SPY's anchor: its value at the first point (else the nearest one after it).
  const anchor = out.find((p) => p.spy !== null)?.spy ?? null;
  for (const p of out) p.spy = anchor && p.spy !== null ? (v0 * p.spy) / anchor : null;
  const end = out[out.length - 1]!.v;
  const change = end - v0;
  const spyEnd = [...out].reverse().find((p) => p.spy !== null)?.spy ?? null;
  const pct = indexed ? (rLive! / out[0]!.r! - 1) * 100 : v0 ? (change / Math.abs(v0)) * 100 : 0;
  const spyPct = spyEnd !== null && anchor && v0 ? ((spyEnd - v0) / Math.abs(v0)) * 100 : null;
  return { points: out, start: v0, end, change, pct, spyPct, firstAt };
}

/* ------------------------------------------------------------------ resolution */

export type BarInterval = "5m" | "15m" | "30m" | "60m" | "1d";

/** Bars per trading day (6.5 hours), and the longest span Yahoo serves them for. */
const BARS: { interval: BarInterval; perDay: number; maxDays: number }[] = [
  { interval: "5m", perDay: 78, maxDays: 59 },
  { interval: "15m", perDay: 26, maxDays: 59 },
  { interval: "30m", perDay: 13, maxDays: 59 },
  { interval: "60m", perDay: 7, maxDays: 729 },
  { interval: "1d", perDay: 1, maxDays: Infinity },
];

/** Bars the real part should come to at most: dense enough to look like trading, sparse enough not to look like noise. */
export const TARGET_POINTS = 250;

/** Pure: the finest bar size that keeps a span of real history under TARGET_POINTS (trading days are 5 of 7). */
export function chooseInterval(spanMs: number): BarInterval {
  const days = Math.max(spanMs, 0) / DAY_MS;
  const tradingDays = Math.max(1, (days * 5) / 7);
  return (BARS.find((b) => days <= b.maxDays && tradingDays * b.perDay <= TARGET_POINTS) ?? BARS[BARS.length - 1]!).interval;
}

/**
 * Pure: at most about `max` points, keeping each bucket's lowest and highest
 * value (`value`: the curve's, or SPY's for the flat lead-in) in time order,
 * so spikes survive and noise thins, plus the first and last points;
 * untouched when already small enough.
 */
export function downsample(points: readonly EquityPoint[], max: number, value: (p: EquityPoint) => number = (p) => p.v): EquityPoint[] {
  if (points.length <= max || max < 4) return [...points];
  const buckets = Math.max(1, Math.floor((max - 2) / 2));
  const size = (points.length - 2) / buckets;
  const out: EquityPoint[] = [points[0]!];
  for (let b = 0; b < buckets; b++) {
    const lo = 1 + Math.floor(b * size);
    const hi = Math.min(points.length - 1, 1 + Math.floor((b + 1) * size));
    if (hi <= lo) continue;
    let iMin = lo;
    let iMax = lo;
    for (let i = lo; i < hi; i++) {
      if (value(points[i]!) < value(points[iMin]!)) iMin = i;
      if (value(points[i]!) > value(points[iMax]!)) iMax = i;
    }
    for (const i of iMin === iMax ? [iMin] : [Math.min(iMin, iMax), Math.max(iMin, iMax)]) out.push(points[i]!);
  }
  out.push(points[points.length - 1]!);
  return out;
}

/* ------------------------------------------------------------------ timeframes and axes */

const DAY_MS = 86_400_000;

/** Pure: where a timeframe nominally starts before `nowMs` (YTD: January 1st); null for 1D (the session's start comes from the bars). */
export function nominalStart(range: EquityRange, nowMs: number): number | null {
  const d = new Date(nowMs);
  if (range === "1D") return null;
  if (range === "1W") return nowMs - 7 * DAY_MS;
  if (range === "YTD") return new Date(d.getFullYear(), 0, 1).getTime();
  const months = { "1M": 1, "3M": 3, "1Y": 12, "5Y": 60 }[range];
  const s = new Date(d);
  s.setMonth(s.getMonth() - months);
  return s.getTime();
}

/** Pure: the first snapshot's time when it cuts the timeframe short ("Since Nov 17"); null when the history covers it. */
export function historyStart(range: EquityRange, firstAt: number | null, from: number | null): number | null {
  if (firstAt === null || from === null) return null;
  return firstAt > from ? firstAt : null;
}

/** Pure: 3 to 5 round values spanning [min, max] for the value axis. */
export function niceTicks(min: number, max: number, target = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const raw = (max - min) / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

/**
 * Pure: what each timeframe shows for an account first seen at `firstAt`:
 * "full" when it starts after the account's first day; "since" for the
 * shortest one that starts before it (drawn from the first day, labelled
 * "Since Nov 18"); "same" for the longer ones, which would draw exactly
 * that again (the card disables them unless one is already selected).
 * 1D is always "full": its start is the session's, known from the bars.
 */
export type RangeCoverage = "full" | "since" | "same";
export function rangeCoverage(firstAt: number | null, nowMs: number): Record<EquityRange, RangeCoverage> {
  const out = {} as Record<EquityRange, RangeCoverage>;
  let covered = false;
  for (const r of EQUITY_RANGES) {
    const from = nominalStart(r, nowMs);
    if (from === null || firstAt === null || from >= firstAt) out[r] = "full";
    else {
      out[r] = covered ? "same" : "since";
      covered = true;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ the time axis */

/**
 * The chart's x axis is time, never a point's index, and only the time the
 * market is open takes width: a closed stretch (a night, a weekend, a
 * holiday) is zero wide, so no line is ever drawn across one.
 *
 *   trading    1D and 1W (intraday bars): NYSE regular-session time, as
 *              trading charts draw it. Session minutes keep their width
 *              (an early close is a shorter session); the last bar of a
 *              session meets the next session's first. Points inside a
 *              closed stretch (a snapshot at 8 PM, the live total on a
 *              Saturday) sit on the session's close.
 *   daily      1M and longer: one point per session at its close
 *              (dailyCloses), each session the same width, weekends and
 *              holidays left out. A start or a live total inside a session
 *              keeps its place inside that session's width.
 *   calendar   a curve mostly priced outside the session (crypto only,
 *              24/7, which has no closed stretches): wall-clock time.
 */
export type TimeScaleKind = "trading" | "daily" | "calendar";
export type TimeScale = {
  kind: TimeScaleKind;
  t0: number;
  t1: number;
  /** Time to a fraction of the width, 0 at t0 and 1 at t1 (clamped). */
  at(t: number): number;
  /** A fraction of the width back to time. */
  invert(f: number): number;
};

const HOUR_MS = 3_600_000;

type Session = { day: string; open: number; close: number };

/** Pure: the NYSE regular sessions that overlap [t0, t1], oldest first, with their New York date. */
export function sessionsBetween(t0: number, t1: number): Session[] {
  const out: Session[] = [];
  if (!(t1 >= t0)) return out;
  const last = nyDate(t1);
  for (let d = addDays(nyDate(t0), -1), n = 0; d <= last && n < 4000; d = addDays(d, 1), n++) {
    if (!isNyseSession(d)) continue;
    const open = nyInstantMs(d, OPEN_MIN);
    const close = nyInstantMs(d, isNyseEarlyClose(d) ? EARLY_CLOSE_MIN : CLOSE_MIN);
    if (close >= t0 && open <= t1) out.push({ day: d, open, close });
  }
  return out;
}

/** The index of the last session opened at or before `t` (sessions oldest first); -1 before the first. */
function sessionIndex(sessions: readonly Session[], t: number): number {
  let lo = 0;
  let hi = sessions.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sessions[mid]!.open <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The session `t` falls inside (the close included: bars are stamped at their start, the live total may sit on the bell); null when closed. */
function sessionOf(sessions: readonly Session[], t: number): Session | null {
  const i = sessionIndex(sessions, t);
  return i >= 0 && t <= sessions[i]!.close ? sessions[i]! : null;
}

/**
 * Whether most points (60%) fall inside a session: a curve priced by the
 * exchange, not 24/7. The two ends (the start and the live total, which may
 * sit on a night or a weekend) are left out of the count; two points alone
 * need one inside.
 */
function sessionPriced(sessions: readonly Session[], times: readonly number[]): boolean {
  if (!sessions.length) return false;
  const inside = (ts: readonly number[]) => ts.filter((t) => sessionOf(sessions, t) !== null).length;
  return times.length > 2 ? inside(times.slice(1, -1)) >= (times.length - 2) * 0.6 : inside(times) >= 1;
}

/** A piecewise-linear scale through knots (times ascending, units non-decreasing). */
function knotScale(kind: TimeScaleKind, ts: number[], us: number[]): TimeScale {
  const t0 = ts[0]!;
  const t1 = ts[ts.length - 1]!;
  const total = us[us.length - 1]! || 1;
  const seg = (arr: number[], v: number) => {
    let lo = 0;
    let hi = arr.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid]! <= v) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  return {
    kind,
    t0,
    t1,
    at(t) {
      if (t <= t0) return 0;
      if (t >= t1) return 1;
      const i = seg(ts, t);
      const span = ts[i + 1]! - ts[i]!;
      return (us[i]! + (span ? ((t - ts[i]!) / span) * (us[i + 1]! - us[i]!) : 0)) / total;
    },
    invert(f) {
      const u = Math.min(1, Math.max(0, f)) * total;
      const i = seg(us, u);
      const span = us[i + 1]! - us[i]!;
      return ts[i]! + (span ? ((u - us[i]!) / span) * (ts[i + 1]! - ts[i]!) : 0);
    },
  };
}

/** Whether a timeframe is drawn from daily closes (1M and longer). */
export function isDailyRange(range: EquityRange): boolean {
  return range !== "1D" && range !== "1W";
}

/**
 * Pure: the x scale for a timeframe's points (their times, ascending; for
 * the daily timeframes, dailyCloses' points): trading time for 1D and 1W,
 * one equal step per session from 1M on, when at least 60% of the points
 * fall inside a session; else calendar time (see TimeScale).
 */
export function timeScale(range: EquityRange, times: readonly number[]): TimeScale {
  const t0 = times[0] ?? 0;
  const t1 = Math.max(t0, times[times.length - 1] ?? t0);
  if (t1 === t0) return knotScale("calendar", [t0, t0 + 1], [0, 1]);
  const calendar = () => knotScale("calendar", [t0, t1], [0, t1 - t0]);
  const sessions = sessionsBetween(t0, t1);
  if (!sessionPriced(sessions, times)) return calendar();
  const daily = isDailyRange(range);
  const cuts = new Set<number>([t0, t1]);
  for (const s of sessions) for (const b of [s.open, s.close]) if (b > t0 && b < t1) cuts.add(b);
  const ts = [...cuts].sort((a, b) => a - b);
  const us = [0];
  for (let i = 1; i < ts.length; i++) {
    const a = ts[i - 1]!;
    const b = ts[i]!;
    const s = sessionOf(sessions, (a + b) / 2);
    // Closed: no width. Open: its minutes (trading), or its share of one session (daily).
    us.push(us[i - 1]! + (s ? (daily ? (b - a) / (s.close - s.open) : b - a) : 0));
  }
  if (!us[us.length - 1]) return calendar();
  return knotScale(daily ? "daily" : "trading", ts, us);
}

/**
 * Pure: the curve as one point per NYSE session at its close, for the daily
 * timeframes (1M and longer), so no intraday or after-hours point is drawn
 * and the portfolio and SPY read the same closes. Each session keeps the
 * last point before the next session's open (a snapshot after the bell
 * counts for that day), placed on the close. The curve's first point (its
 * start, the value the change counts from) keeps its own time, so the
 * tooltip never dates it before the account; on a night or a weekend that
 * is the same place on the axis as the close before it. The live total
 * keeps its time while its session is open, else sits on the close.
 * Unchanged when the curve is not priced by the exchange (crypto only,
 * 24/7) or spans a single session.
 */
export function dailyCloses(points: readonly EquityPoint[]): EquityPoint[] {
  const n = points.length;
  if (n < 2) return [...points];
  // A week back, so a start on a weekend or a holiday finds the session before it.
  const sessions = sessionsBetween(points[0]!.t - 7 * DAY_MS, points[n - 1]!.t);
  if (!sessionPriced(sessions, points.map((p) => p.t))) return [...points];
  const buckets: { k: number; from: number; to: number }[] = [];
  for (let i = 0; i < n; i++) {
    const k = sessionIndex(sessions, points[i]!.t);
    const b = buckets[buckets.length - 1];
    if (b && b.k === k) b.to = i;
    else buckets.push({ k, from: i, to: i });
  }
  if (buckets.length < 2) return [...points];
  const out: EquityPoint[] = [points[0]!];
  for (const b of buckets) {
    if (b.to === 0) continue;
    const p = points[b.to]!;
    const close = sessions[b.k]?.close ?? p.t;
    // On the close (the live total only once its session is over), never before the point already kept (a start after the bell).
    const t = b.to < n - 1 ? close : Math.min(p.t, close);
    out.push(t === p.t || t < out[out.length - 1]!.t ? p : { ...p, t });
  }
  return out;
}

/** Pure: the New York date ("2026-11-21") of the session that closes exactly at `t`; null when `t` is not a close. */
export function closeDay(t: number): string | null {
  return sessionsBetween(t, t).find((s) => s.close === t)?.day ?? null;
}

export type TimeTick = { t: number; label: string };

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (d: Date) => `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
const hourLabel = (d: Date) => `${d.getHours() % 12 || 12} ${d.getHours() < 12 ? "AM" : "PM"}`;

/** Every local midnight in [t0, t1]. */
function midnights(t0: number, t1: number): Date[] {
  const out: Date[] = [];
  const d = new Date(t0);
  d.setHours(0, 0, 0, 0);
  if (d.getTime() < t0) d.setDate(d.getDate() + 1);
  for (let n = 0; d.getTime() <= t1 && n < 4000; n++, d.setDate(d.getDate() + 1)) out.push(new Date(d));
  return out;
}

/** Every first of a month (local midnight) in [t0, t1]. */
function monthStarts(t0: number, t1: number): Date[] {
  const out: Date[] = [];
  const d = new Date(t0);
  d.setHours(0, 0, 0, 0);
  d.setDate(1);
  if (d.getTime() < t0) d.setMonth(d.getMonth() + 1);
  for (let n = 0; d.getTime() <= t1 && n < 1200; n++, d.setMonth(d.getMonth() + 1)) out.push(new Date(d));
  return out;
}

/** Whole local hours in [t0, t1] (spans up to 4 days) at every k hours, for k = 1, 2, 3, 6, 12. */
function hourTicks(t0: number, t1: number, keep: (t: number) => boolean): TimeTick[][] {
  return [1, 2, 3, 6, 12].map((k) => {
    const out: TimeTick[] = [];
    if (t1 - t0 > 4 * 86_400_000) return out;
    const d = new Date(t0);
    d.setMinutes(0, 0, 0);
    if (d.getTime() < t0) d.setTime(d.getTime() + HOUR_MS);
    for (; d.getTime() <= t1; d.setTime(d.getTime() + HOUR_MS)) {
      // Whole hours of local time (a half-hour zone's are not UTC's).
      if (d.getMinutes() !== 0 || d.getHours() % k !== 0 || !keep(d.getTime())) continue;
      out.push({ t: d.getTime(), label: d.getHours() === 0 ? dayLabel(d) : hourLabel(d) });
    }
    return out;
  });
}

/**
 * Pure: the date axis's ticks, placed by time: at most `target`, on round
 * moments (whole hours, midnights, Mondays, the 1st and 15th, month starts,
 * years), the finest step that fits. On the trading scale: one tick per
 * session open (labelled with its New York date) when the span holds two
 * sessions or more, else whole hours inside the session. On the daily scale:
 * on session closes (where the points are), every session, else the first
 * session of each week, half month, month, quarter or year, by New York
 * date. Elsewhere hours and calendar dates are local time. A span with no round moment in it (an account opened
 * minutes ago) gets one tick at its start, "10:32 AM".
 */
export function timeTicks(scale: TimeScale, target = 5): TimeTick[] {
  const { t0, t1 } = scale;
  if (!(t1 > t0)) return [];
  const start = new Date(t0);
  const first: TimeTick[] = [{ t: t0, label: `${start.getHours() % 12 || 12}:${String(start.getMinutes()).padStart(2, "0")} ${start.getHours() < 12 ? "AM" : "PM"}` }];
  const pick = (cands: TimeTick[][]) => cands.find((c) => c.length && c.length <= target) ?? cands.filter((c) => c.length).pop() ?? first;
  if (scale.kind === "trading") {
    const sessions = sessionsBetween(t0, t1);
    if (sessions.length >= 2) {
      const opens = sessions.filter((s) => s.open >= t0);
      const stride = Math.ceil(opens.length / target);
      return opens
        .filter((_, i) => (opens.length - 1 - i) % stride === 0)
        .map((s) => {
          const [, m, d] = s.day.split("-").map(Number) as [number, number, number];
          return { t: s.open, label: `${MONTH_NAMES[m - 1]} ${d}` };
        });
    }
    return pick(hourTicks(t0, t1, (t) => sessionOf(sessions, t) !== null));
  }
  if (scale.kind === "daily") {
    // Each session's tick sits on its close, where its point is (the live one's, at the end).
    const sessions = sessionsBetween(t0, t1);
    if (sessions.length < 2) return pick(hourTicks(t0, t1, (t) => sessionOf(sessions, t) !== null));
    const ymd = (day: string) => day.split("-").map(Number) as [number, number, number];
    const monday = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
    const before = (day: string) => {
      let d = addDays(day, -1);
      for (let n = 0; n < 10 && !isNyseSession(d); n++) d = addDays(d, -1);
      return d;
    };
    const rows = sessions.map((s, i) => ({ s, prev: i ? sessions[i - 1]!.day : before(s.day) }));
    // The sessions that open a new period (week, half month, k months, k years), against the session before.
    const firsts = (key: (day: string) => string, label: (day: string) => string) =>
      rows.filter((r) => key(r.s.day) !== key(r.prev)).map((r) => ({ t: Math.min(r.s.close, t1), label: label(r.s.day) }));
    const dayText = (day: string) => `${MONTH_NAMES[ymd(day)[1] - 1]} ${ymd(day)[2]}`;
    const monthText = (day: string) => (ymd(day)[1] === 1 ? String(ymd(day)[0]) : MONTH_NAMES[ymd(day)[1] - 1]!);
    const months = (k: number) => firsts((d) => `${ymd(d)[0]}-${Math.floor((ymd(d)[1] - 1) / k)}`, monthText);
    const years = (k: number) => firsts((d) => String(Math.floor(ymd(d)[0] / k)), (d) => String(ymd(d)[0]));
    return pick([
      rows.map((r) => ({ t: Math.min(r.s.close, t1), label: dayText(r.s.day) })),
      firsts(monday, dayText),
      firsts((d) => `${d.slice(0, 7)}-${ymd(d)[2] < 15 ? 0 : 1}`, dayText),
      months(1),
      months(2),
      months(3),
      months(6),
      years(1),
      years(2),
      years(5),
      years(10),
    ]);
  }
  const days = t1 - t0 <= 120 * 86_400_000 ? midnights(t0, t1) : [];
  const months = monthStarts(t0, t1);
  const dayTicks = (keep: (d: Date) => boolean) => days.filter(keep).map((d) => ({ t: d.getTime(), label: dayLabel(d) }));
  const monthTicks = (k: number) => months.filter((d) => d.getMonth() % k === 0).map((d) => ({ t: d.getTime(), label: d.getMonth() === 0 ? String(d.getFullYear()) : MONTH_NAMES[d.getMonth()]! }));
  const yearTicks = (k: number) => months.filter((d) => d.getMonth() === 0 && d.getFullYear() % k === 0).map((d) => ({ t: d.getTime(), label: String(d.getFullYear()) }));
  return pick([
    ...hourTicks(t0, t1, () => true),
    dayTicks(() => true),
    dayTicks((d) => d.getDate() % 2 === 1 && d.getDate() < 31),
    dayTicks((d) => d.getDay() === 1),
    dayTicks((d) => d.getDate() === 1 || d.getDate() === 15),
    monthTicks(1),
    monthTicks(2),
    monthTicks(3),
    monthTicks(6),
    yearTicks(1),
    yearTicks(2),
    yearTicks(5),
    yearTicks(10),
  ]);
}

/** Pure: the index of the point nearest in time to `t` (times ascending); -1 when there are none. */
export function nearestIndex(times: readonly number[], t: number): number {
  if (!times.length) return -1;
  let lo = 0;
  let hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid;
  }
  return Math.abs(times[hi]! - t) < Math.abs(times[lo]! - t) ? hi : lo;
}

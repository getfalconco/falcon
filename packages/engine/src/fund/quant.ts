/**
 * The Quant desk's tests, run by code on stored data. For an idea (ticker,
 * direction, horizon, the catalyst's event type) each test collects similar
 * past situations whose outcome was known before the run (no look-ahead),
 * then counts how often the stock moved the idea's way against its sector
 * ETF. The Quant agent reads the result; it never computes a figure.
 *
 *   earnings_gap  Past earnings reactions in the same sector (historical_events,
 *                 2024-07 on): the stock gapped at least GAP_MIN against its
 *                 sector ETF at the open in the idea's direction; outcome is
 *                 the abnormal return from that open to the close `horizon`
 *                 sessions later (entering at the open, as the fund would).
 *   news_event    Past classified stories of the same event type and impact
 *                 whose primary company carried the same label direction
 *                 (news_outcomes, measured from the first open after
 *                 publication over 1 or 5 sessions).
 *   own_moves     The ticker's own history: sessions where it moved at least
 *                 OWN_MIN against its sector ETF in the same direction as its
 *                 latest session; outcome from the next open over `horizon`.
 *
 * Statistics: hit rate with a Wilson 95% interval, exact binomial p against
 * 50%, the mean abnormal return in the idea's direction with a seeded
 * bootstrap 95% interval, and the base rate (the same pool without the
 * condition). Fewer than MIN_N observations is reported as insufficient.
 */

import { addDays } from "../study/abnormal.ts";
import { binom2, bootstrapMean, mean, wilson } from "./stats.ts";
import type { Bar, FundData, Impact } from "./data.ts";
import type { InputRef } from "./types.ts";

export const GAP_MIN = 0.01;
export const OWN_MIN = 0.03;
export const MIN_N = 20;
/** Earnings analogs read per test (newest first). */
export const MAX_EARNINGS_EVENTS = 400;
/** Outcomes above this (absolute) are treated as data errors. */
export const OUTLIER = 0.6;

export type Direction = "long" | "short";
export type Horizon = 1 | 5 | 10 | 20;

export type IdeaForTest = {
  ideaId: string;
  ticker: string;
  direction: Direction;
  horizon: Horizon;
  eventType: string;
  impact: Impact;
  /** The trigger story's label direction for its primary company (positive, negative, mixed, unclear), when known. */
  labelDirection: string | null;
  sectorEtf: string;
};

export type Observation = { ticker: string; date: string; abnormal: number };

export type TestResult = {
  test: "earnings_gap" | "news_event" | "own_moves";
  label: string;
  condition: string;
  status: "ok" | "insufficient" | "not_applicable";
  reason: string | null;
  horizonSessions: number;
  n: number;
  hits: number;
  hitRate: number | null;
  wilsonLo: number | null;
  wilsonHi: number | null;
  pValue: number | null;
  /** Mean abnormal return signed in the idea's direction. */
  meanSigned: number | null;
  meanLo: number | null;
  meanHi: number | null;
  baseRate: number | null;
  baseN: number;
  firstDate: string | null;
  lastDate: string | null;
  recent: Observation[];
};

const sign = (d: Direction) => (d === "long" ? 1 : -1);

/** Scores observations for a direction. Pure. */
export function score(obs: readonly Observation[], dir: Direction, base: readonly Observation[]): Pick<TestResult, "n" | "hits" | "hitRate" | "wilsonLo" | "wilsonHi" | "pValue" | "meanSigned" | "meanLo" | "meanHi" | "baseRate" | "baseN" | "firstDate" | "lastDate" | "recent"> {
  const s = sign(dir);
  const signed = obs.map((o) => s * o.abnormal);
  const hits = signed.filter((x) => x > 0).length;
  const n = obs.length;
  const w = wilson(hits, n);
  const b = bootstrapMean(signed);
  const baseHits = base.filter((o) => s * o.abnormal > 0).length;
  const dates = obs.map((o) => o.date).sort();
  return {
    n,
    hits,
    hitRate: n ? hits / n : null,
    wilsonLo: n ? w.lo : null,
    wilsonHi: n ? w.hi : null,
    pValue: n ? binom2(hits, n) : null,
    meanSigned: n ? mean(signed) : null,
    meanLo: Number.isFinite(b.lo) ? b.lo : null,
    meanHi: Number.isFinite(b.hi) ? b.hi : null,
    baseRate: base.length ? baseHits / base.length : null,
    baseN: base.length,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    recent: [...obs].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5),
  };
}

function emptyResult(test: TestResult["test"], label: string, condition: string, horizon: number, status: TestResult["status"], reason: string): TestResult {
  return { test, label, condition, status, reason, horizonSessions: horizon, n: 0, hits: 0, hitRate: null, wilsonLo: null, wilsonHi: null, pValue: null, meanSigned: null, meanLo: null, meanHi: null, baseRate: null, baseN: 0, firstDate: null, lastDate: null, recent: [] };
}

function finish(test: TestResult["test"], label: string, condition: string, horizon: number, obs: Observation[], base: Observation[], dir: Direction): TestResult {
  const s = score(obs, dir, base);
  const status = s.n >= MIN_N ? "ok" : "insufficient";
  return { test, label, condition, status, reason: status === "insufficient" ? `${s.n} similar past events, fewer than ${MIN_N}` : null, horizonSessions: horizon, ...s };
}

function byDate(bars: readonly Bar[]): Map<string, number> {
  return new Map(bars.map((b, i) => [b.date, i]));
}

/**
 * Open-to-close abnormal return from session `i` open over `h` sessions:
 * stock (close[i+h-1] / open[i]) minus ETF the same, aligned by date. Null
 * when a bar is missing or the move is an outlier. Pure.
 */
export function openToCloseAbnormal(stock: readonly Bar[], i: number, h: number, etf: readonly Bar[], etfIndex: Map<string, number>): number | null {
  const entry = stock[i];
  const exit = stock[i + h - 1];
  if (!entry || !exit || !(entry.open > 0)) return null;
  const ei = etfIndex.get(entry.date);
  const ex = etfIndex.get(exit.date);
  if (ei === undefined || ex === undefined) return null;
  const e0 = etf[ei]!;
  const e1 = etf[ex]!;
  if (!(e0.open > 0)) return null;
  const r = exit.close / entry.open - 1 - (e1.close / e0.open - 1);
  return Math.abs(r) > OUTLIER ? null : r;
}

/** Earnings-gap observations from event windows. `cond` true keeps events gapping in the idea's direction; false keeps all (the base). Pure. */
export function earningsGapObservations(
  events: readonly { ticker: string; eventDate: string }[],
  windows: ReadonlyMap<string, readonly Bar[]>,
  etf: readonly Bar[],
  horizon: number,
  dir: Direction | null,
  lastExitDate: string,
): Observation[] {
  const etfIndex = byDate(etf);
  const out: Observation[] = [];
  for (const ev of events) {
    const bars = windows.get(ev.ticker);
    if (!bars) continue;
    const i = bars.findIndex((b) => b.date >= ev.eventDate);
    if (i <= 0 || bars[i]!.date !== ev.eventDate) continue;
    const prev = bars[i - 1]!;
    const cur = bars[i]!;
    const ei = etfIndex.get(cur.date);
    const ep = etfIndex.get(prev.date);
    if (ei === undefined || ep === undefined || !(prev.close > 0) || !(etf[ep]!.close > 0)) continue;
    const gap = cur.open / prev.close - 1 - (etf[ei]!.open / etf[ep]!.close - 1);
    if (dir !== null && !(sign(dir) * gap >= GAP_MIN)) continue;
    const exit = bars[i + horizon - 1];
    if (!exit || exit.date > lastExitDate) continue;
    // Windows of one ticker are merged: the prior bar and the exit must belong to this event's window.
    if (prev.date < addDays(ev.eventDate, -7) || exit.date > addDays(ev.eventDate, Math.ceil(horizon * 1.6) + 6)) continue;
    const r = openToCloseAbnormal(bars, i, horizon, etf, etfIndex);
    if (r !== null) out.push({ ticker: ev.ticker, date: ev.eventDate, abnormal: r });
  }
  return out;
}

/** Own-move observations: sessions with an abnormal close-to-close move of at least `min` in direction `moveSign` (any when null). Pure. */
export function ownMoveObservations(ticker: string, bars: readonly Bar[], etf: readonly Bar[], horizon: number, moveSign: number | null, min: number, lastExitDate: string): Observation[] {
  const etfIndex = byDate(etf);
  const out: Observation[] = [];
  for (let i = 1; i + horizon < bars.length; i++) {
    const a = bars[i - 1]!;
    const b = bars[i]!;
    const ea = etfIndex.get(a.date);
    const eb = etfIndex.get(b.date);
    if (ea === undefined || eb === undefined || !(a.close > 0)) continue;
    const move = b.close / a.close - 1 - (etf[eb]!.close / etf[ea]!.close - 1);
    if (Math.abs(move) > OUTLIER) continue;
    if (moveSign !== null && !(Math.sign(move) === moveSign && Math.abs(move) >= min)) continue;
    const exit = bars[i + horizon];
    if (!exit || exit.date > lastExitDate) continue;
    const r = openToCloseAbnormal(bars, i + 1, horizon, etf, etfIndex);
    if (r !== null) out.push({ ticker, date: b.date, abnormal: r });
  }
  return out;
}

/** The last session's abnormal move of a ticker against its ETF (null when unknown). Pure. */
export function lastAbnormalMove(bars: readonly Bar[], etf: readonly Bar[]): { date: string; move: number } | null {
  if (bars.length < 2) return null;
  const etfIndex = byDate(etf);
  const a = bars[bars.length - 2]!;
  const b = bars[bars.length - 1]!;
  const ea = etfIndex.get(a.date);
  const eb = etfIndex.get(b.date);
  if (ea === undefined || eb === undefined || !(a.close > 0)) return null;
  return { date: b.date, move: b.close / a.close - 1 - (etf[eb]!.close / etf[ea]!.close - 1) };
}

const EARNINGS_TYPES = new Set(["earnings_result", "guidance_change", "preannouncement"]);

/** Runs the tests that apply to an idea. Reads stored data only, every read bounded by asOf. */
export async function testIdea(idea: IdeaForTest, data: FundData, asOf: string, lastBarDate: string): Promise<{ tests: TestResult[]; inputs: InputRef[] }> {
  const tests: TestResult[] = [];
  const inputs: InputRef[] = [];
  const h = idea.horizon;
  const fromHistory = "2024-07-01";
  const etfBars = (await data.bars([idea.sectorEtf], fromHistory, lastBarDate, asOf)).get(idea.sectorEtf) ?? [];
  inputs.push({ kind: "prices", id: `bars:${idea.sectorEtf}`, label: `${idea.sectorEtf} daily bars to ${lastBarDate}`, asOf: `${lastBarDate}T23:00:00.000Z` });

  // earnings_gap
  const gapLabel = `Earnings reactions in ${idea.sectorEtf} names`;
  const gapCond = `the stock opened at least ${(GAP_MIN * 100).toFixed(0)}% ${idea.direction === "long" ? "above" : "below"} its prior close against ${idea.sectorEtf} on its earnings reaction day; outcome from that open over ${h} sessions`;
  if (!EARNINGS_TYPES.has(idea.eventType)) {
    tests.push(emptyResult("earnings_gap", gapLabel, gapCond, h, "not_applicable", "the catalyst is not an earnings or guidance event"));
  } else {
    const events = await data.earningsEvents(idea.sectorEtf === "SPY" ? null : idea.sectorEtf, fromHistory, addDays(lastBarDate, -2 * h - 3), MAX_EARNINGS_EVENTS);
    const windows = await data.eventWindows(events.map((e) => ({ ticker: e.ticker, date: e.eventDate })), 7, Math.ceil(h * 1.6) + 6, asOf);
    inputs.push({ kind: "test", id: `historical_events:${idea.sectorEtf}`, label: `${events.length} earnings events (historical_events) with price windows`, asOf: `${lastBarDate}T23:00:00.000Z` });
    const obs = earningsGapObservations(events, windows, etfBars, h, idea.direction, lastBarDate);
    const base = earningsGapObservations(events, windows, etfBars, h, null, lastBarDate);
    tests.push(finish("earnings_gap", gapLabel, gapCond, h, obs, base, idea.direction));
  }

  // news_event
  const window: 1 | 5 = h === 1 ? 1 : 5;
  const newsLabel = `Past ${idea.impact} impact ${idea.eventType.replace(/_/g, " ").replace(/\bfda\b/, "FDA").replace(/\bm and a\b/, "M&A")} stories`;
  const labelDir = idea.labelDirection && ["positive", "negative"].includes(idea.labelDirection) ? idea.labelDirection : null;
  const newsCond = `${labelDir ? `labeled ${labelDir} for the primary company, ` : ""}abnormal return from the first open after publication over ${window} session${window === 1 ? "" : "s"}${window !== h ? ` (the closest measured window to ${h})` : ""}`;
  const outcomes = await data.newsOutcomes({ eventType: idea.eventType, impact: idea.impact, window, asOf });
  inputs.push({ kind: "test", id: `news_outcomes:${idea.eventType}:${idea.impact}:${window}`, label: `${outcomes.length} measured outcomes of past ${idea.eventType} stories`, asOf });
  const toObs = (o: (typeof outcomes)[number]): Observation => ({ ticker: o.ticker, date: o.publishedAt.slice(0, 10), abnormal: o.abnormal });
  const newsObs = outcomes.filter((o) => labelDir === null || o.labelDirection === labelDir).map(toObs);
  tests.push(finish("news_event", newsLabel, newsCond, window, newsObs, outcomes.map(toObs), idea.direction));

  // own_moves
  const ownLabel = `${idea.ticker}'s own large moves`;
  const own = (await data.bars([idea.ticker], fromHistory, lastBarDate, asOf)).get(idea.ticker) ?? [];
  inputs.push({ kind: "prices", id: `bars:${idea.ticker}`, label: `${idea.ticker} daily bars to ${lastBarDate}`, asOf: `${lastBarDate}T23:00:00.000Z` });
  const last = lastAbnormalMove(own, etfBars);
  if (!last || Math.abs(last.move) < OWN_MIN) {
    tests.push(emptyResult("own_moves", ownLabel, `sessions after a move of at least ${(OWN_MIN * 100).toFixed(0)}% against ${idea.sectorEtf}`, h, "not_applicable", `the latest session's move against ${idea.sectorEtf} was under ${(OWN_MIN * 100).toFixed(0)}%`));
  } else {
    const ms = Math.sign(last.move);
    const cond = `sessions where ${idea.ticker} moved at least ${(OWN_MIN * 100).toFixed(0)}% ${ms > 0 ? "up" : "down"} against ${idea.sectorEtf}, as it did on ${last.date}; outcome from the next open over ${h} sessions`;
    const obs = ownMoveObservations(idea.ticker, own, etfBars, h, ms, OWN_MIN, lastBarDate);
    const base = ownMoveObservations(idea.ticker, own, etfBars, h, null, 0, lastBarDate);
    tests.push(finish("own_moves", ownLabel, cond, h, obs, base, idea.direction));
  }
  return { tests, inputs };
}

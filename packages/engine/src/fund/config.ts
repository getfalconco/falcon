/**
 * Falcon Fund settings. Pure, shared with the website (the methodology
 * section shows these values).
 */

import type { Limits } from "./types.ts";

export const FUND_NAME = "Falcon Fund";

/** Paper capital at inception, US dollars (FALCON_FUND_CAPITAL overrides it before inception only). */
export const DEFAULT_CAPITAL = 1_000_000;

export const BENCHMARK = { symbol: "SPY", name: "S&P 500 (SPDR S&P 500 ETF, SPY)" } as const;

/** Dollars of model calls allowed per New York day (FALCON_FUND_DAILY_CAP_USD overrides it). */
export const DEFAULT_DAILY_CAP_USD = 15;

/** The cap as the page and the records write it: "$15", or "$12.50". Pure. */
export function capLabel(capUsd: number): string {
  return Number.isInteger(capUsd) ? `$${capUsd}` : `$${capUsd.toFixed(2)}`;
}

/**
 * The sectors whose analysts work. The one list: the analysts of the other
 * sectors stay on the roster, marked "starts later"; they never run and get
 * no wake-ups, and stories in their sectors are recorded as not covered.
 * Four sectors first (2026-12-17), to keep the daily spend well under the cap
 * while every analyst runs on Opus; see `falcon-fund -- estimate`.
 */
export const ACTIVE_SECTORS: readonly string[] = ["Information Technology", "Health Care", "Industrials", "Financials"];

/** Whether a sector's analyst works (a sector-less name has no analyst). Pure. */
export function sectorActive(sector: string | null | undefined, active: readonly string[] = ACTIVE_SECTORS): boolean {
  return Boolean(sector) && active.includes(sector!);
}

/**
 * The fill model (paper.ts fillFor). A market order fills at the live quote's
 * ask (buy, cover) or bid (sell, short) when the quote has a two-sided market
 * no wider than MAX_SPREAD_BPS that brackets the last price; otherwise at the
 * last price moved against the fund by FALLBACK_SLIPPAGE_BPS. IMPACT_BPS more
 * is added either way for market impact. Commission: COMMISSION_PER_SHARE, at least COMMISSION_MIN,
 * at most COMMISSION_MAX_PCT of the trade.
 */
export const FILL_MODEL = {
  maxSpreadBps: 100,
  fallbackSlippageBps: 5,
  impactBps: 2,
  commissionPerShare: 0.005,
  commissionMin: 1,
  commissionMaxPct: 0.01,
} as const;

/**
 * Quote sanity check, run by code before Trading sees an order (agents cannot
 * override it). A quote is rejected when its bid and ask do not bracket the
 * last trade within BRACKET_PCT (bid at most 2% above it, ask at most 2% below
 * it), when the bid is above the ask, or when the spread is wider than
 * MAX_SPREAD_BPS for a stock that trades more than LIQUID_ADV_USD a day (20-day
 * average dollar volume). A rejected quote is fetched again once; if the new
 * one fails too the order is deferred and logged as "bad quote". Example: ESLT
 * on 2026-12-17 quoted bid 729.80 and ask 737.98 against a last trade of 834.81.
 */
export const QUOTE_CHECK = {
  bracketPct: 0.02,
  maxSpreadBps: 100,
  liquidAdvUsd: 50_000_000,
} as const;

/**
 * The experiment's own rules (the experiment doc). The one place they live:
 * the Investment Committee's prompt, the Risk checks, the PM's caps and the
 * page's Rules section all read them from here. Only the owner changes them;
 * the Committee cannot move them, and code holds every stored or proposed
 * limit to them (rulesApplied).
 */
export const EXPERIMENT_RULES = {
  shortSelling: false,
  maxPositionPct: 0.1,
  maxSectorPct: 0.3,
  dailyLossLimitPct: 0.03,
} as const;

/** The limits the experiment rules fix, as limit values (no short selling is a short limit of zero). */
export const FIXED_LIMITS = {
  maxPositionPct: EXPERIMENT_RULES.maxPositionPct,
  maxShortPct: EXPERIMENT_RULES.shortSelling ? 0.25 : 0,
  maxSectorPct: EXPERIMENT_RULES.maxSectorPct,
  dailyLossLimitPct: EXPERIMENT_RULES.dailyLossLimitPct,
} as const;

/** Limits used until the Investment Committee sets its own (the fixed ones never change). */
export const DEFAULT_LIMITS: Omit<Limits, "setAt" | "setBy"> = {
  maxGrossPct: 1.0,
  maxNames: 25,
  minCashPct: 0.02,
  minPrice: 5,
  maxAdvPct: 0.01,
  maxStressLossPct: 0.015,
  ...FIXED_LIMITS,
};

/** The range the Committee may set each limit in (code clamps anything outside); a fixed limit's range is its one value. */
export const LIMIT_BOUNDS: Record<keyof typeof DEFAULT_LIMITS, [number, number]> = {
  maxPositionPct: [FIXED_LIMITS.maxPositionPct, FIXED_LIMITS.maxPositionPct],
  maxGrossPct: [0.2, 1.0],
  maxShortPct: [FIXED_LIMITS.maxShortPct, FIXED_LIMITS.maxShortPct],
  maxSectorPct: [FIXED_LIMITS.maxSectorPct, FIXED_LIMITS.maxSectorPct],
  maxNames: [5, 40],
  minCashPct: [0, 0.5],
  dailyLossLimitPct: [FIXED_LIMITS.dailyLossLimitPct, FIXED_LIMITS.dailyLossLimitPct],
  minPrice: [1, 20],
  maxAdvPct: [0.001, 0.05],
  maxStressLossPct: [0.005, 0.03],
};

/** True for the limits the experiment rules fix. */
export function isFixedLimit(k: string): k is keyof typeof FIXED_LIMITS {
  return k in FIXED_LIMITS;
}

/** Any limits with the experiment rules applied over them (limits stored before the rules were wired in included). Pure. */
export function rulesApplied<T extends Omit<Limits, "setAt" | "setBy">>(limits: T): T {
  return { ...limits, ...FIXED_LIMITS };
}

/**
 * Stress test (risk.ts): a position's worst case is the larger of a gap of
 * STRESS_GAP against it and STRESS_SIGMAS of its own daily moves (60-session
 * standard deviation of close-to-close returns).
 */
export const STRESS = { gap: 0.2, sigmas: 4, volSessions: 60 } as const;

/** Most ideas one analyst run may write, and most proposals one PM run may make. */
export const MAX_IDEAS_PER_RUN = 4;
export const MAX_WAKE_IDEAS = 2;
export const MAX_PROPOSALS_PER_RUN = 6;

/** Wake-ups: hours in New York (trading days) when a High story wakes the desk; outside them it waits for the morning pack. */
export const WAKE_HOURS = { from: 7 * 60, to: 16 * 60 } as const;
/** Most new High stories one wake reads (newest first; the rest are counted). */
export const MAX_WAKE_STORIES = 25;

/** Price source shown on the page. */
export const PRICE_SOURCE = {
  live: "Yahoo Finance quote (v7), one batched request per trading step for the tickers held or traded plus SPY",
  delay: "Real time for most Nasdaq and NYSE listings on Yahoo, up to 15 minutes delayed for some venues; every fill stores the quote's own timestamp",
  close: "Falcon's stored daily bars (public.prices_daily, Databento consolidated official close) for history, returns and volatility",
  limits: "No Finnhub calls: the news sweep uses Finnhub's shared 60 calls a minute",
} as const;

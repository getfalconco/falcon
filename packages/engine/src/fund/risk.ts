/**
 * Risk checks, run by code on every proposal before the Risk agent reads
 * them. The agent can reject a proposal that passes; it cannot approve one
 * that fails. Pure, shared with the website (the methodology lists the rules).
 */

import { STRESS } from "./config.ts";
import type { Limits } from "./types.ts";

export type Holding = { ticker: string; shares: number; price: number; sector: string | null };

export type TickerRisk = {
  ticker: string;
  price: number;
  sector: string | null;
  /** 20-session average dollar volume, null when unknown. */
  adv20: number | null;
  /** Standard deviation of daily close-to-close returns over STRESS.volSessions, null when unknown. */
  vol: number | null;
};

export type RiskCheck = { rule: string; pass: boolean; detail: string; value: number | null; limit: number | null };

export type RiskInput = {
  ticker: string;
  /** Signed target weight (negative is short). */
  targetWeight: number;
  currentShares: number;
  targetShares: number;
  nav: number;
  cash: number;
  holdings: readonly Holding[];
  limits: Limits;
  info: TickerRisk;
  /** The fund's return since the prior close (null before the first close). */
  dayReturn: number | null;
  /** Other proposals already approved in this run, applied before this one. */
  pending?: readonly { ticker: string; targetShares: number; price: number; sector: string | null }[];
};

const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

/** A position's worst-case loss as a share of its value: the larger of the gap and STRESS.sigmas daily moves. Pure. */
export function stressShare(vol: number | null): number {
  return Math.max(STRESS.gap, vol === null ? 0 : STRESS.sigmas * vol);
}

/**
 * The largest absolute weight a position may take: the position limit, the
 * liquidity cap (maxAdvPct of 20-day dollar volume) and the stress cap
 * (maxStressLossPct of NAV lost in the stress case). Pure.
 */
export function maxWeightFor(info: TickerRisk, nav: number, limits: Limits): { weight: number; binding: "position" | "liquidity" | "stress" } {
  let weight = limits.maxPositionPct;
  let binding: "position" | "liquidity" | "stress" = "position";
  if (info.adv20 !== null && nav > 0) {
    const liq = (limits.maxAdvPct * info.adv20) / nav;
    if (liq < weight) {
      weight = liq;
      binding = "liquidity";
    }
  }
  const stress = limits.maxStressLossPct / stressShare(info.vol);
  if (stress < weight) {
    weight = stress;
    binding = "stress";
  }
  return { weight, binding };
}

/** Whether an order only moves a position toward flat. Pure. */
export function reducesRisk(currentShares: number, targetShares: number): boolean {
  return Math.abs(targetShares) < Math.abs(currentShares) && Math.sign(targetShares) * Math.sign(currentShares) >= 0;
}

/** Every rule for one proposal. Pure. */
export function riskChecks(x: RiskInput): RiskCheck[] {
  const L = x.limits;
  const reduce = reducesRisk(x.currentShares, x.targetShares);
  const out: RiskCheck[] = [];
  const book = new Map<string, { shares: number; price: number; sector: string | null }>();
  for (const h of x.holdings) book.set(h.ticker, { shares: h.shares, price: h.price, sector: h.sector });
  for (const p of x.pending ?? []) book.set(p.ticker, { shares: p.targetShares, price: p.price, sector: p.sector });
  book.set(x.ticker, { shares: x.targetShares, price: x.info.price, sector: x.info.sector });

  let gross = 0;
  let short = 0;
  let names = 0;
  let longValue = 0;
  const bySector = new Map<string, number>();
  for (const [, h] of book) {
    const v = h.shares * h.price;
    if (h.shares !== 0) names++;
    gross += Math.abs(v);
    if (v < 0) short += -v;
    else longValue += v;
    const key = h.sector ?? "Unknown";
    bySector.set(key, (bySector.get(key) ?? 0) + Math.abs(v));
  }
  const nav = x.nav;
  const posValue = Math.abs(x.targetShares * x.info.price);
  const posWeight = nav > 0 ? posValue / nav : Infinity;

  out.push({ rule: "price", pass: reduce || x.info.price >= L.minPrice, detail: `price $${x.info.price.toFixed(2)} against a $${L.minPrice.toFixed(2)} minimum`, value: x.info.price, limit: L.minPrice });
  out.push({ rule: "position size", pass: reduce || posWeight <= L.maxPositionPct + 1e-6, detail: `position ${pct(posWeight)} of NAV against ${pct(L.maxPositionPct)}`, value: posWeight, limit: L.maxPositionPct });
  out.push({ rule: "names", pass: reduce || names <= L.maxNames, detail: `${names} names against ${L.maxNames}`, value: names, limit: L.maxNames });
  out.push({ rule: "gross exposure", pass: reduce || gross / nav <= L.maxGrossPct + 1e-6, detail: `gross ${pct(gross / nav)} of NAV against ${pct(L.maxGrossPct)}`, value: gross / nav, limit: L.maxGrossPct });
  out.push({ rule: "short exposure", pass: reduce || short / nav <= L.maxShortPct + 1e-6, detail: `short ${pct(short / nav)} of NAV against ${pct(L.maxShortPct)}`, value: short / nav, limit: L.maxShortPct });
  const sectorKey = x.info.sector ?? "Unknown";
  const sectorShare = (bySector.get(sectorKey) ?? 0) / nav;
  out.push({ rule: "sector concentration", pass: reduce || sectorShare <= L.maxSectorPct + 1e-6, detail: `${sectorKey} ${pct(sectorShare)} of NAV against ${pct(L.maxSectorPct)}`, value: sectorShare, limit: L.maxSectorPct });
  // Cash after this order and the pending ones: NAV minus long value plus short proceeds kept as cash.
  const cashAfter = nav - longValue + short;
  out.push({ rule: "cash", pass: reduce || cashAfter / nav >= L.minCashPct - 1e-6, detail: `cash after ${pct(cashAfter / nav)} of NAV against a ${pct(L.minCashPct)} minimum`, value: cashAfter / nav, limit: L.minCashPct });
  if (x.info.adv20 !== null) {
    const advShare = posValue / x.info.adv20;
    out.push({ rule: "liquidity", pass: reduce || advShare <= L.maxAdvPct + 1e-6, detail: `position ${pct(advShare)} of 20-day dollar volume against ${pct(L.maxAdvPct)}`, value: advShare, limit: L.maxAdvPct });
  } else {
    out.push({ rule: "liquidity", pass: reduce, detail: "no 20-day volume on record", value: null, limit: L.maxAdvPct });
  }
  const stressLoss = (posValue * stressShare(x.info.vol)) / nav;
  out.push({ rule: "worst case", pass: reduce || stressLoss <= L.maxStressLossPct + 1e-6, detail: `stress loss ${pct(stressLoss)} of NAV against ${pct(L.maxStressLossPct)}`, value: stressLoss, limit: L.maxStressLossPct });
  const lossHit = x.dayReturn !== null && x.dayReturn <= -L.dailyLossLimitPct;
  out.push({ rule: "daily loss limit", pass: reduce || !lossHit, detail: x.dayReturn === null ? "no prior close yet" : `fund ${pct(x.dayReturn)} since the prior close against a ${pct(-L.dailyLossLimitPct)} stop`, value: x.dayReturn, limit: -L.dailyLossLimitPct });
  return out;
}

export function passesAll(checks: readonly RiskCheck[]): boolean {
  return checks.every((c) => c.pass);
}

/** Daily return standard deviation from closes (oldest first), last `n` returns. Pure. */
export function dailyVol(closes: readonly number[], n: number = STRESS.volSessions): number | null {
  const r: number[] = [];
  for (let i = Math.max(1, closes.length - n); i < closes.length; i++) {
    const a = closes[i - 1]!;
    const b = closes[i]!;
    if (a > 0 && b > 0) r.push(b / a - 1);
  }
  if (r.length < 20) return null;
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
}

/** Average dollar volume over the last `n` bars. Pure. */
export function averageDollarVolume(bars: readonly { close: number; volume: number }[], n = 20): number | null {
  const last = bars.slice(-n).filter((b) => b.close > 0 && b.volume > 0);
  if (last.length < Math.min(10, n)) return null;
  return last.reduce((s, b) => s + b.close * b.volume, 0) / last.length;
}

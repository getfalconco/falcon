/**
 * The Twin's decision rules in code (spec section 7F, step 2): what the
 * model proposes is clipped here to the fixed limits (TWIN_LIMITS: one
 * position at most 25% and one sector at most 40% of the copy after a buy,
 * at most 3 trades a day and 10 a week, no shorts, no leverage), sized by
 * code (the model picks a size word, never a figure), and filled only at a
 * quote that passes the quote check. The book trades the names it holds and
 * the round's candidates (code's list of US stocks and funds with data, in
 * the member's kinds of assets); the member's real holdings enter it only as
 * the copy it started from (book lifecycle: twin-book.ts), and the style's
 * risk band and the names they gave a reason for hold in every round.
 * Reasons carry no digits of their own: a figure is a fact token ({F3}) from
 * the round's facts, which code computed. Pure.
 */

import { cleanCopy } from "../fund/copy.ts";
import { fillFor, quoteProblem, type Quote } from "../fund/paper.ts";
import { TWIN_LIMITS } from "./twin.ts";
import type { TwinPosition } from "./types.ts";

/* ------------------------------------------------------------------ the model's proposal */

export const TWIN_ACTIONS = ["trim", "exit", "add", "hold"] as const;
export type TwinAction = (typeof TWIN_ACTIONS)[number];
export const TWIN_SIZES = ["small", "medium", "large"] as const;
export type TwinSize = (typeof TWIN_SIZES)[number];

/** One change the model proposes for the book: a ticker, an action, a size word and a plain reason (figures only as fact tokens). */
export type TwinDecision = { ticker: string; action: TwinAction; size: TwinSize; reason: string };

/** Share of the copy's value each size word moves (code's sizing; the model never writes a figure). The default; the settings' sizing.decision may change it. */
export const TWIN_SIZE_PCT: Record<TwinSize, number> = { small: 0.02, medium: 0.05, large: 0.1 };

/** The smallest trade's rule: a share of the copy, at least an amount (the settings' limits.minTradePct and minTradeUsd). */
export type MinTrade = { minTradePct: number; minTradeUsd: number };
export const DEFAULT_MIN_TRADE: MinTrade = { minTradePct: 0.005, minTradeUsd: 10 };

/** Smallest trade worth making: 0.5% of the copy, at least $10 by default (an exit sells whatever is left). */
export function minTradeNotional(bookValue: number, m: MinTrade = DEFAULT_MIN_TRADE): number {
  return Math.max(m.minTradeUsd, bookValue * m.minTradePct);
}

/** The model's answer as decisions: unknown actions and sizes dropped, tickers upper case. Pure. */
export function parseDecisions(json: unknown): TwinDecision[] {
  const list = (json as { decisions?: unknown } | null)?.decisions;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x): TwinDecision[] => {
    const o = x as Record<string, unknown>;
    const ticker = typeof o.ticker === "string" ? o.ticker.trim().toUpperCase() : "";
    const action = TWIN_ACTIONS.find((a) => a === o.action);
    const size = TWIN_SIZES.find((s) => s === o.size) ?? "small";
    const reason = typeof o.reason === "string" ? o.reason : "";
    return ticker && action ? [{ ticker, action, size, reason }] : [];
  });
}

/** Longest reason kept: two or three plain sentences. */
export const REASON_MAX_CHARS = 420;

/**
 * A reason as the post shows it: one to three plain sentences in the first
 * person, copy rules fixed (dashes, dots, emojis), a leading "because"
 * dropped, the first letter upper case, a closing stop. Figures only as fact
 * tokens ({F3}) that are in `facts` (the round's facts); any other digit, an
 * unknown token or a brace, or over REASON_MAX_CHARS: null. Without `facts`
 * no token is allowed. Pure.
 */
export function cleanReason(text: string, facts: ReadonlySet<string> = new Set()): string | null {
  let s = cleanCopy(text ?? "").replace(/\s+/g, " ").trim();
  s = s.replace(/^because\s+/i, "").replace(/[,;:\s]+$/, "");
  if (!s || s.length > REASON_MAX_CHARS) return null;
  const tokens = [...s.matchAll(/\{(F\d+)\}/g)].map((m) => m[1]!);
  if (tokens.some((t) => !facts.has(t))) return null;
  const bare = s.replace(/\{F\d+\}/g, "");
  if (/\d/.test(bare) || /[{}]/.test(bare)) return null;
  if (/^[a-z]/.test(s)) s = s[0]!.toUpperCase() + s.slice(1);
  if (!/[.!?]$/.test(s)) s += ".";
  return s;
}

/** The fact tokens a reason cites, in order, once each. Pure. */
export function reasonFacts(reason: string): string[] {
  return [...new Set([...reason.matchAll(/\{(F\d+)\}/g)].map((m) => m[1]!))];
}

/* ------------------------------------------------------------------ sectors */

/** Broad funds: no one sector, so the sector cap does not count them (the position cap still does). */
export const BROAD_FUNDS: ReadonlySet<string> = new Set([
  "SPY", "VOO", "IVV", "VTI", "ITOT", "SCHB", "VOOG", "VOOV", "IVW", "IVE", "SPYG", "SPYV", "VUG", "VTV", "QQQ", "QQQM", "ONEQ", "DIA",
  "RSP", "IWM", "IWB", "IWF", "IWD", "IJH", "IJR", "MDY", "VO", "VB", "VXUS", "VEA", "VWO", "IEFA", "IEMG", "EFA", "EEM", "ACWI", "VT",
  "SCHD", "VIG", "VYM", "DGRO", "BND", "AGG", "TLT", "IEF", "SHY", "BIL", "SGOV", "GLD", "IAU", "SLV",
]);

/** Sector funds and themes, by the sector their holdings sit in. */
export const FUND_SECTORS: Readonly<Record<string, string>> = {
  XLK: "Information Technology", VGT: "Information Technology", SMH: "Information Technology", SOXX: "Information Technology", IGV: "Information Technology",
  XLF: "Financials", VFH: "Financials", KBE: "Financials", KRE: "Financials",
  XLV: "Health Care", VHT: "Health Care", IBB: "Health Care", XBI: "Health Care",
  XLY: "Consumer Discretionary", VCR: "Consumer Discretionary",
  XLP: "Consumer Staples", VDC: "Consumer Staples",
  XLE: "Energy", VDE: "Energy", XOP: "Energy", OIH: "Energy",
  XLI: "Industrials", VIS: "Industrials", XAR: "Industrials", ITA: "Industrials", PPA: "Industrials", JETS: "Industrials",
  XLB: "Materials", VAW: "Materials", XME: "Materials", REMX: "Materials", LIT: "Materials", GDX: "Materials", COPX: "Materials",
  XLU: "Utilities", VPU: "Utilities",
  XLRE: "Real Estate", VNQ: "Real Estate",
  XLC: "Communication Services", VOX: "Communication Services",
};

/** A ticker's sector for the cap: broad funds none, sector funds theirs, else `lookup` (the SIC table). Pure given `lookup`. */
export function twinSectorOf(ticker: string, lookup: (t: string) => string | null): string | null {
  const t = ticker.toUpperCase();
  if (BROAD_FUNDS.has(t)) return null;
  return FUND_SECTORS[t] ?? lookup(t);
}

/* ------------------------------------------------------------------ valuation */

export type TwinValuation = {
  /** Cash plus every position at its price; null when a held position has no price. */
  value: number | null;
  cash: number;
  rows: { ticker: string; shares: number; price: number | null; value: number | null; weight: number | null }[];
  missing: string[];
};

/** The copy at prices: value, and each position's weight (0 to 1). Pure. */
export function valueTwin(positions: readonly TwinPosition[], cash: number, prices: ReadonlyMap<string, number>): TwinValuation {
  const missing: string[] = [];
  const rows = positions
    .filter((p) => p.shares > 0)
    .map((p) => {
      const price = prices.get(p.ticker) ?? null;
      if (price === null || !(price > 0)) missing.push(p.ticker);
      return { ticker: p.ticker, shares: p.shares, price: price && price > 0 ? price : null, value: price && price > 0 ? p.shares * price : null };
    });
  const value = missing.length ? null : cash + rows.reduce((s, r) => s + (r.value ?? 0), 0);
  return { value, cash, rows: rows.map((r) => ({ ...r, weight: value && value > 0 && r.value !== null ? r.value / value : null })), missing };
}

/* ------------------------------------------------------------------ clipping */

export type TwinOrder = {
  ticker: string;
  side: "buy" | "sell";
  action: Exclude<TwinAction, "hold">;
  size: TwinSize;
  shares: number;
  /** The price the order was sized at (the round's quote); the fill uses a fresh checked quote. */
  refPrice: number;
  /** Share of the copy before and after, at refPrice (0 to 1). */
  weightBefore: number;
  weightAfter: number;
  /** Whether the position was held before (a buy of a name not held reads "bought", else "added to"). */
  heldBefore: boolean;
  reason: string;
  /** The limits that cut this order down: position, sector, cash, held. */
  clippedBy: string[];
};

export type TwinDropped = { ticker: string; action: string; why: string };

export type ClipInput = {
  positions: readonly TwinPosition[];
  cash: number;
  prices: ReadonlyMap<string, number>;
  decisions: readonly TwinDecision[];
  /** Trades the copy may still make today (tradesLeft). */
  left: number;
  /** Names the book may trade: what it holds and the round's candidates. */
  universe: ReadonlySet<string>;
  sectorOf: (ticker: string) => string | null;
  /** Fact ids a reason may cite (the round's facts). */
  facts?: ReadonlySet<string>;
  /** Names the member gave a reason for whose sell rule has not fired: never sold in full. */
  keep?: ReadonlySet<string>;
  /** The style's risk band: an order that takes the portfolio's risk (weighted volatility) outside `anchor` +- `band` (a fraction of it), further than it was, is dropped. */
  risk?: { volOf: (ticker: string) => number; anchor: number; band: number };
  /** The caps and the smallest trade (the settings' limits; TWIN_LIMITS and DEFAULT_MIN_TRADE by default). */
  limits?: { maxPositionPct: number; maxSectorPct: number } & MinTrade;
  /** Share of the copy each size word moves (TWIN_SIZE_PCT by default). */
  sizePct?: Record<TwinSize, number>;
};

const floor4 = (x: number) => Math.floor(x * 1e4 + 1e-9) / 1e4;

/**
 * The model's decisions clipped to the Twin's limits, as orders. Sells go
 * first (they free cash and lower risk), then buys, each in the model's
 * order; one decision per ticker. A sell never exceeds what the copy holds
 * (no shorts); a buy never exceeds the cash left after this round's sells
 * (no leverage, a 0.5% margin for the fill), nor takes the position above
 * 25% or its sector above 40% of the copy. A position already over a cap is
 * never forced down: the caps only stop buys. Orders below the smallest
 * trade are dropped, and at most `left` orders come out. The member's style
 * holds too: a name in `keep` is never sold in full, and an order that moves
 * the portfolio's risk out of the `risk` band (or further out) is dropped.
 * Pure.
 */
export function clipDecisions(x: ClipInput): { orders: TwinOrder[]; dropped: TwinDropped[] } {
  const dropped: TwinDropped[] = [];
  const shares = new Map(x.positions.filter((p) => p.shares > 0).map((p) => [p.ticker, p.shares]));
  let cash = x.cash;
  const val = valueTwin(x.positions, x.cash, x.prices);
  const value = val.value;
  if (value === null || !(value > 0)) return { orders: [], dropped: x.decisions.map((d) => ({ ticker: d.ticker, action: d.action, why: value === null ? `no price for ${val.missing.join(", ")}` : "the copy is empty" })) };
  const limits = x.limits ?? { maxPositionPct: TWIN_LIMITS.maxPositionPct, maxSectorPct: TWIN_LIMITS.maxSectorPct, ...DEFAULT_MIN_TRADE };
  const sizePct = x.sizePct ?? TWIN_SIZE_PCT;
  const min = minTradeNotional(value, limits);
  const seen = new Set<string>();
  const unique = x.decisions.filter((d) => {
    if (d.action === "hold") return false;
    if (seen.has(d.ticker)) {
      dropped.push({ ticker: d.ticker, action: d.action, why: "one decision per name a round" });
      return false;
    }
    seen.add(d.ticker);
    return true;
  });
  const ordered = [...unique.filter((d) => d.action !== "add"), ...unique.filter((d) => d.action === "add")];
  const orders: TwinOrder[] = [];
  const sectorValue = (sector: string) => {
    let s = 0;
    for (const [t, n] of shares) if (x.sectorOf(t) === sector) s += n * (x.prices.get(t) ?? 0);
    return s;
  };
  for (const d of ordered) {
    const drop = (why: string) => dropped.push({ ticker: d.ticker, action: d.action, why });
    if (orders.length >= x.left) {
      drop(x.left === 0 ? "no trades left today or this week" : "trade limit reached this round");
      continue;
    }
    if (!x.universe.has(d.ticker)) {
      drop("not a name the book holds or a candidate");
      continue;
    }
    const price = x.prices.get(d.ticker);
    if (!price || !(price > 0)) {
      drop("no price");
      continue;
    }
    const reason = cleanReason(d.reason, x.facts);
    if (!reason) {
      drop("the reason is empty, too long or carries figures that are not facts");
      continue;
    }
    const held = shares.get(d.ticker) ?? 0;
    const clippedBy: string[] = [];
    let n: number;
    let side: "buy" | "sell";
    if (d.action === "trim" || d.action === "exit") {
      side = "sell";
      if (held <= 0) {
        drop("nothing held to sell (no shorts)");
        continue;
      }
      if (d.action === "exit") n = held;
      else {
        const want = floor4((sizePct[d.size] * value) / price);
        n = Math.min(held, want);
        if (want > held) clippedBy.push("held");
        if (n * price < min && n < held) {
          drop("smaller than the smallest trade");
          continue;
        }
      }
    } else {
      side = "buy";
      const want = sizePct[d.size] * value;
      const byPosition = limits.maxPositionPct * value - held * price;
      const sector = x.sectorOf(d.ticker);
      const bySector = sector ? limits.maxSectorPct * value - sectorValue(sector) : Infinity;
      const byCash = cash * 0.995;
      let amount = want;
      if (byPosition < amount) (amount = byPosition), clippedBy.push("position");
      if (bySector < amount) (amount = bySector), clippedBy.push("sector");
      if (byCash < amount) (amount = byCash), clippedBy.push("cash");
      n = floor4(Math.max(0, amount) / price);
      if (n * price < min) {
        drop(clippedBy.length ? `clipped to nothing by the ${clippedBy[clippedBy.length - 1]} limit` : "smaller than the smallest trade");
        continue;
      }
    }
    if (!(n > 0)) {
      drop("nothing to trade");
      continue;
    }
    if (side === "sell" && x.keep?.has(d.ticker) && n >= held - 1e-9) {
      drop("the member gave a reason for it and its sell rule has not fired");
      continue;
    }
    if (x.risk && x.risk.anchor > 0) {
      const riskNow = riskAt(shares, x.prices, value, x.risk.volOf);
      const next = new Map(shares);
      next.set(d.ticker, side === "sell" ? held - n : held + n);
      const riskNext = riskAt(next, x.prices, value, x.risk.volOf);
      const off = (r: number) => Math.max(0, Math.abs(r - x.risk!.anchor) - x.risk!.band * x.risk!.anchor);
      if (off(riskNext) > 1e-9 && off(riskNext) > off(riskNow) + 1e-12) {
        drop("it would take the portfolio's risk too far from the member's");
        continue;
      }
    }
    const after = side === "sell" ? held - n : held + n;
    if (side === "sell") cash += n * price;
    else cash -= n * price;
    if (after > 1e-9) shares.set(d.ticker, after);
    else shares.delete(d.ticker);
    orders.push({
      ticker: d.ticker,
      side,
      action: d.action as TwinOrder["action"],
      size: d.size,
      shares: n,
      refPrice: price,
      weightBefore: (held * price) / value,
      weightAfter: (Math.max(0, after) * price) / value,
      heldBefore: held > 0,
      reason,
      clippedBy,
    });
  }
  return { orders, dropped };
}

/** The weighted volatility of shares at prices over a fixed value (cash counts as none). Pure. */
function riskAt(shares: ReadonlyMap<string, number>, prices: ReadonlyMap<string, number>, value: number, volOf: (t: string) => number): number {
  let r = 0;
  for (const [t, n] of shares) if (n > 0) r += ((n * (prices.get(t) ?? 0)) / value) * volOf(t);
  return r;
}

/* ------------------------------------------------------------------ quotes and fills */

/** Quotes older than this at the fill are not traded on (the fund's rule; the settings' execution.maxQuoteAgeMin may change it). */
export const TWIN_MAX_QUOTE_AGE_MS = 20 * 60_000;

/**
 * Whether a quote may be filled at: present, fresh (TWIN_MAX_QUOTE_AGE_MS,
 * so nothing fills while the market is shut), bid and ask sane (the fund's
 * quoteProblem), and the price within half of the prior close (a bad print).
 * Null when it passes. Pure.
 */
export function twinQuoteProblem(q: Quote | null | undefined, nowMs: number, maxAgeMs = TWIN_MAX_QUOTE_AGE_MS): string | null {
  if (!q || !(q.price > 0)) return "no live quote";
  const at = Date.parse(q.at);
  if (!Number.isFinite(at) || nowMs - at > maxAgeMs) return `quote is stale (${q.at})`;
  const bad = quoteProblem(q, null);
  if (bad) return bad;
  if (q.previousClose && q.previousClose > 0 && Math.abs(q.price / q.previousClose - 1) > 0.5) return "the price is more than half away from the prior close";
  return null;
}

/**
 * The paper fill of an order at a checked quote (the fund's fill model: the
 * ask or bid when tight, else the last price plus slippage). A buy is cut to
 * the cash the copy has at the fill price (no leverage). Null when nothing
 * is left to fill. Pure.
 */
export function twinFill(o: Pick<TwinOrder, "side" | "shares">, q: Quote, cash: number): { shares: number; fillPrice: number; slippageBps: number } | null {
  let n = o.shares;
  let f = fillFor(o.side, n, q);
  if (o.side === "buy" && n * f.fillPrice > cash) {
    n = floor4(cash / f.fillPrice);
    if (!(n > 0)) return null;
    f = fillFor(o.side, n, q);
  }
  return { shares: n, fillPrice: f.fillPrice, slippageBps: f.slippageBps };
}

/* ------------------------------------------------------------------ the words */

/** "trimmed MP", "sold all of MP", "added to XAR", "bought XAR". Pure. */
export function orderVerb(o: Pick<TwinOrder, "action" | "ticker" | "heldBefore">): string {
  if (o.action === "trim") return `trimmed ${o.ticker}`;
  if (o.action === "exit") return `sold all of ${o.ticker}`;
  return o.heldBefore ? `added to ${o.ticker}` : `bought ${o.ticker}`;
}

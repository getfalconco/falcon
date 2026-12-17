/**
 * The paper book: fills, positions, valuation and the comparison with the
 * S&P 500. Every figure on the fund page comes from these functions. Pure,
 * shared with the website.
 *
 * Simplifications (stated on the page): no borrow fee on shorts, no interest
 * on cash, short sale proceeds are credited to cash, dividends are not
 * booked (price return), the benchmark is SPY's price return.
 */

import { FILL_MODEL, QUOTE_CHECK } from "./config.ts";
import type { NavPoint, Side, Trade } from "./types.ts";

export type Quote = {
  symbol: string;
  price: number;
  bid: number | null;
  ask: number | null;
  /** The quote's own time (ISO). */
  at: string;
  source: string;
  previousClose: number | null;
  currency: string | null;
};

export type Fill = { fillPrice: number; slippageBps: number; commission: number; notional: number; basis: "bid_ask" | "last_plus_slippage" };

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Buys and covers pay up; sells and shorts receive less. */
export function paysUp(side: Side): boolean {
  return side === "buy" || side === "cover";
}

/** The fill of a market order for `shares` at a quote (FILL_MODEL). Pure. */
export function fillFor(side: Side, shares: number, q: Pick<Quote, "price" | "bid" | "ask">, model = FILL_MODEL): Fill {
  if (!(shares > 0)) throw new Error("shares must be positive");
  const up = paysUp(side);
  // The bid and ask are used only when they are tight and bracket the last price (Yahoo's can lag the last trade).
  const spreadOk =
    q.bid !== null && q.ask !== null && q.bid > 0 && q.ask >= q.bid && ((q.ask - q.bid) / ((q.ask + q.bid) / 2)) * 1e4 <= model.maxSpreadBps && q.bid <= q.price * 1.0005 && q.ask >= q.price * 0.9995;
  let base: number;
  let basis: Fill["basis"];
  if (spreadOk) {
    base = up ? q.ask! : q.bid!;
    basis = "bid_ask";
  } else {
    base = q.price * (1 + ((up ? 1 : -1) * model.fallbackSlippageBps) / 1e4);
    basis = "last_plus_slippage";
  }
  const fillPrice = round(base * (1 + ((up ? 1 : -1) * model.impactBps) / 1e4), 4);
  const notional = round(fillPrice * shares, 2);
  const commission = round(Math.min(Math.max(shares * model.commissionPerShare, model.commissionMin), notional * model.commissionMaxPct), 2);
  const slippageBps = round(((up ? fillPrice - q.price : q.price - fillPrice) / q.price) * 1e4, 2);
  return { fillPrice, slippageBps, commission, notional, basis };
}

/** Whether a quote can be traded on (QUOTE_CHECK); `adv20` is the 20-day average dollar volume, null when unknown. A quote without a bid or ask passes (it fills at the last price plus slippage). Pure. */
export function quoteProblem(q: Pick<Quote, "price" | "bid" | "ask">, adv20: number | null, check = QUOTE_CHECK): string | null {
  if (q.bid === null || q.ask === null) return null;
  if (q.bid > q.ask) return `bid ${q.bid} is above ask ${q.ask}`;
  if (q.bid > q.price * (1 + check.bracketPct) || q.ask < q.price * (1 - check.bracketPct)) {
    return `bid ${q.bid} and ask ${q.ask} do not bracket the last trade ${q.price} within ${check.bracketPct * 100}%`;
  }
  const spreadBps = ((q.ask - q.bid) / ((q.ask + q.bid) / 2)) * 1e4;
  if (adv20 !== null && adv20 > check.liquidAdvUsd && spreadBps > check.maxSpreadBps) {
    return `spread ${Math.round(spreadBps)} bps is over ${check.maxSpreadBps} bps for a stock trading about $${Math.round(adv20 / 1e6)}M a day`;
  }
  return null;
}

export type Position = {
  ticker: string;
  /** Signed: negative is short. */
  shares: number;
  /** Average entry price of the open shares. */
  avgCost: number;
  realizedPnl: number;
  commissions: number;
  openedAt: string;
  lastTradeAt: string;
};

export type Book = { cash: number; positions: Map<string, Position>; realizedPnl: number; commissions: number };

/**
 * Books trades in time order on a starting cash balance. A trade that would
 * cross zero (sell more than held, cover more than short) is an error: the
 * caller sizes orders so it cannot happen. Pure.
 */
export function bookTrades(capital: number, trades: readonly Trade[]): Book {
  let cash = capital;
  let realized = 0;
  let commissions = 0;
  const positions = new Map<string, Position>();
  for (const t of [...trades].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    const p = positions.get(t.ticker) ?? { ticker: t.ticker, shares: 0, avgCost: 0, realizedPnl: 0, commissions: 0, openedAt: t.at, lastTradeAt: t.at };
    const n = t.shares;
    if (p.shares === 0) p.openedAt = t.at;
    commissions += t.commission;
    p.commissions += t.commission;
    switch (t.side) {
      case "buy":
        if (p.shares < 0) throw new Error(`${t.id}: buy on a short position (use cover)`);
        p.avgCost = (p.avgCost * p.shares + t.fillPrice * n) / (p.shares + n);
        p.shares += n;
        cash -= t.notional + t.commission;
        break;
      case "sell": {
        if (n > p.shares + 1e-9) throw new Error(`${t.id}: sells ${n} of ${p.shares} held`);
        const pnl = (t.fillPrice - p.avgCost) * n;
        p.realizedPnl += pnl;
        realized += pnl;
        p.shares -= n;
        cash += t.notional - t.commission;
        break;
      }
      case "short":
        if (p.shares > 0) throw new Error(`${t.id}: short on a long position (use sell)`);
        p.avgCost = (p.avgCost * -p.shares + t.fillPrice * n) / (-p.shares + n);
        p.shares -= n;
        cash += t.notional - t.commission;
        break;
      case "cover": {
        if (n > -p.shares + 1e-9) throw new Error(`${t.id}: covers ${n} of ${-p.shares} short`);
        const pnl = (p.avgCost - t.fillPrice) * n;
        p.realizedPnl += pnl;
        realized += pnl;
        p.shares += n;
        cash -= t.notional + t.commission;
        break;
      }
    }
    if (Math.abs(p.shares) < 1e-9) {
      p.shares = 0;
      p.avgCost = 0;
    }
    p.lastTradeAt = t.at;
    positions.set(t.ticker, p);
  }
  return { cash: round(cash, 2), positions, realizedPnl: realized, commissions };
}

/** Open positions only. */
export function openPositions(book: Book): Position[] {
  return [...book.positions.values()].filter((p) => p.shares !== 0).sort((a, b) => a.ticker.localeCompare(b.ticker));
}

export type Valuation = {
  nav: number;
  cash: number;
  longValue: number;
  /** Market value of shorts, as a positive number. */
  shortValue: number;
  grossExposure: number;
  netExposure: number;
  missing: string[];
};

/** Marks open positions at `prices` (a missing price falls back to the average cost and is listed). Pure. */
export function valuation(book: Book, prices: ReadonlyMap<string, number>): Valuation {
  let longValue = 0;
  let shortValue = 0;
  const missing: string[] = [];
  for (const p of openPositions(book)) {
    let px = prices.get(p.ticker);
    if (px === undefined || !(px > 0)) {
      missing.push(p.ticker);
      px = p.avgCost;
    }
    const v = p.shares * px;
    if (v >= 0) longValue += v;
    else shortValue += -v;
  }
  const nav = book.cash + longValue - shortValue;
  return { nav: round(nav, 2), cash: book.cash, longValue: round(longValue, 2), shortValue: round(shortValue, 2), grossExposure: round(longValue + shortValue, 2), netExposure: round(longValue - shortValue, 2), missing };
}

/** A position's market value at a price (negative for shorts). Pure. */
export function marketValue(shares: number, price: number): number {
  return shares * price;
}

/** Simple return a to b. Pure. */
export function ret(from: number, to: number): number {
  return to / from - 1;
}

/**
 * The fund against the S&P 500 since inception: both returns and the
 * difference in percentage points (fund minus SPY). Pure.
 */
export function versusBenchmark(capital: number, nav: number, spyAtInception: number, spyNow: number): { fundReturn: number; spyReturn: number; differencePp: number } {
  const fundReturn = ret(capital, nav);
  const spyReturn = ret(spyAtInception, spyNow);
  return { fundReturn, spyReturn, differencePp: (fundReturn - spyReturn) * 100 };
}

/**
 * Builds a NAV point. `previous` is the prior close point (for the day's
 * return), `inception` the first point (for the since-inception returns). Pure.
 */
export function navPoint(input: {
  day: string;
  at: string;
  capital: number;
  book: Book;
  prices: NavPoint["prices"];
  spy: { price: number; at: string };
  inceptionSpy: number;
  previous: NavPoint | null;
  kind: NavPoint["kind"];
}): NavPoint {
  const priceMap = new Map(Object.entries(input.prices).map(([k, v]) => [k, v.price]));
  const v = valuation(input.book, priceMap);
  const vs = versusBenchmark(input.capital, v.nav, input.inceptionSpy, input.spy.price);
  return {
    day: input.day,
    at: input.at,
    nav: v.nav,
    cash: v.cash,
    longValue: v.longValue,
    shortValue: v.shortValue,
    grossExposure: v.grossExposure,
    netExposure: v.netExposure,
    spy: input.spy.price,
    spyAt: input.spy.at,
    fundReturn: vs.fundReturn,
    spyReturn: vs.spyReturn,
    dayReturn: input.previous ? ret(input.previous.nav, v.nav) : null,
    spyDayReturn: input.previous ? ret(input.previous.spy, input.spy.price) : null,
    prices: input.prices,
    kind: input.kind,
  };
}

/**
 * Turns a target weight into an order: the shares to trade to move from
 * `currentShares` to `targetWeight` x NAV at `price`, whole shares, never
 * crossing zero in one order (a flip is cut at flat and noted). Pure.
 */
export function orderFor(currentShares: number, targetWeight: number, nav: number, price: number): { side: Side; shares: number; targetShares: number; cutAtZero: boolean } | null {
  let target = Math.trunc((targetWeight * nav) / price);
  let cutAtZero = false;
  if ((currentShares > 0 && target < 0) || (currentShares < 0 && target > 0)) {
    target = 0;
    cutAtZero = true;
  }
  const delta = target - currentShares;
  if (delta === 0) return null;
  let side: Side;
  if (delta > 0) side = currentShares < 0 ? "cover" : "buy";
  else side = currentShares > 0 ? "sell" : "short";
  return { side, shares: Math.abs(delta), targetShares: target, cutAtZero };
}

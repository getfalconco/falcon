/**
 * News processing, step 4: what the market has done since the news, for the
 * primary company and every affected one, against each stock's SPDR sector
 * ETF (the map study/earnings-events.ts and the news outcomes use; SPY when
 * the sector is unknown).
 *
 *   reference  the last regular-session close at or before the news
 *              (the earlier of event_at and published_at): prices_daily
 *              (Databento, listing cuts honored, splits after it applied),
 *              else Yahoo's daily close; the ETF from Yahoo's daily closes
 *   latest     Yahoo's regular-market price and its time: intraday while
 *              the regular session is open, else the last regular close
 *              (pre-market and after-hours trades are not counted)
 *   abnormal   stock return minus ETF return over the same span
 *
 * Pure.
 */

import { lastCloseIndex, nyseSessions, addDays, sessionCloseMs, sessionOpenMs } from "../../../../../packages/engine/src/study/abnormal.ts";
import type { MarketMove } from "./types.ts";

/** The New York date of the last regular close at or before `ms`, or null. Pure. */
export function referenceSession(ms: number): string | null {
  const day = new Date(ms).toISOString().slice(0, 10);
  const sessions = nyseSessions(addDays(day, -12), addDays(day, 1));
  const i = lastCloseIndex(sessions, ms);
  return i === null ? null : sessions[i] ?? null;
}

export type MoveInput = {
  ticker: string;
  etf: string;
  refDate: string | null;
  refClose: number | null;
  etfRefClose: number | null;
  price: number | null;
  etfPrice: number | null;
  priceTime: string | null;
  marketOpen: boolean;
  /** Product of split ratios after refDate (multiply the latest price by it to compare). */
  splitFactor?: number;
  /** The ticker's listing starts after refDate (a reused symbol): no comparison. */
  listingCut?: boolean;
};

const ok = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** The move since the reference close, stock and ETF, and their difference. Pure. */
export function moveSince(m: MoveInput): MarketMove {
  const base: MarketMove = {
    ticker: m.ticker,
    etf: m.etf,
    refDate: m.refDate,
    refClose: m.refClose,
    etfRefClose: m.etfRefClose,
    price: m.price,
    etfPrice: m.etfPrice,
    priceTime: m.priceTime,
    basis: m.price === null ? null : m.marketOpen ? "intraday" : "close",
    stockReturn: null,
    etfReturn: null,
    abnormalReturn: null,
    status: "ok",
  };
  if (m.listingCut) return { ...base, status: "listing_cut" };
  if (!m.refDate || !ok(m.refClose)) return { ...base, status: "no_reference" };
  if (!ok(m.price)) return { ...base, status: "no_price" };
  const stockReturn = (m.price * (m.splitFactor ?? 1)) / m.refClose - 1;
  if (!ok(m.etfRefClose) || !ok(m.etfPrice)) return { ...base, stockReturn, status: "no_etf" };
  const etfReturn = m.etfPrice / m.etfRefClose - 1;
  return { ...base, stockReturn, etfReturn, abnormalReturn: stockReturn - etfReturn };
}

/** "+3.2%" for a fraction, "n/a" for null. Pure. */
export function pctText(x: number | null | undefined, digits = 1): string {
  if (typeof x !== "number" || !Number.isFinite(x)) return "n/a";
  const v = x * 100;
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(digits)}%`;
}

/**
 * Regular NYSE sessions that traded between the news and `toMs`: a session
 * counts when its open is before `toMs` and its close after the news (news
 * during a session counts that session). Zero means the market has been
 * closed since the news (overnight, a weekend, a holiday). Pure.
 */
export function sessionsSince(newsMs: number, toMs: number): number {
  if (!(toMs > newsMs)) return 0;
  const from = new Date(newsMs).toISOString().slice(0, 10);
  const to = new Date(toMs).toISOString().slice(0, 10);
  return nyseSessions(addDays(from, -1), addDays(to, 1)).filter((d) => sessionOpenMs(d) < toMs && sessionCloseMs(d) > newsMs).length;
}


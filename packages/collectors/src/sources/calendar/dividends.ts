/**
 * Declared dividends from Nasdaq's free dividend calendar (the data behind
 * nasdaq.com/market-activity/dividends):
 *
 *   api.nasdaq.com/api/calendar/dividends?date=YYYY-MM-DD
 *     data.calendar.rows: symbol, companyName, dividend_Ex_Date,
 *     record_Date, payment_Date (MM/DD/YYYY or "N/A"), dividend_Rate (the
 *     amount per share), indicated_Annual_Dividend, announcement_Date.
 *
 * `date` is the ex-dividend date: one call per day lists that day's
 * ex-dates. The API wants a browser-like User-Agent and nasdaq.com as Origin
 * (as the earnings calendar, nasdaq.ts). One event per dividend, on its
 * ex-date, with the record and pay dates and the amount in its details.
 *
 * Pure: no fs, no network, no clock.
 */

import { canonTicker } from "../../shared/earnings-calendar.ts";
import { allDayEvent, type MarketEvent } from "./events.ts";

export const NASDAQ_DIVIDENDS_URL = (date: string) => `https://api.nasdaq.com/api/calendar/dividends?date=${date}`;
export const DIVIDEND_SOURCE = "Nasdaq dividend calendar";

export type DividendRow = {
  ticker: string;
  company: string;
  exDate: string;
  recordDate: string | null;
  payDate: string | null;
  amount: number;
  annual: number | null;
  announced: string | null;
};

/** "12/15/2026" -> "2026-12-15"; null for "N/A" or anything else. Pure. */
export function usDate(s: unknown): string | null {
  const m = typeof s === "string" ? /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim()) : null;
  return m ? `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}` : null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[$,]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The rows of one Nasdaq dividend-calendar answer: US-style symbols with an ex-date and a positive amount. Pure. */
export function parseNasdaqDividends(json: unknown): DividendRow[] {
  const rows = (json as { data?: { calendar?: { rows?: unknown } } })?.data?.calendar?.rows;
  if (!Array.isArray(rows)) return [];
  const out: DividendRow[] = [];
  for (const r of rows as Array<Record<string, unknown>>) {
    const ticker = typeof r.symbol === "string" ? canonTicker(r.symbol) : "";
    const exDate = usDate(r.dividend_Ex_Date);
    const amount = num(r.dividend_Rate);
    if (!/^[A-Z]{1,5}(-[A-Z]{1,2})?$/.test(ticker) || !exDate || amount === null) continue;
    out.push({
      ticker,
      company: typeof r.companyName === "string" ? r.companyName.replace(/\s+/g, " ").trim() : "",
      exDate,
      recordDate: usDate(r.record_Date),
      payDate: usDate(r.payment_Date),
      amount,
      annual: num(r.indicated_Annual_Dividend),
      announced: usDate(r.announcement_Date),
    });
  }
  return out;
}

/** "$0.51", "$1.2125". Pure. */
export function money(x: number): string {
  const s = x >= 0.01 ? x.toFixed(4).replace(/0{1,2}$/, "") : x.toPrecision(2);
  return `$${s}`;
}

/** The ex-dividend event of a row. Pure. */
export function dividendEvent(d: DividendRow): MarketEvent {
  return allDayEvent({
    id: `dividend:${d.ticker}:${d.exDate}:${d.amount}`,
    type: "dividend",
    ticker: d.ticker,
    title: `${d.ticker} ex-dividend ${money(d.amount)}`,
    date: d.exDate,
    timeLabel: null,
    details: {
      amount: d.amount,
      amountText: money(d.amount),
      exDate: d.exDate,
      recordDate: d.recordDate,
      payDate: d.payDate,
      annualDividend: d.annual,
      announced: d.announced,
      company: d.company,
    },
    source: DIVIDEND_SOURCE,
    sourceUrl: `https://www.nasdaq.com/market-activity/stocks/${d.ticker.toLowerCase().replace(/-/g, ".")}/dividend-history`,
    status: "confirmed",
  });
}

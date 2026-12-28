import type { Query } from "@/lib/falcon/db";
import { symbolOf } from "../data/read";
import type { DemoPortfolio } from "../demo-portfolio";
import { RULES, simulate, type Stock } from "../engine";
import { tradingDays } from "../market";

/**
 * Every symbol of the companies a demo portfolio holds on the last day that has prices, the day the Portfolio page
 * shows. The portfolio's own rules say what is open. No price is read for it: each counts as 1, which changes no date.
 */
export async function heldSymbols(query: Query, { startingCash, startDate, signals }: DemoPortfolio): Promise<string[]> {
  const [companies, [last]] = await Promise.all([
    query<{ ticker: string; symbols: string[] }>("select ticker, symbols from falcon.companies where ticker = any($1::text[])", [[...new Set(signals.map((s) => symbolOf(s.ticker)))]]),
    query<{ day: string | null }>("select max(date)::text as day from falcon.prices"),
  ]);
  if (!last.day) return [];
  const days = tradingDays(startDate, last.day);
  const prices = Object.fromEntries(days.map((day) => [day, { open: 1, close: 1 }]));
  const known = new Map(companies.map((c) => [c.ticker, c.symbols]));
  // Without a company there is no price, and the Portfolio page skips the trade as well.
  const stocks = Object.fromEntries(signals.filter((s) => known.has(symbolOf(s.ticker))).map((s): [string, Stock] => [s.ticker, { market: "US", size: "mid", sector: "", prices }]));
  const { positions } = simulate({ signals, stocks, days, rules: { ...RULES, startCash: startingCash } });
  return [...new Set(positions.flatMap(({ symbol }) => [symbolOf(symbol), ...known.get(symbolOf(symbol))!]))];
}

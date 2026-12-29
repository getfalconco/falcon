import type { Query } from "@/lib/falcon/db";
import { symbolOf } from "../search/rank";

/** Every symbol of the companies with these tickers, for a company can have several. */
export async function heldSymbols(query: Query, tickers: string[]): Promise<string[]> {
  if (tickers.length === 0) return [];
  const asked = [...new Set(tickers.map(symbolOf))];
  const companies = await query<{ ticker: string; symbols: string[] }>("select ticker, symbols from falcon.companies where ticker = any($1::text[])", [asked]);
  const known = new Map(companies.map((c) => [c.ticker, c.symbols]));
  return [...new Set(asked.flatMap((ticker) => [ticker, ...(known.get(ticker) ?? [])]))];
}

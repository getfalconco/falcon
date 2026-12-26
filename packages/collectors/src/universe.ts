/**
 * The tickers and company names the analysis steps check against: SEC's
 * company list, and Finnhub's US list when there is a key (one free call
 * each). Built per run, never kept.
 */

import { envValue, type Env } from "./shared/env.ts";
import { buildCikMap, tickerNames, type CikMap } from "./shared/edgar.ts";
import { secGet } from "./shared/http.ts";
import { fetchUniverse } from "./sources/news/collect.ts";
import type { ProcessUniverse } from "./analysis/process/data.ts";

/** Every ticker with its CIK. Pure. */
export function universeOf(ciks: CikMap, tickers: Iterable<string> = []): ProcessUniverse {
  const names = tickerNames(ciks);
  const cikOf = new Map(Object.entries(ciks).flatMap(([cik, [, list]]) => list.map((t) => [t, cik] as const)));
  const own = new Set(tickers);
  return { tickers: own.size ? own : new Set(names.keys()), names, cikOf };
}

export async function loadUniverse(env: Env): Promise<ProcessUniverse> {
  const key = envValue(env, "FINNHUB_API_KEY");
  const symbols = key ? (await fetchUniverse(key)).symbols : [];
  const raw = JSON.parse(await secGet("https://www.sec.gov/files/company_tickers_exchange.json")) as { fields?: string[]; data?: unknown[][] };
  return universeOf(buildCikMap(raw, new Set(symbols)), symbols);
}

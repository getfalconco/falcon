"use client";

import { useEffect, useState } from "react";
import { fetchNames } from "./focus";

/**
 * Stock search and company names for the workspace, from GET /api/tickers
 * (the SEC and Nasdaq Trader lists behind Falcon AI's lookup tool,
 * lib/desk/tools/lookup.ts). Names found once are kept for this page visit, so
 * a ticker picked in the top bar search opens with its name already known.
 */

export type SymbolResult = { ticker: string; name: string; exchange: string; type: string };

const names = new Map<string, string | null>();

/** Up to 8 stocks matching a ticker or company name, best first. Throws when the search is unavailable. */
export async function searchStocks(query: string, signal?: AbortSignal): Promise<SymbolResult[]> {
  // Lower case and single spaces, so the CDN answers the same query once.
  const q = query.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 40);
  if (!q) return [];
  const res = await fetch(`/api/tickers?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw new Error(`search ${res.status}`);
  const body = (await res.json()) as { results?: SymbolResult[] };
  const results = Array.isArray(body.results) ? body.results : [];
  for (const r of results) if (r.name && !names.has(r.ticker)) names.set(r.ticker, r.name);
  return results;
}

/** Keeps a ticker's name for this visit (a search result the member picked). */
export function rememberName(ticker: string, name: string): void {
  if (name) names.set(ticker, name);
}

/**
 * A ticker's company name from the symbol lists: `undefined` while it loads,
 * `null` when no list carries the ticker.
 */
export function useSymbolName(ticker: string): string | null | undefined {
  const [name, setName] = useState<string | null | undefined>(() => names.get(ticker));
  useEffect(() => {
    const known = names.get(ticker);
    setName(known);
    if (known !== undefined) return;
    let live = true;
    void fetchNames([ticker]).then((found) => {
      const n = found[ticker] ?? null;
      if (n) names.set(ticker, n);
      if (live) setName(n);
    });
    return () => {
      live = false;
    };
  }, [ticker]);
  return name;
}

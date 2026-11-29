/**
 * Databento daily prices (Supabase prices_daily, via lib/prices-api) for the
 * Desk tools. Every read returns null when the ticker has no Databento data
 * or the store cannot be read, so callers fall back to Yahoo. `prices` is a
 * mutable seam for tests.
 */

import { getHistory, getLatest, type PriceBar, type PriceLatest, type PriceRange } from "../../prices-api";

export const DATABENTO_LABEL = "Databento EQUS.SUMMARY, end of day";

export const prices = {
  getLatest: (t: string): Promise<PriceLatest> => getLatest(t),
  getHistory: (t: string, r: PriceRange) => getHistory(t, r),
};

export async function databentoLatest(ticker: string): Promise<PriceLatest | null> {
  try {
    const l = await prices.getLatest(ticker);
    return l.date && l.close !== null ? l : null;
  } catch {
    return null;
  }
}

export type DatabentoBars = {
  bars: PriceBar[];
  from: string;
  asOf: string;
  /** Listing start of a reused ticker (bars before it are another security's and left out), else null. */
  listedFrom: string | null;
};

/**
 * All stored bars of a ticker, split-adjusted, oldest first, none before its
 * listing start when the symbol was reused; null when none or unreadable.
 */
export async function databentoBars(ticker: string, range: PriceRange = "max"): Promise<DatabentoBars | null> {
  try {
    const h = await prices.getHistory(ticker, range);
    return h.bars.length && h.from && h.asOf ? { bars: h.bars, from: h.from, asOf: h.asOf, listedFrom: h.listedFrom ?? null } : null;
  } catch {
    return null;
  }
}

/**
 * Whether the stored bars answer a range starting `start` (null: all
 * history) on their own: the store starts 2024-07-01, so a longer range
 * needs Yahoo, unless the ticker's current security listed later (its
 * whole history is stored, and anything older under the symbol is another
 * security's). Pure.
 */
export function databentoCovers(d: Pick<DatabentoBars, "from" | "listedFrom">, start: string | null): boolean {
  if (d.listedFrom) return true;
  return start !== null && start >= d.from;
}

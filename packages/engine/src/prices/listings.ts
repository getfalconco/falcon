/**
 * Listing starts: the first session of the security now trading under a
 * ticker. US symbols are reused (SPCX was an ETF until April 2026 and is
 * SpaceX since its 2026-06-12 IPO), and Databento keys EQUS.SUMMARY bars by
 * raw symbol, so public.prices_daily can hold another security's bars
 * before the current one listed. Stored in public.prices_listings
 * (migration apps/web/supabase/migrations/20261130_prices_listings.sql):
 *
 *   status 'cut'     bars before listed_from are another security's: the
 *                    prices job drops them (daily.ts) and every reader
 *                    ignores them (apps/web/lib/prices-api.ts).
 *   status 'review'  flagged, not applied.
 *
 * The prices job flags a restart after a long gap (relistingOf): a symbol
 * that went quiet for RELIST_GAP_SESSIONS sessions and came back. With a
 * level jump of RELIST_JUMP or more it is cut (SPCX: 21.98 to 150 after 67
 * days; B: Barnes Group to Barrick after 105 days); a quiet restart at the
 * old level (a long halt) is only flagged for review. A symbol handed over
 * from one session to the next leaves no gap: the audit script
 * (scripts/listing-audit.ts) compares SEC registrations and IPO dates for
 * those. Pure.
 */

import { nyseSessions } from "../study/abnormal.ts";
import type { DayBar } from "./store.ts";

export type ListingStatus = "cut" | "review";
export type ListingSource = "manual" | "detected";

export type Listing = { ticker: string; listedFrom: string; status: ListingStatus; source: ListingSource; detail: string };

/** Sessions without a bar, between two bars of a ticker, from which a restart is a candidate relisting (about a month). */
export const RELIST_GAP_SESSIONS = 20;
/** Overnight level change (log, either way) across such a gap that makes it a cut rather than a review. */
export const RELIST_JUMP = Math.log(1.5);

/** Ticker to the first session of its current security, from rows with status 'cut' (the latest start wins). Pure. */
export function cutoffsOf(listings: readonly Pick<Listing, "ticker" | "listedFrom" | "status">[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of listings) {
    if (l.status !== "cut") continue;
    const had = out.get(l.ticker);
    if (!had || l.listedFrom > had) out.set(l.ticker, l.listedFrom);
  }
  return out;
}

/** Whether a bar of `ticker` dated `date` belongs to the security trading under it now. Pure. */
export function isListed(cutoffs: ReadonlyMap<string, string>, ticker: string, date: string): boolean {
  const from = cutoffs.get(ticker);
  return from === undefined || date >= from;
}

/** Rows split into the current security's and the earlier holder's. Pure. */
export function dropBeforeListing<T extends { ticker: string; date: string }>(rows: readonly T[], cutoffs: ReadonlyMap<string, string>): { kept: T[]; dropped: T[] } {
  const kept: T[] = [];
  const dropped: T[] = [];
  for (const r of rows) (isListed(cutoffs, r.ticker, r.date) ? kept : dropped).push(r);
  return { kept, dropped };
}

/** Sessions strictly between two dates. Pure. */
export function sessionsBetween(a: string, b: string): number {
  if (b <= a) return 0;
  return nyseSessions(a, b).filter((d) => d > a && d < b).length;
}

/**
 * The listing a restart implies: `cur` is a ticker's first bar after `prev`
 * (its previous stored bar). Null when the gap is shorter than
 * RELIST_GAP_SESSIONS sessions. Pure.
 */
export function relistingOf(ticker: string, prev: DayBar | null | undefined, cur: DayBar): Listing | null {
  if (!prev) return null;
  const gap = sessionsBetween(prev.date, cur.date);
  if (gap < RELIST_GAP_SESSIONS) return null;
  const jump = prev.close > 0 && cur.open > 0 ? Math.log(cur.open / prev.close) : 0;
  const cut = Math.abs(jump) >= RELIST_JUMP;
  return {
    ticker,
    listedFrom: cur.date,
    status: cut ? "cut" : "review",
    source: "detected",
    detail: `restart after ${gap} sessions without a bar: last close ${prev.close} (${prev.date}), next open ${cur.open} (${cur.date})${cut ? "" : "; level unchanged, so only flagged"}`,
  };
}

/** The query for the applied listing starts of `tickers` ($1 text[]), for readers of prices_daily outside the store. */
export const CUTOFFS_SQL = "select ticker, listed_from::text as d from public.prices_listings where status = 'cut' and ticker = any($1::text[])";

/**
 * Listing starts of `tickers` through any pg-like client; empty while the
 * prices_listings migration is not applied (Postgres 42P01), so a reader
 * never fails on it.
 */
export async function readCutoffs(db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }, tickers: readonly string[]): Promise<Map<string, string>> {
  try {
    const res = await db.query(CUTOFFS_SQL, [[...tickers]]);
    return new Map(res.rows.map((r: { ticker: string; d: string }) => [r.ticker, String(r.d).slice(0, 10)]));
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "42P01") return new Map();
    throw err;
  }
}

/** Every restart after a long gap in one ticker's bars (oldest first), for an audit. Pure. */
export function detectRelistings(ticker: string, bars: readonly DayBar[]): Listing[] {
  const out: Listing[] = [];
  for (let i = 1; i < bars.length; i++) {
    const l = relistingOf(ticker, bars[i - 1], bars[i]!);
    if (l) out.push(l);
  }
  return out;
}

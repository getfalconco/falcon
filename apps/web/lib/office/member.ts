/**
 * What Falcon AI's office tools (lib/desk/tools/office.ts) read about the
 * member who is asking: their plan (for the daily job limit), their stored
 * holdings valued with live prices, and last prices for tickers they do not
 * hold (the Twin's copy). Always by the member id the route verified.
 * Server only.
 */

import { readPortfolio, quotesFor, StoreError } from "../portfolio-store";
import { PAPER_ACCOUNT_ID, valuePortfolio } from "../portfolio-holdings";
import type { OfficeHoldings, OfficePosition, OfficeToolContext } from "../desk/tools/office";
import { officeDb, officeSettings, planOf } from "./server";

/** The member's email, read from auth.users by id (for the plan; never logged). */
async function memberEmail(userId: string): Promise<string | null> {
  const db = officeDb();
  if (!db) return null;
  const r = await db.query<{ email: string | null }>("select email from auth.users where id = $1", [userId]);
  return r.rows[0]?.email ?? null;
}

/** The member's stored portfolio valued with live (or last-close) prices; null when nothing is stored. Never throws. */
export async function memberHoldings(userId: string): Promise<OfficeHoldings | null> {
  try {
    const stored = await readPortfolio(userId);
    if (!stored.available || !stored.positions.length) return stored.available && stored.accounts.length ? { paper: stored.accounts.some((a) => a.id === PAPER_ACCOUNT_ID), positions: [], totals: [], cash: cashOf(stored.accounts), asOf: new Date().toISOString() } : null;
    const quotes = await quotesFor(stored.positions);
    const v = valuePortfolio(stored.positions, quotes, stored.accounts);
    const positions: OfficePosition[] = v.positions
      .filter((p) => p.kind !== "future" && p.kind !== "other")
      .map((p) => ({
        ticker: p.ticker ?? p.symbol,
        name: p.name,
        kind: p.kind,
        shares: p.quantity,
        avgCost: p.avgCost,
        costBasis: p.cost,
        price: p.lastPrice,
        priceSource: p.priceSource,
        value: p.value,
        weightPct: p.weight,
        gain: p.unrealized,
        gainPct: p.unrealizedPct,
        // The day's move as a percent only; the dollar day change stays out.
        dayChangePct: p.dayChangePct,
        currency: p.group,
        ...(p.kind === "option" ? { option: { type: p.optionType, strike: p.strike, expiry: p.expiry } } : {}),
      }))
      .sort((a, b) => (b.weightPct ?? -1) - (a.weightPct ?? -1));
    return {
      paper: stored.accounts.some((a) => a.id === PAPER_ACCOUNT_ID),
      positions,
      totals: v.totals.map((t) => ({ currency: t.currency, value: t.value, cost: t.cost, gain: t.unrealized })),
      cash: cashOf(stored.accounts),
      asOf: new Date().toISOString(),
    };
  } catch (error) {
    console.error("[office/member] holdings failed", error instanceof StoreError ? error.code : "unknown");
    return null;
  }
}

function cashOf(accounts: readonly { cash: number | null }[]): number | null {
  const known = accounts.filter((a) => a.cash !== null);
  return known.length ? known.reduce((s, a) => s + (a.cash ?? 0), 0) : null;
}

/** Last prices for tickers (live, else the stored close), keyed by ticker. */
async function lastPrices(tickers: string[]): Promise<Record<string, number>> {
  const quotes = await quotesFor([], tickers);
  const out: Record<string, number> = {};
  for (const t of tickers) {
    const q = quotes[/^[A-Z]+\.[A-Z]$/.test(t) ? t.replace(".", "-") : t];
    if (q && typeof q.price === "number") out[t] = q.price;
  }
  return out;
}

/** The office tools' context for one request: the database, settings and the member's lazy reads (each read at most once). */
export function officeToolContext(userId: string | null): OfficeToolContext {
  let holdings: Promise<OfficeHoldings | null> | null = null;
  let plan: ReturnType<OfficeToolContext["plan"]> | null = null;
  return {
    db: officeDb(),
    userId,
    config: officeSettings(),
    plan: () => (plan ??= userId ? memberEmail(userId).then((email) => planOf({ email }), () => planOf({ email: null })) : Promise.resolve(planOf({ email: null }))),
    holdings: () => (holdings ??= userId ? memberHoldings(userId) : Promise.resolve(null)),
    prices: lastPrices,
  };
}

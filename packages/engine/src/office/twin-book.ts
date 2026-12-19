/**
 * The Twin's book lifecycle (spec sections 4 and 7F; README "Twin book
 * lifecycle"). The book is Falcon's own paper portfolio, started with the
 * same money as the member's:
 *
 *   1. The book is made the first time a member's portfolio is saved, and
 *      when the Meet Falcon post is written (members who saved before this
 *      existed), as cash equal to their portfolio's value at that moment: US
 *      dollar stocks, ETFs and funds with a ticker at their stored values, and
 *      US dollar cash. Other currencies, options, crypto and futures do not
 *      count.
 *   2. Until Falcon builds it (its build round, handlers/twin.ts), every
 *      later save sets that money again (start value, cash, started time).
 *   3. The build round picks Falcon's whole portfolio from the candidate
 *      universe and fills it; from then on the book is Falcon's own: the
 *      member's later buys, sells, imports and clears never enter it, and
 *      Falcon manages it (twin-plan.ts). The card compares the two as they are.
 *
 * Books made before 2026-12-19 started as a copy of the member's holdings;
 * one that never traded becomes cash at its start value before its build
 * (twin.ts resetBookToCash), one that traded is rebuilt on top of what it
 * holds.
 *
 * Reads the member's holdings straight from public.portfolio_positions and
 * public.portfolio_accounts (the same Postgres), so the website and the
 * engine share one code path. Never logs amounts.
 */

import type { Db } from "./db.ts";
import { ensureBook, getBook } from "./twin.ts";
import { bookFromRow, type Row } from "./rows.ts";
import type { TwinBook, TwinPosition } from "./types.ts";

export type TwinSeed = { positions: TwinPosition[]; cash: number; value: number; currency: "USD" };

type PositionRowLite = { ticker: string | null; kind: string; quantity: number | string | null; avg_cost: number | string | null; price: number | string | null; market_value: number | string | null; currency: string | null; account_currency: string | null };
type AccountRowLite = { cash: number | string | null; currency: string | null };

const STOCK_LIKE = new Set(["stock", "etf", "fund", "adr"]);
const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/**
 * The copy's seed from stored rows: US dollar stock-like positions with a
 * ticker and positive shares, summed per ticker (cost the average paid, null
 * when a part has none); US dollar cash. `value` is cash plus the stored
 * market values (shares x stored price where there is no market value). Pure.
 */
export function seedFromRows(positions: readonly PositionRowLite[], accounts: readonly AccountRowLite[]): TwinSeed {
  const by = new Map<string, { shares: number; paid: number; costKnown: boolean; value: number }>();
  for (const p of positions) {
    const ticker = (p.ticker ?? "").trim().toUpperCase();
    const shares = num(p.quantity);
    const currency = (p.currency ?? p.account_currency ?? "USD").toUpperCase();
    if (!ticker || !STOCK_LIKE.has(p.kind) || shares === null || !(shares > 0) || currency !== "USD") continue;
    const cost = num(p.avg_cost);
    const value = num(p.market_value) ?? (num(p.price) !== null ? shares * num(p.price)! : 0);
    const cur = by.get(ticker) ?? { shares: 0, paid: 0, costKnown: true, value: 0 };
    cur.shares += shares;
    cur.value += value;
    if (cost === null || !(cost > 0)) cur.costKnown = false;
    else cur.paid += cost * shares;
    by.set(ticker, cur);
  }
  const cash = accounts.filter((a) => (a.currency ?? "USD").toUpperCase() === "USD").reduce((s, a) => s + Math.max(0, num(a.cash) ?? 0), 0);
  const list = [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
  return {
    positions: list.map(([ticker, x]) => ({ ticker, shares: x.shares, cost: x.costKnown && x.shares > 0 ? x.paid / x.shares : null })),
    cash,
    value: cash + list.reduce((s, [, x]) => s + x.value, 0),
    currency: "USD",
  };
}

/** The member's stored holdings as a seed (empty when the portfolio tables are missing). */
export async function seedFromPortfolio(db: Db, userId: string): Promise<TwinSeed> {
  try {
    const [p, a] = await Promise.all([
      db.query<PositionRowLite>(
        `select p.ticker, p.kind, p.quantity, p.avg_cost, p.price, p.market_value, p.currency, a.currency as account_currency
         from public.portfolio_positions p left join public.portfolio_accounts a on a.user_id = p.user_id and a.id = p.account_id
         where p.user_id = $1 limit 1000`,
        [userId],
      ),
      db.query<AccountRowLite>("select cash, currency from public.portfolio_accounts where user_id = $1 limit 100", [userId]),
    ]);
    return seedFromRows(p.rows, a.rows);
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") return { positions: [], cash: 0, value: 0, currency: "USD" };
    throw err;
  }
}

/** The book's starting money from the member's holdings: cash equal to their value, no positions (rule 1). Pure. */
export function startingCash(seed: TwinSeed): TwinSeed {
  const value = Math.max(0, seed.value);
  return { positions: [], cash: value, value, currency: seed.currency };
}

/** Sets the book's starting money again from `seed`, only while it is not built and has no trade (rule 2). Null otherwise. */
export async function reseedBook(db: Db, userId: string, seed: TwinSeed): Promise<TwinBook | null> {
  const start = startingCash(seed);
  const r = await db.query<{ r: Row }>(
    `update public.twin_books b set seed = '[]'::jsonb, positions = '[]'::jsonb, cash = $2, start_value = $2, currency = $3, seeded_at = now(), updated_at = now()
     where b.user_id = $1 and b.built_at is null and not exists (select 1 from public.twin_trades t where t.book_id = b.id)
     returning to_jsonb(b) as r`,
    [userId, start.cash, start.currency],
  );
  return r.rows[0] ? bookFromRow(r.rows[0].r) : null;
}

export type TwinSync = { book: TwinBook | null; action: "created" | "reseeded" | "kept" | "skipped" };

/**
 * Keeps the member's book in step with the lifecycle: makes it as cash equal
 * to their portfolio's value when there is none (and it is worth something),
 * sets that money again while it is not built (`reseed`, after a save), and
 * otherwise leaves it alone.
 */
export async function syncTwinBook(db: Db, userId: string, o: { reseed: boolean }): Promise<TwinSync> {
  const existing = await getBook(db, userId);
  if (existing && !o.reseed) return { book: existing, action: "kept" };
  const seed = await seedFromPortfolio(db, userId);
  if (!existing) {
    if (!(seed.value > 0)) return { book: null, action: "skipped" };
    return { book: await ensureBook(db, userId, startingCash(seed)), action: "created" };
  }
  const next = await reseedBook(db, userId, seed);
  return next ? { book: next, action: "reseeded" } : { book: existing, action: "kept" };
}

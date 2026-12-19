/**
 * The Twin's book (twin_books) and its paper fills (twin_trades, insert
 * only, like fund_trades): Falcon's own paper portfolio, started with the
 * same money as a member's. The rules are fixed in code, as the fund's
 * Investment Committee limits were: one build round (Falcon picks its whole
 * portfolio at once, exempt from the trade counts, at most one a day), then
 * at most one decision round per member per day (an event on a name it
 * holds, or the weekly review); at most 3 trades a day and 10 a week; no
 * position over 25% and no sector over 40% of the book; no shorts and no
 * leverage. The database holds the trade counts, the build day and the
 * no-short rule too. Every trade is shown with the paper label (PAPER_LABEL).
 */

import type { Db } from "./db.ts";
import { newId, nyDay } from "./keys.ts";
import { bookFromRow, tradeFromRow, type Row } from "./rows.ts";
import type { TwinBook, TwinPosition, TwinTrade } from "./types.ts";

export const TWIN_LIMITS = {
  roundsPerDay: 1,
  tradesPerDay: 3,
  tradesPerWeek: 10,
  maxPositionPct: 0.25,
  maxSectorPct: 0.4,
  /** The build round's portfolio: this many names at least and at most (plus cash). */
  buildMinNames: 5,
  buildMaxNames: 20,
  shorts: false,
  leverage: false,
} as const;

/** Trades a book may still make on `day` given its trade days (one entry per trade). Pure. */
export function tradesLeft(tradeDays: readonly string[], day: string): number {
  const dayMs = Date.parse(`${day}T00:00:00Z`);
  const today = tradeDays.filter((d) => d === day).length;
  const week = tradeDays.filter((d) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return t <= dayMs && t > dayMs - 7 * 86_400_000;
  }).length;
  return Math.max(0, Math.min(TWIN_LIMITS.tradesPerDay - today, TWIN_LIMITS.tradesPerWeek - week));
}

/** Whether the book still needs its build round (Falcon has not built its own portfolio yet). Pure. */
export function needsBuild(book: Pick<TwinBook, "builtAt">): boolean {
  return book.builtAt === null;
}

/** Whether a build round may run on `day`: the book is active and none ran today (and no decision round either). Pure. */
export function buildAllowed(book: Pick<TwinBook, "status" | "lastBuildDay" | "lastRoundDay">, day: string): boolean {
  return book.status === "active" && book.lastBuildDay !== day && book.lastRoundDay !== day;
}

/** Whether a decision round may run: the book is active, none ran today, and it had an event (or it is the weekly review). Pure. */
export function roundAllowed(book: Pick<TwinBook, "status" | "lastRoundDay">, day: string, holdingsHadEvent: boolean): boolean {
  return book.status === "active" && book.lastRoundDay !== day && holdingsHadEvent;
}

/** Positions after a fill (shares never below zero; cost is the average paid). Pure. */
export function applyFill(positions: readonly TwinPosition[], t: Pick<TwinTrade, "ticker" | "side" | "shares" | "fillPrice">): TwinPosition[] {
  const out = positions.map((p) => ({ ...p }));
  const i = out.findIndex((p) => p.ticker === t.ticker);
  const cur = i >= 0 ? out[i]! : { ticker: t.ticker, shares: 0, cost: null };
  if (t.side === "sell" && t.shares > cur.shares + 1e-9) throw new Error(`sell of ${t.shares} ${t.ticker} is more than the copy holds`);
  const shares = t.side === "buy" ? cur.shares + t.shares : cur.shares - t.shares;
  const cost = t.side === "buy" ? ((cur.cost ?? t.fillPrice) * cur.shares + t.fillPrice * t.shares) / shares : cur.cost;
  const next = { ticker: t.ticker, shares: Math.abs(shares) < 1e-9 ? 0 : shares, cost };
  if (i >= 0) out[i] = next;
  else out.push(next);
  return out.filter((p) => p.shares > 0);
}

/** The member's book, created from their holdings the first time (the copy starts identical). */
export async function ensureBook(db: Db, userId: string, seed: { positions: TwinPosition[]; cash: number; value: number; currency?: string }): Promise<TwinBook> {
  const clean = seed.positions.filter((p) => p.shares > 0).map((p) => ({ ticker: p.ticker.trim().toUpperCase(), shares: p.shares, cost: p.cost }));
  const r = await db.query<{ r: Row }>(
    `insert into public.twin_books (user_id, currency, start_value, seed, cash, positions)
     values ($1, $2, $3, $4::jsonb, $5, $4::jsonb)
     on conflict (user_id) do update set updated_at = public.twin_books.updated_at
     returning to_jsonb(twin_books) as r`,
    [userId, seed.currency ?? "USD", Math.max(0, seed.value), JSON.stringify(clean), seed.cash],
  );
  return bookFromRow(r.rows[0]!.r);
}

export async function getBook(db: Db, userId: string): Promise<TwinBook | null> {
  const r = await db.query<{ r: Row }>("select to_jsonb(b) as r from public.twin_books b where user_id = $1", [userId]);
  return r.rows[0] ? bookFromRow(r.rows[0].r) : null;
}

export type FillInput = Omit<TwinTrade, "id" | "at" | "day" | "notional" | "knownAt" | "userId" | "bookId" | "build"> & { at?: string; build?: boolean };

/**
 * Records one paper fill and updates the book's cached cash and positions,
 * in one statement. The database refuses a 4th trade in a day, an 11th in 7
 * days and a sell beyond what the copy holds.
 */
export async function recordTwinTrade(db: Db, book: TwinBook, f: FillInput): Promise<{ trade: TwinTrade; book: TwinBook }> {
  const at = f.at ?? new Date().toISOString();
  const positions = applyFill(book.positions, f);
  const notional = f.shares * f.fillPrice;
  const cash = book.cash + (f.side === "sell" ? notional : -notional);
  if (cash < -1e-6) throw new Error("the copy has no leverage: not enough cash for this buy");
  const r = await db.query<{ t: Row; b: Row }>(
    `with t as (
       insert into public.twin_trades (id, book_id, user_id, day, at, ticker, side, shares, quote_price, quote_at, quote_source, bid, ask, fill_price, notional, slippage_bps, round_id, doc_id, known_at, build)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $10, $21)
       returning *
     ), b as (
       update public.twin_books set cash = $19, positions = $20::jsonb, updated_at = now()
       where id = $2 and exists (select 1 from t) returning *
     )
     select (select to_jsonb(t) from t) as t, (select to_jsonb(b) from b) as b`,
    [
      newId("tt", Date.parse(at)),
      book.id,
      book.userId,
      nyDay(Date.parse(at)),
      at,
      f.ticker.trim().toUpperCase(),
      f.side,
      f.shares,
      f.quotePrice,
      f.quoteAt,
      f.quoteSource,
      f.bid,
      f.ask,
      f.fillPrice,
      notional,
      f.slippageBps,
      f.roundId,
      f.docId,
      cash,
      JSON.stringify(positions),
      f.build === true,
    ],
  );
  return { trade: tradeFromRow(r.rows[0]!.t), book: bookFromRow(r.rows[0]!.b) };
}

/**
 * Claims the book's build round for `day` (one a day): sets the build day and
 * the round day, only when neither is `day` yet. False when another build or
 * round already ran today.
 */
export async function claimBuild(db: Db, bookId: string, day: string): Promise<boolean> {
  const r = await db.query(
    "update public.twin_books set last_build_day = $2, last_round_day = $2, updated_at = now() where id = $1 and status = 'active' and last_build_day is distinct from $2::date and last_round_day is distinct from $2::date returning id",
    [bookId, day],
  );
  return r.rows.length > 0;
}

/** Marks the book as built (its build round filled). */
export async function markBuilt(db: Db, bookId: string): Promise<void> {
  await db.query("update public.twin_books set built_at = coalesce(built_at, now()), updated_at = now() where id = $1", [bookId]);
}

/**
 * A book made before Falcon built its own portfolios started as a copy of
 * the member's holdings. If it never traded, it becomes cash equal to its
 * start value before its build round (started now). Null when it has a trade.
 */
export async function resetBookToCash(db: Db, bookId: string): Promise<TwinBook | null> {
  const r = await db.query<{ r: Row }>(
    `update public.twin_books b set seed = '[]'::jsonb, positions = '[]'::jsonb, cash = b.start_value, seeded_at = now(), updated_at = now()
     where b.id = $1 and b.built_at is null and not exists (select 1 from public.twin_trades t where t.book_id = b.id)
     returning to_jsonb(b) as r`,
    [bookId],
  );
  return r.rows[0] ? bookFromRow(r.rows[0].r) : null;
}

/** Marks today's decision round as run (one a day). */
export async function markRound(db: Db, bookId: string, day: string): Promise<void> {
  await db.query("update public.twin_books set last_round_day = $2, updated_at = now() where id = $1", [bookId, day]);
}

export async function listTwinTrades(db: Db, userId: string, limit = 50): Promise<TwinTrade[]> {
  const r = await db.query<{ r: Row }>("select to_jsonb(t) as r from public.twin_trades t where user_id = $1 order by at desc limit $2", [userId, Math.max(1, Math.min(500, limit))]);
  return r.rows.map((x) => tradeFromRow(x.r));
}

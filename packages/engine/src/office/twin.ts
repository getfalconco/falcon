/**
 * The Twin's book (twin_books) and its paper fills (twin_trades, insert
 * only, like fund_trades): Falcon Duo, a paper copy of a member's portfolio
 * that Falcon improves in the member's own style (the same kinds of assets,
 * a similar level of risk, their reasons for each stock). Off until the
 * member starts it (`enabled_at`); pause stops its rounds; reset archives the
 * book and starts a new copy. The rules are fixed in code, as the fund's
 * Investment Committee limits were: one first round (Falcon improves the
 * whole copy at once, exempt from the trade counts, at most one a day), then
 * at most one decision round per member per day (an event on a name it
 * holds, or the weekly review); at most 3 trades a day and 10 a week; no
 * position over 25% and no sector over 40% of the book; no shorts and no
 * leverage. The database holds the trade counts, the build day, the no-short
 * rule and no fills while off too. Every trade is shown with the paper label
 * (PAPER_LABEL).
 */

import type { Db } from "./db.ts";
import { newId, nyDay } from "./keys.ts";
import { bookFromRow, tradeFromRow, type Row } from "./rows.ts";
import type { TwinBook, TwinPosition, TwinTrade } from "./types.ts";

/** The default limits (DEFAULT_DUO_CONFIG.limits; the stored settings may change them, see duo-config.ts). */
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

/** Trades a book may still make on `day` given its trade days (one entry per trade), under `limits` (the settings' limits; TWIN_LIMITS by default). Pure. */
export function tradesLeft(tradeDays: readonly string[], day: string, limits: { tradesPerDay: number; tradesPerWeek: number } = TWIN_LIMITS): number {
  const dayMs = Date.parse(`${day}T00:00:00Z`);
  const today = tradeDays.filter((d) => d === day).length;
  const week = tradeDays.filter((d) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return t <= dayMs && t > dayMs - 7 * 86_400_000;
  }).length;
  return Math.max(0, Math.min(limits.tradesPerDay - today, limits.tradesPerWeek - week));
}

/** Whether the book still needs its build round (Falcon has not built its own portfolio yet). Pure. */
export function needsBuild(book: Pick<TwinBook, "builtAt">): boolean {
  return book.builtAt === null;
}

/**
 * Whether Falcon Duo runs for this book: the member started it (enabledAt)
 * and it is neither paused nor archived. Off by default: a book made on a
 * save or by Meet Falcon waits for the member's Start Duo. Pure.
 */
export function duoOn(book: Pick<TwinBook, "status" | "enabledAt">): boolean {
  return book.status === "active" && book.enabledAt !== null;
}

/** What the member sees: off (never started, or no book), on, paused. Pure. */
export function duoState(book: Pick<TwinBook, "status" | "enabledAt"> | null): "off" | "on" | "paused" {
  if (!book || book.status === "archived" || book.enabledAt === null) return "off";
  return book.status === "paused" ? "paused" : "on";
}

/** Whether a build round may run on `day`: Duo is on and none ran today (and no decision round either). Pure. */
export function buildAllowed(book: Pick<TwinBook, "status" | "enabledAt" | "lastBuildDay" | "lastRoundDay">, day: string): boolean {
  return duoOn(book) && book.lastBuildDay !== day && book.lastRoundDay !== day;
}

/** Whether a decision round may run: Duo is on, none ran today, and it had an event (or it is the weekly review). Pure. */
export function roundAllowed(book: Pick<TwinBook, "status" | "enabledAt" | "lastRoundDay">, day: string, holdingsHadEvent: boolean): boolean {
  return duoOn(book) && book.lastRoundDay !== day && holdingsHadEvent;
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

/** Seed positions as stored: positive shares, tickers upper case. Pure. */
export function cleanSeed(positions: readonly TwinPosition[]): TwinPosition[] {
  return positions.filter((p) => p.shares > 0).map((p) => ({ ticker: p.ticker.trim().toUpperCase(), shares: p.shares, cost: p.cost }));
}

/** The member's live book, created from their holdings the first time (the copy starts identical), off until they start Duo. */
export async function ensureBook(db: Db, userId: string, seed: { positions: TwinPosition[]; cash: number; value: number; currency?: string }): Promise<TwinBook> {
  const r = await db.query<{ r: Row }>(
    `insert into public.twin_books (user_id, currency, start_value, seed, seed_cash, cash, positions)
     values ($1, $2, $3, $4::jsonb, $5, $5, $4::jsonb)
     on conflict (user_id) where status <> 'archived' do update set updated_at = public.twin_books.updated_at
     returning to_jsonb(twin_books) as r`,
    [userId, seed.currency ?? "USD", Math.max(0, seed.value), JSON.stringify(cleanSeed(seed.positions)), seed.cash],
  );
  return bookFromRow(r.rows[0]!.r);
}

/** The member's live book (not archived), or null. */
export async function getBook(db: Db, userId: string): Promise<TwinBook | null> {
  const r = await db.query<{ r: Row }>("select to_jsonb(b) as r from public.twin_books b where user_id = $1 and status <> 'archived'", [userId]);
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
    "update public.twin_books set last_build_day = $2, last_round_day = $2, updated_at = now() where id = $1 and status = 'active' and enabled_at is not null and last_build_day is distinct from $2::date and last_round_day is distinct from $2::date returning id",
    [bookId, day],
  );
  return r.rows.length > 0;
}

/** Marks the book as built (its build round filled). */
export async function markBuilt(db: Db, bookId: string): Promise<void> {
  await db.query("update public.twin_books set built_at = coalesce(built_at, now()), updated_at = now() where id = $1", [bookId]);
}

/** Marks today's decision round as run (one a day). */
export async function markRound(db: Db, bookId: string, day: string): Promise<void> {
  await db.query("update public.twin_books set last_round_day = $2, updated_at = now() where id = $1", [bookId, day]);
}

/** The member's paper trades, newest first; with `bookId`, that book's only (a Reset leaves the old book's trades on record). */
export async function listTwinTrades(db: Db, userId: string, limit = 50, bookId: string | null = null): Promise<TwinTrade[]> {
  const r = bookId
    ? await db.query<{ r: Row }>("select to_jsonb(t) as r from public.twin_trades t where user_id = $1 and book_id = $3 order by at desc limit $2", [userId, Math.max(1, Math.min(500, limit)), bookId])
    : await db.query<{ r: Row }>("select to_jsonb(t) as r from public.twin_trades t where user_id = $1 order by at desc limit $2", [userId, Math.max(1, Math.min(500, limit))]);
  return r.rows.map((x) => tradeFromRow(x.r));
}

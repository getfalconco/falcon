/**
 * The Twin's book lifecycle (spec sections 4 and 7F; README "Twin book
 * lifecycle"). Falcon Duo is a paper copy of the member's portfolio that
 * Falcon improves in the member's own style:
 *
 *   1. The book is made the first time a member's portfolio is saved, and
 *      when the Meet Falcon post is written (members who saved before this
 *      existed), as a copy of their US dollar stocks, ETFs and funds with a
 *      ticker and their US dollar cash. Other currencies, options, crypto and
 *      futures do not count. It is off (`enabled_at` null): no build, no
 *      rounds, until the member starts Duo.
 *   2. Until Falcon has built it, every later save copies the portfolio
 *      again, and Start Duo copies it once more at that moment and switches
 *      it on (startDuo).
 *   3. The first round improves the copy in the member's style (twin-build.ts
 *      style rules, handlers/twin.ts); from then on the book is Falcon's: the
 *      member's later buys, sells, imports and clears never enter it.
 *   4. Pause stops its rounds (pauseDuo, resumeDuo); Reset archives the book,
 *      its trades kept as they are, and starts a new copy of the portfolio as
 *      it is now, switched on, for the next build window (resetDuo).
 *
 * Reads the member's holdings straight from public.portfolio_positions and
 * public.portfolio_accounts (the same Postgres), so the website and the
 * engine share one code path. Never logs amounts.
 */

import type { Db } from "./db.ts";
import { callFn } from "./db.ts";
import { cleanSeed, ensureBook, getBook } from "./twin.ts";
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

/** Sets the copy again from `seed`, only while the book is not built and has no trade (rule 2). Null otherwise. */
export async function reseedBook(db: Db, userId: string, seed: TwinSeed): Promise<TwinBook | null> {
  const r = await db.query<{ r: Row }>(
    `update public.twin_books b set seed = $2::jsonb, positions = $2::jsonb, cash = $3, seed_cash = $3, start_value = $4, currency = $5, seeded_at = now(), updated_at = now()
     where b.user_id = $1 and b.status <> 'archived' and b.built_at is null and not exists (select 1 from public.twin_trades t where t.book_id = b.id)
     returning to_jsonb(b) as r`,
    [userId, JSON.stringify(cleanSeed(seed.positions)), seed.cash, Math.max(0, seed.value), seed.currency],
  );
  return r.rows[0] ? bookFromRow(r.rows[0].r) : null;
}

export type TwinSync = { book: TwinBook | null; action: "created" | "reseeded" | "kept" | "skipped" };

/**
 * Keeps the member's book in step with the lifecycle: makes it as a copy of
 * their portfolio when there is none (and it is worth something), off; copies
 * it again while it is not built (`reseed`, after a save); otherwise leaves
 * it alone.
 */
export async function syncTwinBook(db: Db, userId: string, o: { reseed: boolean }): Promise<TwinSync> {
  const existing = await getBook(db, userId);
  if (existing && !o.reseed) return { book: existing, action: "kept" };
  const seed = await seedFromPortfolio(db, userId);
  if (!existing) {
    if (!(seed.value > 0)) return { book: null, action: "skipped" };
    return { book: await ensureBook(db, userId, seed), action: "created" };
  }
  const next = await reseedBook(db, userId, seed);
  return next ? { book: next, action: "reseeded" } : { book: existing, action: "kept" };
}

/* ------------------------------------------------------------------ start, pause, reset */

export type DuoChange = { book: TwinBook | null; ok: boolean; why?: "nothing_to_copy" | "no_book" | "not_paused" | "not_on" };

/**
 * Start Duo: the copy is taken again from the portfolio as it is now (while
 * the book is not built and never traded) and switched on. The first round
 * then runs in the next build window (the scheduler, triggers.ts); nothing
 * is spent here. A paused book is resumed. `nothing_to_copy` when the
 * member holds nothing in US dollars.
 */
export async function startDuo(db: Db, userId: string): Promise<DuoChange> {
  const seed = await seedFromPortfolio(db, userId);
  let book = await getBook(db, userId);
  if (!book) {
    if (!(seed.value > 0)) return { book: null, ok: false, why: "nothing_to_copy" };
    book = await ensureBook(db, userId, seed);
  } else if (seed.value > 0) {
    book = (await reseedBook(db, userId, seed)) ?? book;
  }
  const r = await db.query<{ r: Row }>(
    `update public.twin_books b set enabled_at = coalesce(b.enabled_at, now()), status = 'active', updated_at = now()
     where b.id = $1 and b.status <> 'archived' returning to_jsonb(b) as r`,
    [book.id],
  );
  return r.rows[0] ? { book: bookFromRow(r.rows[0].r), ok: true } : { book, ok: false, why: "no_book" };
}

/** Pause: no build and no rounds until Resume. Only a book that is on. */
export async function pauseDuo(db: Db, userId: string): Promise<DuoChange> {
  const r = await db.query<{ r: Row }>(
    `update public.twin_books b set status = 'paused', updated_at = now()
     where b.user_id = $1 and b.status = 'active' and b.enabled_at is not null returning to_jsonb(b) as r`,
    [userId],
  );
  return r.rows[0] ? { book: bookFromRow(r.rows[0].r), ok: true } : { book: await getBook(db, userId), ok: false, why: "not_on" };
}

/** Resume a paused book. */
export async function resumeDuo(db: Db, userId: string): Promise<DuoChange> {
  const r = await db.query<{ r: Row }>(
    `update public.twin_books b set status = 'active', updated_at = now()
     where b.user_id = $1 and b.status = 'paused' returning to_jsonb(b) as r`,
    [userId],
  );
  return r.rows[0] ? { book: bookFromRow(r.rows[0].r), ok: true } : { book: await getBook(db, userId), ok: false, why: "not_paused" };
}

/**
 * Reset: the live book is archived (its trades stay, never changed) and a
 * new copy of the portfolio as it is now starts, switched on, for the next
 * build window. One database function, so both happen or neither.
 */
export async function resetDuo(db: Db, userId: string): Promise<DuoChange> {
  const seed = await seedFromPortfolio(db, userId);
  if (!(seed.value > 0)) return { book: await getBook(db, userId), ok: false, why: "nothing_to_copy" };
  const row = await callFn<Row>(db, "office_twin_reset", {
    user_id: userId,
    currency: seed.currency,
    start_value: Math.max(0, seed.value),
    seed: cleanSeed(seed.positions),
    seed_cash: seed.cash,
  });
  return row ? { book: bookFromRow(row), ok: true } : { book: null, ok: false, why: "no_book" };
}

/** Not now on the Activate popup: remembered on the book (the popup stays away for DUO_PROMPT_QUIET_DAYS). */
export async function hideDuoPrompt(db: Db, userId: string): Promise<void> {
  await db.query("update public.twin_books set prompt_hidden_at = now(), updated_at = now() where user_id = $1 and status <> 'archived'", [userId]);
}

/** Days the Activate popup stays away after Not now. */
export const DUO_PROMPT_QUIET_DAYS = 7;

/** Whether the Activate popup may show: Duo is off and Not now was not chosen in the last DUO_PROMPT_QUIET_DAYS. Pure. */
export function duoPromptDue(book: Pick<TwinBook, "status" | "enabledAt" | "promptHiddenAt"> | null, nowMs: number): boolean {
  if (book && book.enabledAt !== null && book.status !== "archived") return false;
  const hidden = book?.promptHiddenAt ? Date.parse(book.promptHiddenAt) : null;
  return hidden === null || nowMs - hidden >= DUO_PROMPT_QUIET_DAYS * 86_400_000;
}

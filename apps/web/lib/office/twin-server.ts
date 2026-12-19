/**
 * The Twin (Falcon Duo) on the website (server only): keeping a member's
 * book in step with its lifecycle (packages/engine/src/office/twin-book.ts:
 * a paper copy of their portfolio, off until they start it), its state and
 * the member's Start, Pause, Resume, Reset and Not now (duoView, duoAction,
 * /api/today/duo), and Falcon Duo's side of the Falcon vs Yours card once
 * it has traded
 * (lib/workspace/twin.ts FalconAnswer), served with the member's history by
 * /api/portfolio/equity?twin=1. Every figure from code at live prices; the
 * browser gets values and weights, never the copy's quantities. Reads the
 * member's own rows by their verified id only.
 */

import { getBook, listTwinTrades, officeDb, type TwinBook, type TwinTrade } from "./server";
import { duoPromptDue, hideDuoPrompt, pauseDuo, resetDuo, resumeDuo, seedFromPortfolio, startDuo, syncTwinBook } from "../../../../packages/engine/src/office/twin-book.ts";
import { duoState } from "../../../../packages/engine/src/office/twin.ts";
import { quoteSymbol } from "../portfolio-holdings";
import { liveQuotes } from "../portfolio-prices";
import { downsample, seriesSymbol, snapshotPoints, type HoldingsSnapshot, type PriceSeries } from "../workspace/equity";
import { falconFigures, twinSeedCash, twinSnapshots, twinTradeViews, type FalconAnswer, type TwinBookHistory } from "../workspace/twin";

/**
 * After a save (`reseed`: the starting money follows the member's value
 * until Falcon builds the book) or when Meet Falcon is written (made if
 * missing, else kept). Never
 * throws; logs an error code only.
 */
export async function syncMemberTwin(userId: string, reseed: boolean): Promise<void> {
  const db = officeDb();
  if (!db) return;
  try {
    await syncTwinBook(db, userId, { reseed });
  } catch (err) {
    console.error("[office twin] sync failed", (err as { code?: string }).code ?? "exception");
  }
}

/** What Today needs about Falcon Duo: off, on or paused (`none`: nothing in US dollars to copy), whether the Activate popup may show, and whether Falcon has made its first changes. */
export type DuoView = { state: "none" | "off" | "on" | "paused"; prompt: boolean; built: boolean };

/** The member's Falcon Duo as Today shows it. Null on a server without the office's database. */
export async function duoView(userId: string, nowMs = Date.now()): Promise<DuoView | null> {
  const db = officeDb();
  if (!db) return null;
  const book = await getBook(db, userId);
  if (!book) {
    const seed = await seedFromPortfolio(db, userId);
    return seed.value > 0 ? { state: "off", prompt: duoPromptDue(null, nowMs), built: false } : { state: "none", prompt: false, built: false };
  }
  return { state: duoState(book), prompt: duoPromptDue(book, nowMs), built: book.builtAt !== null };
}

export type DuoAction = "start" | "pause" | "resume" | "reset" | "later";

/** The member's choice, then their Falcon Duo as Today shows it. `nothing_to_copy` when there is nothing in US dollars to start from. */
export async function duoAction(userId: string, action: DuoAction, nowMs = Date.now()): Promise<{ view: DuoView; ok: boolean; why?: string } | null> {
  const db = officeDb();
  if (!db) return null;
  let ok = true;
  let why: string | undefined;
  if (action === "later") {
    // Not now on a member with no book yet: the copy is made (off) so the choice has a place to live.
    if (!(await getBook(db, userId))) await syncTwinBook(db, userId, { reseed: false });
    await hideDuoPrompt(db, userId);
  } else {
    const r = action === "start" ? await startDuo(db, userId) : action === "pause" ? await pauseDuo(db, userId) : action === "resume" ? await resumeDuo(db, userId) : await resetDuo(db, userId);
    ok = r.ok;
    why = r.why;
  }
  const view = await duoView(userId, nowMs);
  return view ? { view, ok, ...(why ? { why } : {}) } : null;
}

/** The copy as the card's history reads it, with each seed position's cost. */
export type TwinForCard = TwinBookHistory & { seedCost: { ticker: string; shares: number; cost: number | null }[] };

function forCard(book: TwinBook, trades: readonly TwinTrade[]): TwinForCard {
  return {
    seededAt: Date.parse(book.seededAt),
    currency: book.currency,
    seed: book.seed.map((p) => ({ ticker: p.ticker, shares: p.shares })),
    seedCost: book.seed.map((p) => ({ ticker: p.ticker, shares: p.shares, cost: p.cost })),
    cash: book.cash,
    trades: trades.map((t) => ({ at: Date.parse(t.at), ticker: t.ticker, side: t.side, shares: t.shares, fillPrice: t.fillPrice })),
  };
}

/** The member's copy and its paper fills; null without a book, without a trade (the card shows the copy), or on any error. */
export async function memberTwin(userId: string): Promise<TwinForCard | null> {
  const db = officeDb();
  if (!db) return null;
  try {
    const book = await getBook(db, userId);
    if (!book) return null;
    const trades = await listTwinTrades(db, userId, 500, book.id);
    return trades.length ? forCard(book, trades) : null;
  } catch (err) {
    console.error("[office twin] read failed", (err as { code?: string }).code ?? "exception");
    return null;
  }
}

/** The tickers the copy has held, for the price series. */
export function twinSymbols(t: TwinForCard): string[] {
  return [...new Set([...t.seed.map((p) => p.ticker), ...t.trades.map((x) => x.ticker)])];
}

/**
 * Development only (`twin=fixture` with a fixture portfolio): a copy seeded
 * from the fixture's first snapshot that trimmed its largest stock by a
 * third a day later, filled at that moment's price less 5 bps. In memory.
 */
export function fixtureTwin(snapshots: readonly HoldingsSnapshot[], series: Readonly<Record<string, PriceSeries>>, nowMs: number): TwinForCard | null {
  const first = snapshots[0];
  if (!first) return null;
  const seed = first.positions.filter((p) => p.ticker && p.currency === "USD" && p.quantity > 0 && ["stock", "etf", "fund", "adr"].includes(p.kind)).map((p) => ({ ticker: p.ticker!, shares: p.quantity, cost: null }));
  if (!seed.length) return null;
  const priceAt = (ticker: string, t: number) => {
    const s = series[ticker];
    if (!s?.t.length) return null;
    let c: number | null = null;
    for (let i = 0; i < s.t.length && s.t[i]! <= t; i++) c = s.c[i]!;
    return c;
  };
  const at = Math.min(first.at + 86_400_000, nowMs - 3_600_000);
  const sized = seed.map((p) => ({ ...p, price: priceAt(p.ticker, at) })).filter((p) => p.price !== null);
  const pick = sized.find((p) => p.ticker === "MP") ?? sized.sort((a, b) => b.shares * b.price! - a.shares * a.price!)[0];
  if (!pick) return null;
  const shares = Math.floor((pick.shares / 3) * 1e4) / 1e4;
  const fillPrice = pick.price! * (1 - 0.0005);
  const cash = first.cash.filter((c) => c.currency === "USD").reduce((s, c) => s + c.cash, 0) + shares * fillPrice;
  return { seededAt: first.at, currency: "USD", seed, seedCost: seed, cash, trades: [{ at, ticker: pick.ticker, side: "sell", shares, fillPrice }] };
}

/**
 * Falcon's side for the card: its history over the equity answer's range
 * (the member's snapshots before the copy started, then the copy's, its
 * trades as rebalances), its value, the day's move, its weights and its
 * return against its seed at cost, at live prices. Null when a position has
 * no price.
 */
export async function falconAnswer(x: {
  twin: TwinForCard;
  member: readonly HoldingsSnapshot[];
  series: Readonly<Record<string, PriceSeries>>;
  from: number;
  nowMs: number;
  currency: string;
  fromPrevious: boolean;
}): Promise<FalconAnswer | null> {
  const snaps = twinSnapshots(x.member, x.twin);
  const last = snaps[snaps.length - 1]!;
  const positions = last.positions.map((p) => ({ ticker: p.ticker!, shares: p.quantity }));
  const cash = last.cash.reduce((s, c) => s + c.cash, 0);
  const symbols = positions.map((p) => quoteSymbol({ kind: "stock", symbol: p.ticker, ticker: p.ticker, currency: null })!);
  const quotes = await liveQuotes(symbols, new Set(symbols));
  const byTicker = new Map(positions.flatMap((p, i) => (quotes[symbols[i]!] ? [[p.ticker, { price: quotes[symbols[i]!]!.price, change: quotes[symbols[i]!]!.change }] as const] : [])));
  const figures = falconFigures(positions, cash, byTicker, x.twin.seedCost, twinSeedCash(x.twin));
  if (!figures) return null;
  const built = snapshotPoints({ snapshots: snaps, series: x.series, from: x.from, nowMs: x.nowMs, currency: x.currency, fromPrevious: x.fromPrevious, continues: (s) => s.source === "twin_trade" });
  return {
    currency: x.twin.currency,
    seededAt: x.twin.seededAt,
    ...figures,
    trades: twinTradeViews(x.twin),
    points: downsample(built.points, 400, (p) => p.r ?? p.v),
  };
}

/** The series symbols Falcon's history needs beyond the member's. */
export function falconSeriesSymbols(t: TwinForCard): string[] {
  return twinSymbols(t).flatMap((ticker) => {
    const s = seriesSymbol({ kind: "stock", symbol: ticker, ticker, currency: t.currency });
    return s ? [s] : [];
  });
}

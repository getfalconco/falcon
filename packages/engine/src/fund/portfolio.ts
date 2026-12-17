/**
 * The fund's current book, rebuilt from the trade record every time (the
 * trades are the book of record), with prices from live quotes or, when a
 * quote is missing, the latest stored close. Also inception and limits.
 */

import { BENCHMARK, DEFAULT_LIMITS, DEFAULT_CAPITAL, rulesApplied } from "./config.ts";
import { newId, type FundCtx } from "./context.ts";
import { lastReadableBarDate, type Bar } from "./data.ts";
import { bookTrades, navPoint, openPositions, valuation, type Book, type Position, type Quote } from "./paper.ts";
import { averageDollarVolume, dailyVol, type Holding, type TickerRisk } from "./risk.ts";
import { nyDay } from "./schedule.ts";
import { etfOfTicker, sectorOfTicker } from "./sectors.ts";
import { addDays } from "../study/abnormal.ts";
import type { FundState, Limits, NavPoint, PricePoint } from "./types.ts";

export type Snapshot = {
  state: FundState;
  capital: number;
  book: Book;
  positions: Position[];
  prices: Record<string, PricePoint>;
  nav: number;
  cash: number;
  limits: Limits;
  lastClose: NavPoint | null;
  /** Return since the last close point (null before the first close). */
  dayReturn: number | null;
  holdings: Holding[];
};

export function limitsOf(state: FundState): Limits {
  // The experiment rules win over any stored limit (the Committee set 5% / 25% shorts / 25% / 2% on day 1, before they were wired in).
  return rulesApplied(state.limits ?? { ...DEFAULT_LIMITS, setAt: state.inceptionAt ?? "", setBy: "default" });
}

/** Starts the fund once: capital, inception time, SPY at inception, the inception NAV point and default limits. */
export async function ensureInception(ctx: FundCtx): Promise<FundState> {
  const state = await ctx.store.state();
  if (state.inceptionDay) return state;
  const at = ctx.now();
  const spy = (await ctx.data.quotes([BENCHMARK.symbol])).get(BENCHMARK.symbol);
  if (!spy) throw new Error("cannot start the fund without a SPY quote");
  const capital = ctx.capital > 0 ? ctx.capital : DEFAULT_CAPITAL;
  const limits: Limits = { ...DEFAULT_LIMITS, setAt: at.toISOString(), setBy: "default" };
  const next = await ctx.store.setState({ inceptionDay: nyDay(at.getTime()), inceptionAt: at.toISOString(), capital, inceptionSpy: spy.price, inceptionSpyAt: spy.at, limits });
  const point = navPoint({ day: nyDay(at.getTime()), at: at.toISOString(), capital, book: bookTrades(capital, []), prices: {}, spy: { price: spy.price, at: spy.at }, inceptionSpy: spy.price, previous: null, kind: "inception" });
  await ctx.store.put("navs", { ...point, id: `nav_${point.day}_inception` });
  ctx.log(`fund started: $${capital.toLocaleString("en-US")} paper capital, SPY ${spy.price} at ${spy.at}`);
  return next;
}

/** Last stored close per ticker (split-adjusted), for valuation when a quote is missing. */
export async function lastCloses(ctx: FundCtx, tickers: readonly string[], asOf: string): Promise<Map<string, { price: number; date: string }>> {
  const last = lastReadableBarDate(asOf);
  const bars = await ctx.data.bars(tickers, addDays(last, -14), last, asOf);
  const out = new Map<string, { price: number; date: string }>();
  for (const [t, list] of bars) {
    const b = list[list.length - 1];
    if (b) out.set(t, { price: b.close, date: b.date });
  }
  return out;
}

/** Prices for tickers: live quotes when `live`, else (or when a quote is missing) the last stored close. */
export async function pricesFor(ctx: FundCtx, tickers: readonly string[], asOf: string, quotes: ReadonlyMap<string, Quote> | null): Promise<Record<string, PricePoint>> {
  const out: Record<string, PricePoint> = {};
  const need: string[] = [];
  for (const t of tickers) {
    const q = quotes?.get(t);
    if (q && Date.parse(q.at) <= Date.parse(asOf) + 60_000) out[t] = { price: q.price, at: q.at, source: q.source };
    else need.push(t);
  }
  if (need.length) {
    const closes = await lastCloses(ctx, need, asOf);
    for (const t of need) {
      const c = closes.get(t);
      if (c) out[t] = { price: c.price, at: `${c.date}T21:00:00.000Z`, source: "stored daily close (prices_daily)" };
    }
  }
  return out;
}

/** The book now. `quotes` null values the book at stored closes only (no network). */
export async function snapshot(ctx: FundCtx, asOf: string, quotes: ReadonlyMap<string, Quote> | null): Promise<Snapshot> {
  const state = await ctx.store.state();
  const capital = state.capital ?? ctx.capital;
  const trades = (await ctx.store.list("trades")).filter((t) => t.at <= asOf);
  const book = bookTrades(capital, trades);
  const positions = openPositions(book);
  const prices = await pricesFor(ctx, positions.map((p) => p.ticker), asOf, quotes);
  const v = valuation(book, new Map(Object.entries(prices).map(([k, p]) => [k, p.price])));
  const navs = (await ctx.store.list("navs")).filter((n) => n.at <= asOf);
  const lastClose = [...navs].reverse().find((n) => n.kind === "close" || n.kind === "inception") ?? null;
  const holdings: Holding[] = positions.map((p) => ({ ticker: p.ticker, shares: p.shares, price: prices[p.ticker]?.price ?? p.avgCost, sector: sectorOfTicker(p.ticker) }));
  return { state, capital, book, positions, prices, nav: v.nav, cash: v.cash, limits: limitsOf(state), lastClose, dayReturn: lastClose ? v.nav / lastClose.nav - 1 : null, holdings };
}

/** Risk inputs per ticker from stored bars (20-day dollar volume, 60-session volatility) and a price. */
export async function riskInfo(ctx: FundCtx, tickers: readonly string[], asOf: string, prices: Record<string, PricePoint>): Promise<Map<string, TickerRisk & { bars: Bar[] }>> {
  const last = lastReadableBarDate(asOf);
  const bars = await ctx.data.bars(tickers, addDays(last, -130), last, asOf);
  const out = new Map<string, TickerRisk & { bars: Bar[] }>();
  for (const t of tickers) {
    const b = bars.get(t) ?? [];
    const price = prices[t]?.price ?? b[b.length - 1]?.close ?? 0;
    out.set(t, { ticker: t, price, sector: sectorOfTicker(t), adv20: averageDollarVolume(b), vol: dailyVol(b.map((x) => x.close)), bars: b });
  }
  return out;
}

export function sectorEtf(ticker: string): string {
  return etfOfTicker(ticker);
}

export function navId(day: string, kind: NavPoint["kind"]): string {
  return kind === "close" ? `nav_${day}_close` : `nav_${day}_${kind}`;
}

export { newId };

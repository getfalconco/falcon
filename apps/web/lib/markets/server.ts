/**
 * The Markets page's reads from Yahoo Finance (lib/desk/tools/yahoo.ts), the
 * same stand-in source as the Dashboard's market strip until a licensed
 * provider takes its place. Index prices outside the US are delayed about 15
 * minutes; the chart says so.
 */

import { yahooChartLive, yahooQuotes, yahooScreener, type YahooQuote } from "@/lib/desk/tools/yahoo";
import { MARKETS, MARKET_IDS, RANGE_QUERY, type ChartRange, type MarketId } from "./exchanges";
import type { Candle, ChartData, IndexQuote, Mover, MoverTab, OverviewData, SectorTile } from "./types";

const TIMEOUT_MS = 6_000;
const fin = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/* ------------------------------------------------------------------ chart */

export async function loadChart(market: MarketId, range: ChartRange): Promise<ChartData> {
  const q = RANGE_QUERY[range];
  const r = await yahooChartLive(MARKETS[market].yahoo, q.range, q.interval, AbortSignal.timeout(TIMEOUT_MS));
  if (!r) throw new Error(`No chart for ${market}`);
  const gmtoffset = fin(r.meta.gmtoffset) ?? 0;
  const ts = r.timestamp ?? [];
  const k = r.indicators?.quote?.[0] ?? {};
  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const open = fin(k.open?.[i]);
    const high = fin(k.high?.[i]);
    const low = fin(k.low?.[i]);
    const close = fin(k.close?.[i]);
    if (open === null || high === null || low === null || close === null) continue;
    // Daily and weekly candles carry the session's open time; the date is what matters, so they stay on UTC midnight + offset.
    const time = ts[i]! + gmtoffset;
    if (candles.length && candles[candles.length - 1]!.time >= time) continue;
    candles.push({ time, open, high, low, close, volume: Math.max(0, fin(k.volume?.[i]) ?? 0) });
  }
  return {
    market,
    range,
    candles,
    gmtoffset,
    at: Date.now(),
    note: MARKETS[market].us ? "Yahoo Finance · may lag a few minutes" : "Yahoo Finance · delayed up to 15 min",
  };
}

/* ------------------------------------------------------------------ overview */

/** The 11 S&P 500 sectors by their SPDR funds, with each sector's rough index weight (sets the tile size). */
export const SECTORS: ReadonlyArray<Omit<SectorTile, "changePct">> = [
  { symbol: "XLK", name: "Technology", weight: 32 },
  { symbol: "XLF", name: "Financials", weight: 13 },
  { symbol: "XLY", name: "Cons. Discr.", weight: 10 },
  { symbol: "XLC", name: "Comm. Services", weight: 9 },
  { symbol: "XLV", name: "Health Care", weight: 9 },
  { symbol: "XLI", name: "Industrials", weight: 8 },
  { symbol: "XLP", name: "Staples", weight: 5 },
  { symbol: "XLE", name: "Energy", weight: 3 },
  { symbol: "XLU", name: "Utilities", weight: 2.5 },
  { symbol: "XLRE", name: "Real Estate", weight: 2 },
  { symbol: "XLB", name: "Materials", weight: 2 },
];

const MOVERS_SHOWN = 8;
const MIN_VOLUME = 500_000;

function indexQuote(row: YahooQuote | undefined): IndexQuote | null {
  if (!row) return null;
  const price = fin(row.regularMarketPrice);
  if (price === null) return null;
  const sec = fin(row.regularMarketTime);
  return { price, change: fin(row.regularMarketChange), changePct: fin(row.regularMarketChangePercent), time: sec === null ? null : sec * 1000 };
}

function mover(row: YahooQuote): Mover | null {
  const price = fin(row.regularMarketPrice);
  const ticker = typeof row.symbol === "string" ? row.symbol : null;
  if (price === null || !ticker) return null;
  const volume = fin(row.regularMarketVolume);
  const avg = fin(row.averageDailyVolume3Month);
  const name = typeof row.shortName === "string" ? row.shortName : typeof row.longName === "string" ? row.longName : null;
  return {
    ticker,
    name,
    price,
    change: fin(row.regularMarketChange),
    changePct: fin(row.regularMarketChangePercent),
    volume,
    relVolume: volume !== null && avg ? volume / avg : null,
  };
}

async function loadMovers(signal: AbortSignal): Promise<Record<MoverTab, Mover[]> | null> {
  const [up, down, active] = await Promise.allSettled([yahooScreener("day_gainers", 25, signal), yahooScreener("day_losers", 25, signal), yahooScreener("most_actives", 50, signal)]);
  // Thinly traded share classes (32k shares on the day) jump on a handful of trades; they are not what moved the market.
  const rows = (r: PromiseSettledResult<YahooQuote[]>) =>
    r.status === "fulfilled" ? r.value.map(mover).filter((m): m is Mover => m !== null && (m.volume ?? 0) >= MIN_VOLUME) : [];
  const gainers = rows(up).sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0)).slice(0, MOVERS_SHOWN);
  const losers = rows(down).sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0)).slice(0, MOVERS_SHOWN);
  // Unusual volume: the most traded names ranked by how far today's volume runs over their usual day.
  const unusual = rows(active)
    .filter((m) => m.relVolume !== null && m.relVolume >= 1.5)
    .sort((a, b) => (b.relVolume ?? 0) - (a.relVolume ?? 0))
    .slice(0, MOVERS_SHOWN);
  if (!gainers.length && !losers.length && !unusual.length) return null;
  return { gainers, losers, unusual };
}

export async function loadOverview(): Promise<OverviewData> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const indexSymbols = MARKET_IDS.map((id) => MARKETS[id].yahoo);
  const [quotes, movers] = await Promise.all([yahooQuotes([...indexSymbols, ...SECTORS.map((s) => s.symbol)], signal), loadMovers(signal).catch(() => null)]);
  const bySymbol = new Map(quotes.map((q) => [String(q.symbol).toUpperCase(), q]));
  const out: OverviewData["quotes"] = {};
  for (const id of MARKET_IDS) out[id] = indexQuote(bySymbol.get(MARKETS[id].yahoo.toUpperCase()));
  const sectors = SECTORS.map((s) => ({ ...s, changePct: fin(bySymbol.get(s.symbol)?.regularMarketChangePercent) }));
  return { at: Date.now(), quotes: out, sectors: sectors.some((s) => s.changePct !== null) ? sectors : null, movers };
}

/* ------------------------------------------------------------------ exchanges */

/** Each ticker's Yahoo exchange code ("NMS", "NYQ", "IST"), null when Yahoo has no row for it. */
export async function loadExchanges(tickers: readonly string[]): Promise<Record<string, string | null>> {
  const rows = tickers.length ? await yahooQuotes(tickers, AbortSignal.timeout(TIMEOUT_MS)) : [];
  const out: Record<string, string | null> = Object.fromEntries(tickers.map((t) => [t, null]));
  for (const r of rows) {
    const sym = String(r.symbol).toUpperCase();
    if (sym in out && typeof r.exchange === "string") out[sym] = r.exchange;
  }
  return out;
}

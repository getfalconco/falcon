/**
 * What the Markets page's routes answer (app/api/markets/*), shared by the
 * server (./server.ts) and the page's data layer (./feed.ts). A real-time
 * provider later answers in these same shapes.
 */

import type { ChartRange, MarketId } from "./exchanges";

/** One candle. `time` is epoch seconds shifted to the exchange's wall clock, so the chart's axis reads local time. */
export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };

/** GET /api/markets/chart?market=SPX&range=1D */
export type ChartData = {
  market: MarketId;
  range: ChartRange;
  candles: Candle[];
  /** The exchange's offset from UTC in seconds (what `time` was shifted by). */
  gmtoffset: number;
  /** When the server read it, epoch ms. */
  at: number;
  /** The source's own delay note ("Delayed up to 15 min"). */
  note: string;
  /** Yahoo failed and this is the last good answer. */
  stale?: boolean;
  error?: string;
};

export type IndexQuote = { price: number; change: number | null; changePct: number | null; time: number | null };

export type SectorTile = { symbol: string; name: string; weight: number; changePct: number | null };

export type Mover = {
  ticker: string;
  name: string | null;
  price: number;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  /** Today's volume over the 3-month daily average. */
  relVolume: number | null;
};

export type MoverTab = "gainers" | "losers" | "unusual";

/** GET /api/markets/overview: the world strip, and the US-only sections (null when Yahoo had none). */
export type OverviewData = {
  at: number;
  quotes: Partial<Record<MarketId, IndexQuote | null>>;
  sectors: SectorTile[] | null;
  movers: Record<MoverTab, Mover[]> | null;
  stale?: boolean;
  error?: string;
};

/** GET /api/markets/exchanges?tickers=AAPL,THYAO.IS -> each ticker's Yahoo exchange code (null when unknown). */
export type ExchangesData = { exchanges: Record<string, string | null> };

/**
 * Demo content for the Markets page, for the parts no source feeds yet. The
 * page labels every section that reads from here "Demo".
 *
 *   - What's moving: Falcon's AI brief (needs a summarizer over news_items).
 *   - Top movers' "Why" column (needs the same summarizer per ticker).
 *   - The chart's news dots: real candles (the biggest moves in view), demo text.
 *   - The chart's buy points: brokers do not give purchase dates yet.
 *   - This week, when the calendar store cannot be read (local dev without DATABASE_URL).
 *
 * Shapes match what a real source would return, so each can be swapped for
 * an API call without touching the components.
 */

import { MARKETS, type MarketId } from "./exchanges";
import type { Candle } from "./types";

/* ------------------------------------------------------------------ What's moving */

export type BriefSource = { label: string; url: string };

export type BriefItem = {
  id: string;
  text: string;
  /** The tickers the story is about; one in the member's portfolio puts it first, tagged "In your portfolio". */
  tickers: string[];
  /** The market it is about, or "global" for cross-market news. */
  market: MarketId | "global";
  sources: BriefSource[];
};

export type Brief = { label: string; items: BriefItem[] };

export const BRIEF: Brief = {
  label: "Falcon brief · 6:30 AM ET",
  items: [
    {
      id: "chips-capex",
      text: "Chip stocks lead futures higher after a major cloud provider raised its AI capex guidance overnight.",
      tickers: ["NVDA", "AVGO", "AMD"],
      market: "IXIC",
      sources: [
        { label: "8-K filing", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K" },
        { label: "Earnings call", url: "https://www.nasdaq.com/market-activity/earnings" },
      ],
    },
    {
      id: "memory-pricing",
      text: "Memory prices keep rising into Micron's report tonight; analysts expect another raised outlook.",
      tickers: ["MU"],
      market: "IXIC",
      sources: [{ label: "Earnings preview", url: "https://www.nasdaq.com/market-activity/stocks/mu/earnings" }],
    },
    {
      id: "yields-pce",
      text: "Treasury yields edge up ahead of Tuesday's PCE inflation print; rate-cut odds for January slip.",
      tickers: [],
      market: "SPX",
      sources: [{ label: "Fed statement", url: "https://www.federalreserve.gov/newsevents/pressreleases.htm" }],
    },
    {
      id: "oil-supply",
      text: "Oil rises 1.4% on supply cuts; refiners and oilfield services firm up in pre-market.",
      tickers: ["XOM", "CVX", "HAL"],
      market: "SPX",
      sources: [{ label: "EIA report", url: "https://www.eia.gov/petroleum/supply/weekly/" }],
    },
    {
      id: "retail-holiday",
      text: "Retail names slip after a holiday-sales update came in below expectations.",
      tickers: ["TGT", "WMT"],
      market: "SPX",
      sources: [{ label: "Press release", url: "https://nrf.com/media-center/press-releases" }],
    },
    {
      id: "bist-banks",
      text: "Turkish banks lead BIST 100 higher as the central bank signals a slower pace of rate cuts.",
      tickers: ["AKBNK.IS", "GARAN.IS"],
      market: "XU100",
      sources: [{ label: "CBRT decision", url: "https://www.tcmb.gov.tr/wps/wcm/connect/EN/TCMB+EN/Main+Menu/Announcements/Press+Releases" }],
    },
    {
      id: "thy-traffic",
      text: "Turkish Airlines rises on record November passenger traffic.",
      tickers: ["THYAO.IS"],
      market: "XU100",
      sources: [{ label: "KAP disclosure", url: "https://www.kap.org.tr/en/" }],
    },
    {
      id: "dax-autos",
      text: "German automakers lift the DAX after the EU delayed new tariffs on Chinese EV parts.",
      tickers: ["VOW3.DE", "BMW.DE"],
      market: "GDAXI",
      sources: [{ label: "EU statement", url: "https://ec.europa.eu/commission/presscorner/home/en" }],
    },
    {
      id: "china-stimulus",
      text: "China signals more stimulus for 2027; Asian markets and copper rise overnight.",
      tickers: [],
      market: "global",
      sources: [{ label: "Xinhua", url: "https://english.news.cn/" }],
    },
  ],
};

/** The brief's order: the member's holdings first (tagged), then the main market's news, then the rest of the world; 5 at most. */
export function orderBrief(items: readonly BriefItem[], main: MarketId, held: ReadonlySet<string>, max = 5): Array<BriefItem & { yours: string | null }> {
  // The three US indices share one market's news: a Nasdaq investor still wants the S&P's.
  const home = (m: MarketId | "global") => m === main || (m !== "global" && MARKETS[m].us && MARKETS[main].us);
  const rank = (i: BriefItem) => (i.tickers.some((t) => held.has(t)) ? 0 : home(i.market) ? 1 : i.market === "global" ? 2 : 3);
  return items
    .map((i, n) => ({ i, n, r: rank(i) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.n - b.n)
    .slice(0, max)
    .map(({ i }) => ({ ...i, yours: i.tickers.find((t) => held.has(t)) ?? null }));
}

/* ------------------------------------------------------------------ Top movers' Why */

const WHY: Record<string, string> = {
  NVDA: "Customer raised AI spending guidance; read-through to GPU demand.",
  MU: "Memory pricing up ahead of tonight's earnings.",
  HAL: "Oil rally lifts oilfield services.",
  AVGO: "Custom-chip supplier to the same cloud provider.",
  LLY: "Positive trial readout for next-gen GLP-1 pill.",
  TSLA: "Delivery estimates trimmed by two brokers.",
  AMD: "Seen losing share as the cloud order goes to custom chips.",
  NKE: "Inventory worries ahead of Tuesday's report.",
};

/** Falcon's one-line reason for a move, null when it has none for this ticker yet. */
export function whyFor(ticker: string): string | null {
  return WHY[ticker] ?? null;
}

/* ------------------------------------------------------------------ chart news dots */

export type NewsDot = { time: number; up: boolean; title: string; why: string };

const DOT_TEXT: Array<{ up: string; down: string }> = [
  {
    up: "Buyers stepped in after a cooler-than-expected inflation reading pulled yields lower.",
    down: "A hotter inflation reading pushed yields up and pulled rate-cut bets back.",
  },
  {
    up: "Big tech rallied after a bellwether raised its outlook on AI demand.",
    down: "A chip export rule tightened overnight; semiconductors led the decline.",
  },
  {
    up: "Oil fell and eased cost worries; cyclicals led the move higher.",
    down: "Geopolitical headlines lifted oil and sent investors into bonds.",
  },
];

/**
 * Up to three dots on the candles that moved most in view (real prices), each
 * with a demo explanation of the move. Empty with fewer than 10 candles.
 */
export function newsDots(candles: readonly Candle[]): NewsDot[] {
  if (candles.length < 10) return [];
  const moves = candles.slice(1).map((c, i) => ({ c, move: (c.close - candles[i]!.close) / candles[i]!.close }));
  const picked = [...moves].sort((a, b) => Math.abs(b.move) - Math.abs(a.move)).slice(0, 3).sort((a, b) => a.c.time - b.c.time);
  return picked.map(({ c, move }, n) => {
    const up = move >= 0;
    const t = DOT_TEXT[n % DOT_TEXT.length]!;
    return { time: c.time, up, title: `${up ? "+" : ""}${(move * 100).toFixed(2)}% on this candle`, why: up ? t.up : t.down };
  });
}

/* ------------------------------------------------------------------ chart buy points */

export type BuyPoint = { time: number; ticker: string };

/**
 * Demo buy points: one per ticker the member holds on this market, spread over
 * the candles in view; two sample names when they have no portfolio at all
 * (`sample`), none when their holdings are elsewhere. Deterministic, so they
 * do not jump on each poll.
 */
export function demoBuyPoints(candles: readonly Candle[], tickers: readonly string[], sample: boolean): BuyPoint[] {
  if (candles.length < 10) return [];
  const names = (tickers.length ? tickers : sample ? ["AAPL", "MSFT"] : []).slice(0, 4);
  return names.map((ticker, i) => {
    let h = 0;
    for (const ch of ticker) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const at = Math.floor(candles.length * (0.15 + 0.7 * (((h % 97) / 97 + i * 0.23) % 1)));
    return { time: candles[Math.min(candles.length - 1, at)]!.time, ticker };
  });
}

/* ------------------------------------------------------------------ This week */

export type WeekRow = {
  id: string;
  /** New York date. */
  date: string;
  kind: "earnings" | "macro" | "closed" | "early";
  text: string;
  tickers: string[];
  time: string | null;
  high: boolean;
  url: string | null;
};

/** The week of Dec 21, 2026, for when the calendar store is out of reach. */
export const WEEK_FIXTURE: WeekRow[] = [
  { id: "e-mu", date: "2026-12-21", kind: "earnings", text: "Earnings", tickers: ["MU"], time: "after close", high: false, url: null },
  { id: "m-pce", date: "2026-12-22", kind: "macro", text: "PCE inflation", tickers: [], time: "8:30 AM ET", high: true, url: "https://www.bea.gov/data/personal-consumption-expenditures-price-index" },
  { id: "e-nke", date: "2026-12-22", kind: "earnings", text: "Earnings", tickers: ["NKE", "FDX"], time: null, high: false, url: null },
  { id: "m-claims", date: "2026-12-23", kind: "macro", text: "Jobless claims", tickers: [], time: "8:30 AM ET", high: false, url: "https://www.dol.gov/ui/data.pdf" },
];

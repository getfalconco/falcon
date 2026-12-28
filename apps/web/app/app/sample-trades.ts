/**
 * What a new demo portfolio starts with. The companies are real, and so are their prices (prices.ts). THE TRADES ARE NOT
 * A VIEW ON ANYTHING: a fixed rule and a seed make them, written before any price after the first day was looked at, and
 * their result was accepted as it came. Changing the rule or the seed to get a better one would make it a lie.
 *
 * Companies, by the dollars traded in their shares over the 60 trading days up to June 18, 2026, the last one before the
 * start: the most traded of each of the eleven sectors, and the second one of the four sectors that come first. The next
 * three of every sector are the "similar companies". Funds are left out. Sectors are those of falcon.companies, but
 * where that goes by an old industry code, the one the company is known under: Meta and Alphabet, Visa, UnitedHealth,
 * Alibaba, and Corning, Nike and Strategy, which are for that reason not where the table has them. Sandisk would be
 * the third in its sector, but the table lacks its share split of November 20, 2026: Intel, the next one, has its place.
 *
 * Trades: one for each company. The seed puts the companies in order, makes ten of them long and five short, and gives
 * each 40, 60, 80 or 100 trading days. One is decided every eighth trading day, half an hour after the close.
 */
import { mulberry32 } from "../components/hero-story/frames";
import type { DemoPortfolio } from "./demo-portfolio";
import { RULES } from "./engine";
import { sessionOf, tradingDays } from "./market";
import type { Signal } from "./portfolio";

const START = "2026-06-22";
const SEED = 20260622;
const EVERY = 8;
const HORIZONS = [40, 60, 80, 100];
const SHORTS = 5;
const HALF_HOUR = 1_800_000;

const REASON = "Sample trade. A fixed rule chose the company, the direction, the day and the length. It is not based on news, a filing or an opinion about the company.";

export const COMPANIES: Record<string, { company: string; sector: string }> = {
  MU: { company: "Micron Technology", sector: "Information Technology" },
  NVDA: { company: "NVIDIA", sector: "Information Technology" },
  TSLA: { company: "Tesla", sector: "Consumer Discretionary" },
  AMZN: { company: "Amazon", sector: "Consumer Discretionary" },
  META: { company: "Meta Platforms", sector: "Communication Services" },
  GOOGL: { company: "Alphabet", sector: "Communication Services" },
  LLY: { company: "Eli Lilly", sector: "Health Care" },
  UNH: { company: "UnitedHealth Group", sector: "Health Care" },
  XOM: { company: "ExxonMobil", sector: "Energy" },
  RKLB: { company: "Rocket Lab", sector: "Industrials" },
  JPM: { company: "JPMorgan Chase", sector: "Financials" },
  WMT: { company: "Walmart", sector: "Consumer Staples" },
  LIN: { company: "Linde", sector: "Materials" },
  CEG: { company: "Constellation Energy", sector: "Utilities" },
  WELL: { company: "Welltower", sector: "Real Estate" },
};

/** The next three of each sector, for the line "Similar companies". */
export const SIMILAR: Record<string, string[]> = {
  "Information Technology": ["MSFT", "AMD", "INTC"],
  "Consumer Discretionary": ["HD", "BABA", "BKNG"],
  "Communication Services": ["NFLX", "ASTS", "VZ"],
  "Health Care": ["JNJ", "ABBV", "MRK"],
  Energy: ["CVX", "COP", "SLB"],
  Industrials: ["GEV", "BE", "CAT"],
  Financials: ["HOOD", "V", "BRK-B"],
  "Consumer Staples": ["COST", "PG", "KO"],
  Materials: ["FCX", "NEM", "SHW"],
  Utilities: ["NEE", "OKLO", "VST"],
  "Real Estate": ["EQIX", "AMT", "PLD"],
};

function sampleSignals(): Signal[] {
  const random = mulberry32(SEED);
  const shuffled = <T>(items: T[]) => {
    const list = [...items];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const tickers = shuffled(Object.keys(COMPANIES));
  const shorts = new Set(shuffled(tickers).slice(0, SHORTS));
  const days = tradingDays(START, "2026-12-24");
  return tickers.map((ticker, i) => ({
    id: `sample-2-${i + 1}`,
    ticker,
    company: COMPANIES[ticker].company,
    direction: shorts.has(ticker) ? "short" : "long",
    horizonDays: HORIZONS[Math.floor(random() * HORIZONS.length)],
    lockedAt: new Date(sessionOf(days[1 + i * EVERY]).at(-1)!.at + HALF_HOUR).toISOString(),
    reason: REASON,
  }));
}

/** What a new user starts with: the engine's starting cash and the sample trades. */
export const firstDemoPortfolio = async (): Promise<DemoPortfolio> => ({ startingCash: RULES.startCash, startDate: START, signals: sampleSignals() });

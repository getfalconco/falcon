/**
 * What a new demo portfolio starts with, which is nothing, and the companies its page knows the sectors of.
 *
 * Companies, by the dollars traded in their shares over the 60 trading days up to June 18, 2026: the most traded of each
 * of the eleven sectors, and the second one of the four sectors that come first. The next three of every sector are the
 * "similar companies". Funds are left out. Sectors are those of falcon.companies, but where that goes by an old industry
 * code, the one the company is known under: Meta and Alphabet, Visa, UnitedHealth, Alibaba, and Corning, Nike and
 * Strategy, which are for that reason not where the table has them. Sandisk would be the third in its sector, but the
 * table lacks its share split of November 20, 2026: Intel, the next one, has its place.
 */
import type { DemoPortfolio } from "./demo-portfolio";

/** The companies of the sample trades that every portfolio once had: one that was changed since may still hold them. */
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

/** What a new user starts with: no money and no trades. The chart and what it compares with begin on that day. */
export const firstDemoPortfolio = async (): Promise<DemoPortfolio> => ({ startingCash: 0, startDate: "2026-06-22", signals: [] });

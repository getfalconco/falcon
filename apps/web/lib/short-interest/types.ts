/**
 * GET /api/short-interest (lib/short-interest/server.ts): shapes shared by
 * the route, the server and the Database > Short Interest table. Client safe.
 */

export const SORTS = ["si", "dtc", "pct", "change"] as const;
export type ShortSort = (typeof SORTS)[number];
export type ShortOrder = "desc" | "asc";
export type ShortUniverse = "sp500" | "all";

/** Defaults that keep illiquid micro-caps out: a $1 price and FINRA's average volume of 200,000 shares a day. */
export const DEFAULT_MIN_PRICE = 1;
export const DEFAULT_MIN_VOLUME = 200_000;
export const MAX_LIMIT = 500;

export type ShortRow = {
  ticker: string;
  name: string;
  /** Shares sold short and not yet covered at settlement (FINRA). */
  sharesShort: number;
  /** The prior cycle's figure (FINRA, revised when FINRA flags it). */
  prev: number | null;
  change: number | null;
  /** Percent change against the prior cycle; null when the prior was 0. */
  changePct: number | null;
  /** Percent of SEC shares outstanding (not float); null where it cannot be compared. */
  pct: number | null;
  sharesOutstanding: number | null;
  sharesAsOf: string | null;
  /** Days to cover: FINRA's figure (it reports at least 1.00), or ours from prices_daily. */
  dtc: number | null;
  /** Average daily volume behind days to cover. */
  adv: number | null;
  advSource: "finra" | "prices_daily_20d" | "none";
  /** The last close used for the price floor (prices_daily, else Nasdaq's last sale). */
  price: number | null;
  split: boolean;
  revised: boolean;
};

export type ShortResponse = {
  settlementDate: string;
  /** Where the rows came from: the stored table, the local development cache or FINRA read now. */
  source: "stored" | "cache" | "live";
  fetchedAt: string;
  sort: ShortSort;
  order: ShortOrder;
  universe: ShortUniverse;
  minPrice: number;
  minVolume: number;
  /** Rows matching the filters, before paging. */
  total: number;
  offset: number;
  limit: number;
  rows: ShortRow[];
  notes: string[];
};

/** One settlement date of one ticker (Falcon AI's short_interest history), newest first in a list. */
export type ShortHistoryRow = {
  settlementDate: string;
  sharesShort: number;
  prev: number | null;
  change: number | null;
  changePct: number | null;
  /** FINRA's days to cover (at least 1.00), or ours when FINRA had no volume. */
  dtc: number | null;
  adv: number | null;
  split: boolean;
  revised: boolean;
};

export type ShortHistory = {
  ticker: string;
  /** The stored table, or FINRA's API read now for this one symbol. */
  source: "stored" | "live";
  name: string;
  market: string;
  rows: ShortHistoryRow[];
};

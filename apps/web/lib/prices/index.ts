import "server-only";
import { read } from "../falcon/db";
import { readDaily, type DailyPrices } from "./read";

export type { DailyPrices, Day } from "./read";

/**
 * End-of-day prices, adjusted for splits but not for dividends, from Databento EQUS.SUMMARY. Not live: a session is
 * there from the next morning on. A company is found by its main ticker only (GOOGL, not GOOG).
 *
 * For the server only, and only for someone who is signed in: Databento's licence does not allow passing its data on.
 */
export const dailyPrices = (tickers: readonly string[], from: string, to?: string): Promise<DailyPrices> => readDaily(read, tickers, from, to);

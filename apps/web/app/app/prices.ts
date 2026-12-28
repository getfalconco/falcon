/**
 * Real daily prices for the page, once a day new at most, so kept for an hour in this server's memory: never on disk,
 * and never in the browser beyond the numbers the page shows.
 */
import type { DailyPrices } from "@/lib/prices/read";

type Read = (tickers: string[], from: string) => Promise<DailyPrices>;

const KEEP = 3_600_000;
/** The page then says that it could not load, instead of the visitor or the host giving up first. */
const LIMIT = 8_000;
/** Different sets of tickers and starts. Nearly everyone has the same one. */
const MOST = 20;

/** Many visitors at once ask only once. A failure is not kept; a slow answer still is, for the next try. */
export function keepPrices(read: Read, { now = Date.now, limit = LIMIT } = {}): Read {
  const kept = new Map<string, { until: number; prices: Promise<DailyPrices> }>();
  return async (tickers, from) => {
    const names = [...new Set(tickers)].sort();
    const key = `${from} ${names.join()}`;
    let entry = kept.get(key);
    if (!entry || entry.until <= now()) {
      entry = { until: now() + KEEP, prices: read(names, from) };
      kept.delete(key);
      kept.set(key, entry);
      if (kept.size > MOST) kept.delete(kept.keys().next().value!);
      const mine = entry;
      mine.prices.catch(() => kept.get(key) === mine && kept.delete(key));
    }
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("The prices took too long")), limit)));
    return Promise.race([entry.prices, late]).finally(() => clearTimeout(timer));
  };
}

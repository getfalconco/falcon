/** Reads stored daily prices and puts them on one scale. The connection comes from the caller, so tests can give their own. */

export type Query = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

/** `split` is new shares per old share, on the day it happened. */
export type Day = { date: string; open: number; close: number; volume: number; split?: number };
export type DailyPrices = {
  /** The newest day any company has a price for, or null while nothing is stored. A company can end earlier. */
  lastDay: string | null;
  /** Oldest first, by the ticker as it was asked for. A day without a trade has no row. Nothing stored: an empty list. */
  prices: Record<string, Day[]>;
};

const MAX_TICKERS = 500;
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
/** Class shares are stored with a dash: BRK-B. */
const stored = (ticker: string) => ticker.trim().toUpperCase().replace(/[./]/g, "-");

/**
 * Prices are stored as printed. A 10-for-1 split would look like a loss of 90%, so every day before a split is divided
 * by its ratio, and the volume multiplied: all days are in the shares of the last day returned.
 */
export function adjust(days: Day[]): Day[] {
  let ratio = 1;
  return [...days]
    .reverse()
    .map((d) => {
      const day = { ...d, open: d.open / ratio, close: d.close / ratio, volume: d.volume * ratio };
      ratio *= d.split ?? 1;
      return day;
    })
    .reverse();
}

export async function readDaily(query: Query, tickers: readonly string[], from: string, to?: string): Promise<DailyPrices> {
  if (tickers.length > MAX_TICKERS) throw new Error(`At most ${MAX_TICKERS} tickers at once`);
  if (!isDay(from) || (to !== undefined && !isDay(to))) throw new Error("Days are written YYYY-MM-DD");
  const names = [...new Set(tickers.map(stored))];
  const [last] = await query("select max(date)::text as day from falcon.prices", []);
  const rows = names.length
    ? await query(
        `select c.ticker, p.date::text as date, p.open, p.close, p.volume::float8 as volume, p.split_ratio as split
         from falcon.companies c join falcon.prices p on p.cik = c.cik
         where c.ticker = any($1::text[]) and p.date >= $2::date and p.date <= coalesce($3::date, 'infinity'::date)
         order by c.ticker, p.date`,
        [names, from, to ?? null],
      )
    : [];
  const found = new Map<string, Day[]>();
  for (const { ticker, split, ...day } of rows as Array<{ ticker: string; split: number | null } & Omit<Day, "split">>) {
    const days = found.get(ticker) ?? [];
    if (!days.length) found.set(ticker, days);
    days.push(split === null ? day : { ...day, split });
  }
  return { lastDay: (last?.day as string | null | undefined) ?? null, prices: Object.fromEntries(tickers.map((t) => [t, adjust(found.get(stored(t)) ?? [])])) };
}

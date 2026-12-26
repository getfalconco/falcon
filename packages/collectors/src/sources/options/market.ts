/** Daily closes for the liquidity gate, beta and the fallback spot, from Yahoo Finance. */

import { YahooPriceSource } from "../../shared/yahoo-history.ts";

/** One trading day's close, split and dividend adjusted. `date` is the exchange's YYYY-MM-DD. */
export type DailyClose = {
  date: string;
  close: number;
  /** Optional: dollars traded that day (price as printed x shares), when the source has volume. */
  dollarVolume?: number;
  /** Optional: the close as printed (not adjusted), for price-level gates. */
  rawClose?: number;
};

export interface MarketData {
  readonly name: string;
  /** Adjusted daily closes covering [from, to], oldest first; empty for a ticker the source does not have. */
  dailyCloses(ticker: string, from: string, to: string): Promise<DailyClose[]>;
}

/** Yahoo's daily bars behind `MarketData`. A ticker's bars are fetched once per instance. */
export function yahooMarketData(prices = new YahooPriceSource()): MarketData {
  return {
    name: prices.name,
    async dailyCloses(ticker, from, to) {
      const bars = await prices.dailyBars(ticker, from, to);
      return bars.map((b) => {
        const row: DailyClose = { date: b.date, close: b.close };
        const dv = b.dollarVolume ?? (b.rawClose ?? b.close) * b.volume;
        if (Number.isFinite(dv)) row.dollarVolume = dv;
        if (b.rawClose !== undefined && Number.isFinite(b.rawClose)) row.rawClose = b.rawClose;
        return row;
      });
    },
  };
}

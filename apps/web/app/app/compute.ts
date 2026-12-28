/** A user's inputs and real daily prices in, a new portfolio out. Pure: the prices come from the caller. */
import type { DailyPrices, Day } from "@/lib/prices/read";
import type { DemoPortfolio } from "./demo-portfolio";
import { RULES, priceAt, simulate, type Quote, type Stock } from "./engine";
import type { Point, Portfolio } from "./portfolio";
import { COMPANIES, SIMILAR } from "./sample-trades";

/** A fund that follows the S&P 500: the index itself is not in the table. There is no Nasdaq 100 fund in it. */
const INDEX_FUND = "SPY";
const PEERS = Object.values(SIMILAR).flat();

/** Every ticker the page needs, for one query. */
export const tickersOf = ({ signals }: DemoPortfolio) => [...new Set([INDEX_FUND, ...PEERS, ...signals.map((s) => s.ticker)])];

/** From one close to the next open no price moves this many times over: it is a share split the table does not know of. */
const SPLIT = 4;

/** Opens and closes are all there is: the empty `hours` say so, and that the opens are points too. After an unknown split nothing is, so a position is stale from there on instead of nearly worthless. */
function quotes(days: Day[]): Record<string, Quote> {
  const split = days.findIndex(({ open }, i) => i > 0 && Math.max(open / days[i - 1].close, days[i - 1].close / open) >= SPLIT);
  return Object.fromEntries((split < 0 ? days : days.slice(0, split)).map(({ date, open, close }) => [date, { open, hours: {}, close }]));
}

/** Equal parts of these stocks, bought at the first point and left alone, from a level of 100. One without a price there is left out, a later gap counts at the last price. */
function basket(stocks: Record<string, Quote>[], points: Point[]): (number | null)[] {
  const lines = stocks.flatMap((prices) => {
    const first = points[0] && priceAt(prices, points[0]);
    if (!first) return [];
    let last = first;
    return [points.map((p) => (last = priceAt(prices, p) ?? last) / first)];
  });
  return points.map((_, i) => (lines.length > 0 ? (100 * lines.reduce((sum, line) => sum + line[i], 0)) / lines.length : null));
}

export function computePortfolio({ startingCash, startDate, signals }: DemoPortfolio, { prices }: DailyPrices): Portfolio {
  // The days that have a price. One the table misses altogether is not drawn: nothing is known about it.
  const days = [...new Set(Object.values(prices).flatMap((list) => list.map((d) => d.date)))].filter((date) => date >= startDate).sort();
  if (days.length === 0) throw new Error("There are no prices from the start of this demo portfolio on");

  // A ticker without any price is left out, and the engine then skips its signals for that reason.
  // The fund is there without a signal: a portfolio that never bought anything has its points at the opens as well.
  const stocks = Object.fromEntries(
    [INDEX_FUND, ...signals.map((s) => s.ticker)].flatMap((ticker): [string, Stock][] =>
      prices[ticker]?.length ? [[ticker, { market: "US", size: "mid", sector: COMPANIES[ticker]?.sector ?? "Other", prices: quotes(prices[ticker]) }]] : [],
    ),
  );
  const portfolio = simulate({ signals, stocks, days, rules: { ...RULES, startCash: startingCash } });

  const { points } = portfolio;
  const line = (tickers: string[]) => basket(tickers.map((t) => quotes(prices[t] ?? [])), points);
  const sectors = [...new Set(Object.values(stocks).map((s) => s.sector))].filter((sector) => SIMILAR[sector]);
  return {
    ...portfolio,
    benchmarks: [
      { name: "S&P 500 (SPY)", short: "SPY", values: line([INDEX_FUND]) },
      { name: "Similar companies", short: "Similar", values: line(PEERS), bySector: Object.fromEntries(sectors.map((sector) => [sector, line(SIMILAR[sector])])) },
    ],
    benchmarkNote: `SPY is a fund that follows the S&P 500. Similar companies are ${PEERS.length} others in equal parts, three from every sector; for a single stock, the three from its own.`,
  };
}

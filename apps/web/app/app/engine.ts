/**
 * Turns trade signals and daily prices into a portfolio by fixed rules. Pure: no network, no clock, no randomness.
 *
 * One trading day: at the open, first exits, then trims, then new positions by lock time; at the close, the borrow
 * fee, the portfolio's value, and the check for positions that grew too large. The first day only funds the
 * portfolio, so its value is exactly the starting cash.
 *
 * With prices from during the day, the portfolio is also valued at the open and at each of those hours. Such points are
 * only drawn: trades are made at opens, and every other rule and every statistic goes by the closes.
 */
import { sessionOf, type Moment } from "./market";
import { closes, type AssetType, type Holding, type Point, type Portfolio, type Signal, type Trade } from "./portfolio";

export type Rules = {
  startCash: number;
  /** Only stocks of this market are traded. */
  market: string;
  /** A new position, and what is left after a trim, as a share of the portfolio's value. Whole shares, rounded down. */
  positionShare: number;
  maxPositions: number;
  /** All shorts together, the new one included, as a share of the portfolio's value. Checked when a short is opened. */
  maxShortShare: number;
  /** A position above this share at a close, long or short, is trimmed at the next open. */
  trimAbove: number;
  /** By company size, as a share of the traded amount: half on the way in, half on the way out. */
  roundTripCost: Record<Size, number>;
  /** A year's fee on a short's value. Every close a short is held through costs one trading day of it. */
  borrowFee: number;
  tradingDaysPerYear: number;
  /** For the Sharpe ratio: the yearly rate, and how many daily returns it needs to mean anything. */
  riskFreeRate: number;
  sharpeMinDays: number;
};

export const RULES: Rules = {
  startCash: 100_000,
  market: "US",
  positionShare: 0.05,
  maxPositions: 20,
  maxShortShare: 0.5,
  trimAbove: 0.08,
  roundTripCost: { mid: 0.005, small: 0.01 },
  borrowFee: 0.03,
  tradingDaysPerYear: 252,
  riskFreeRate: 0.04,
  sharpeMinDays: 60,
};

export type Size = "mid" | "small";

/** `hours` holds prices during the day by their time in New York: 10:30, 11:30 and so on up to 15:30. Empty, there are none, but the opens are drawn. */
export type Quote = { open?: number; hours?: Record<string, number>; close?: number };

/** Prices are per date and already adjusted for splits. A price that is not known is left out, never filled in. */
export type Stock = { market: string; size: Size; sector: string; /** Stocks, unless it says otherwise. */ type?: AssetType; prices: Record<string, Quote> };

export type Input = {
  signals: Signal[];
  /** By ticker. */
  stocks: Record<string, Stock>;
  /** Trading days in order. The portfolio is funded on the first one. */
  days: string[];
  rules?: Rules;
};

type Open = {
  signal: Signal;
  stock: Stock;
  /** 1 for a long, -1 for a short. The share count itself is always positive. */
  side: 1 | -1;
  shares: number;
  entry: number;
  openedOn: number;
  /** Paid so far and not yet part of a trade's result. */
  entryCost: number;
  fees: number;
  /** The last known closing price; on the day it is opened, the entry price until the close. */
  last: number;
  lastDate: string;
  /** The last known close before the current day. */
  previous: number;
  stale: boolean;
  trim: boolean;
  /** Set once the view has changed: it then closes at the first open that has a price. */
  viewChanged: boolean;
  record: Holding;
  /** Results of its trims. */
  realized: number;
};

/** The price at one of the portfolio's points, if there is one. */
export const priceAt = (prices: Record<string, Quote>, { date, time }: Point): number | null => {
  const quote = prices[date];
  // Only the closes are not at half past.
  const price = time === "09:30" ? quote?.open : time.endsWith(":30") ? quote?.hours?.[time] : quote?.close;
  return known(price) ? price : null;
};

const known = (price: number | undefined): price is number => price !== undefined && Number.isFinite(price) && price > 0;
const sum = <T>(items: Iterable<T>, of: (item: T) => number) => [...items].reduce((total, item) => total + of(item), 0);
const whole = (share: number) => `${Math.round(share * 1000) / 10}%`;

export function simulate({ signals, stocks, days: dates, rules = RULES }: Input): Portfolio {
  const holdings = new Map<string, Open>();
  const records: Holding[] = [];
  const trades: Trade[] = [];
  const points: Point[] = [];
  let cash = rules.startCash;

  /** Closed since the last point: their final result still has to go into the next one. */
  let closedNow: Open[] = [];

  const assetOf = (ticker: string) => ({ type: stocks[ticker]?.type ?? ("Stocks" as const), sector: stocks[ticker]?.sector ?? "" });
  const costRate = (stock: Stock) => rules.roundTripCost[stock.size] / 2;
  const skip = (date: string, signal: Signal, note: string) => trades.push({ date, action: "Skipped", signal, ...assetOf(signal.ticker), note, shares: 0, price: null, amount: null, cost: 0, result: null });

  // A signal trades at the first open after its lock time; locked at the very moment of an open, it waits for the
  // next one. While that open is still to come, the signal is nowhere in the result.
  const sessions = dates.map(sessionOf);
  const due = new Map<number, Signal[]>();
  for (const signal of [...signals].sort((a, b) => Date.parse(a.lockedAt) - Date.parse(b.lockedAt))) {
    const at = sessions.findIndex(([open]) => open.at > Date.parse(signal.lockedAt));
    if (at === 0) skip(dates[0], signal, "Locked before the portfolio started");
    if (at > 0) due.set(at, [...(due.get(at) ?? []), signal]);
  }

  /** Sells or buys back shares, and books the result with its part of what the position has cost so far. */
  const reduce = (date: string, h: Open, shares: number, price: number, action: Trade["action"], note: string) => {
    const amount = shares * price;
    const cost = amount * costRate(h.stock);
    const part = shares / h.shares;
    const result = h.side * shares * (price - h.entry) - cost - part * (h.entryCost + h.fees);
    cash += h.side * amount - cost;
    h.entryCost -= part * h.entryCost;
    h.fees -= part * h.fees;
    h.shares -= shares;
    h.realized += result;
    h.record.costs += cost;
    if (h.shares === 0) {
      holdings.delete(h.signal.ticker);
      h.record.closed = date;
      closedNow.push(h);
    }
    trades.push({ date, action, signal: h.signal, ...assetOf(h.signal.ticker), note, shares, price, amount, cost, result });
  };

  const intraday = Object.values(stocks).some((stock) => Object.values(stock.prices).some((quote) => quote.hours));

  const record = (date: string, { time, at }: Moment, price: (h: Open) => number) => {
    const side = (want: 1 | -1) => sum(holdings.values(), (h) => (h.side === want ? h.shares * price(h) : 0));
    const [longs, shorts] = [side(1), side(-1)];
    points.push({ date, time, at: new Date(at).toISOString(), value: cash + longs - shorts, cash, longs, shorts });
    for (const h of holdings.values()) {
      h.record.profits.push(h.realized + h.side * h.shares * (price(h) - h.entry) - h.entryCost - h.fees);
      h.record.worth.push(h.shares * price(h));
    }
    for (const h of closedNow) {
      h.record.profits.push(h.realized);
      h.record.worth.push(0);
    }
    closedNow = [];
  };
  /** Left out when a stock held then has no price for that hour, unless it did not trade all day: then, as at the close, its last known close counts. */
  const recordDuring = (date: string, moment: Moment, price: (quote: Quote | undefined) => number | undefined) => {
    const traded = (quote?: Quote) => quote && [quote.open, quote.close, ...Object.values(quote.hours ?? {})].some(known);
    const prices = new Map<Open, number>();
    for (const h of holdings.values()) {
      const quote = h.stock.prices[date];
      const now = traded(quote) ? price(quote) : h.last;
      if (!known(now)) return;
      prices.set(h, now);
    }
    record(date, moment, (h) => prices.get(h)!);
  };

  dates.forEach((date, i) => {
    const openOf = (h: Open) => h.stock.prices[date]?.open;

    if (i > 0) {
      /** The portfolio at this open; a stock without an opening price counts at its last known close. */
      const priceNow = (h: Open) => {
        const open = openOf(h);
        return known(open) ? open : h.last;
      };
      const valueNow = () => cash + sum(holdings.values(), (h) => h.side * h.shares * priceNow(h));

      // Of several signals on one stock that reach the same open, only the last view counts.
      const latest = new Map<string, Signal>();
      for (const signal of due.get(i) ?? []) {
        const earlier = latest.get(signal.ticker);
        if (earlier) skip(date, earlier, "A later signal on the same stock came before the open");
        // Set again without this, it would keep the earlier one's place in the queue.
        latest.delete(signal.ticker);
        latest.set(signal.ticker, signal);
      }

      for (const h of [...holdings.values()]) {
        const view = latest.get(h.signal.ticker);
        if (view && view.direction !== h.signal.direction) h.viewChanged = true;
        const ended = i >= h.openedOn + h.signal.horizonDays;
        const open = openOf(h);
        // Without an opening price it stays open, and is tried again at every following open.
        if ((ended || h.viewChanged) && known(open)) {
          reduce(date, h, h.shares, open, h.side === 1 ? "Sell" : "Cover", h.viewChanged ? "The view on this stock changed" : `Its horizon of ${h.signal.horizonDays} trading days ended`);
        }
      }

      for (const h of holdings.values()) {
        const open = openOf(h);
        if (!h.trim || !known(open)) continue;
        const cut = h.shares - Math.max(1, Math.floor((rules.positionShare * valueNow()) / open));
        if (cut > 0) reduce(date, h, cut, open, "Trim", `Grew past ${whole(rules.trimAbove)} of the portfolio, cut back to ${whole(rules.positionShare)}`);
      }

      for (const signal of [...latest.values()].sort((a, b) => Date.parse(a.lockedAt) - Date.parse(b.lockedAt))) {
        const { ticker, direction } = signal;
        const stock = stocks[ticker];
        const open = stock?.prices[date]?.open;
        const held = holdings.get(ticker);
        if (!stock) skip(date, signal, "No prices for this stock");
        else if (stock.market !== rules.market) skip(date, signal, `Not a ${rules.market} stock`);
        else if (!known(open)) skip(date, signal, "No opening price that day");
        else if (held) skip(date, signal, `Already ${held.signal.direction} this stock`);
        else if (holdings.size >= rules.maxPositions) skip(date, signal, `No room: ${rules.maxPositions} positions are already open`);
        else {
          const value = valueNow();
          const shares = Math.floor((rules.positionShare * value) / open);
          const amount = shares * open;
          const cost = amount * costRate(stock);
          const shorts = [...holdings.values()].filter((h) => h.side === -1);
          // What a short brought in, or what buying it back would cost if that is more, is never spent.
          const free = cash - sum(shorts, (h) => h.shares * Math.max(h.entry, priceNow(h)));
          if (shares < 1) skip(date, signal, `One share costs more than ${whole(rules.positionShare)} of the portfolio`);
          else if (direction === "short" && sum(shorts, (h) => h.shares * priceNow(h)) + amount > rules.maxShortShare * value) skip(date, signal, `No room: shorts would pass ${whole(rules.maxShortShare)} of the portfolio`);
          else if ((direction === "long" ? amount : 0) + cost > free) skip(date, signal, "No room: not enough cash");
          else {
            const side = direction === "long" ? 1 : -1;
            cash -= side * amount + cost;
            const record: Holding = { signal, ...assetOf(ticker), opened: date, invested: amount, costs: cost, fees: 0, from: points.length - 1, profits: [0], worth: [amount] };
            records.push(record);
            holdings.set(ticker, { signal, stock, side, shares, entry: open, openedOn: i, entryCost: cost, fees: 0, last: open, lastDate: date, previous: open, stale: false, trim: false, viewChanged: false, record, realized: 0 });
            trades.push({ date, action: side === 1 ? "Buy" : "Short", signal, ...assetOf(ticker), note: "", shares, price: open, amount, cost, result: null });
          }
        }
      }
    }

    const [opening, ...rest] = sessions[i];
    const closing = rest.pop()!;
    if (intraday) recordDuring(date, opening, (quote) => quote?.open);
    for (const moment of rest) {
      const at = (quote?: Quote) => quote?.hours?.[moment.time];
      if (Object.values(stocks).some((stock) => known(at(stock.prices[date])))) recordDuring(date, moment, at);
    }

    for (const h of holdings.values()) {
      const close = h.stock.prices[date]?.close;
      h.stale = !known(close);
      h.previous = h.last;
      if (known(close)) {
        h.last = close;
        h.lastDate = date;
      }
      if (h.side === -1) {
        const fee = (h.shares * h.last * rules.borrowFee) / rules.tradingDaysPerYear;
        cash -= fee;
        h.fees += fee;
        h.record.fees += fee;
      }
    }
    record(date, closing, (h) => h.last);
    for (const h of holdings.values()) h.trim = h.shares * h.last > rules.trimAbove * points[points.length - 1].value;
  });

  const days = closes(points);
  const today = days[days.length - 1] ?? { value: rules.startCash, longs: 0, shorts: 0 };
  const open = [...holdings.values()];
  return {
    accounts: [],
    labels: [],
    value: today.value,
    dayChange: days.length > 1 ? today.value - days[days.length - 2].value : 0,
    cash,
    buyingPower: Math.max(0, cash - sum(open, (h) => (h.side === -1 ? h.shares * Math.max(h.entry, h.last) : 0))),
    ...statistics(days.map((d) => d.value), rules),
    netExposure: today.value ? (today.longs - today.shorts) / today.value : 0,
    positions: open.map((h) => ({
      symbol: h.signal.ticker,
      name: h.signal.company,
      quantity: h.side * h.shares,
      entry: h.entry,
      price: h.last,
      previousClose: h.previous,
      ...assetOf(h.signal.ticker),
      broker: "Demo",
      signal: h.signal,
      opened: dates[h.openedOn],
      ...(h.stale && { staleSince: h.lastDate }),
    })),
    points,
    trades,
    holdings: records,
    benchmarks: [],
    benchmarkNote: "",
  };
}

/** From one value per trading day. */
export function statistics(values: number[], rules: Rules = RULES) {
  const start = values[0] ?? 0;
  let peak = start;
  let maxDrawdown = 0;
  for (const value of values) {
    peak = Math.max(peak, value);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, 1 - value / peak);
  }
  const since = (value: number) => (start ? value / start - 1 : 0);
  return { portfolioReturn: since(values[values.length - 1] ?? 0), bestAllTime: since(peak), maxDrawdown, sharpe: sharpe(values, rules) };
}

/** The average daily return above the risk-free rate over its spread, for a year. Null when there is too little to go on. */
function sharpe(values: number[], { tradingDaysPerYear, riskFreeRate, sharpeMinDays }: Rules): number | null {
  const returns = values.slice(1).map((value, i) => value / values[i] - 1 - riskFreeRate / tradingDaysPerYear);
  if (returns.length < sharpeMinDays) return null;
  const mean = sum(returns, (r) => r) / returns.length;
  const spread = Math.sqrt(sum(returns, (r) => (r - mean) ** 2) / (returns.length - 1));
  return spread > 1e-9 ? (mean / spread) * Math.sqrt(tradingDaysPerYear) : null;
}

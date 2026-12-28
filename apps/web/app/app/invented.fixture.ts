/**
 * FOR TESTS ONLY, never on the page. The companies, tickers, prices, reasons and links are all invented. This was the
 * first sample, and its signals are what demo-store.ts recognises in rows saved then: they must stay as they are.
 *
 * Nothing depends on today's date or on chance: the prices are drawn from a fixed seed, and the last day is fixed.
 */
import { mulberry32 } from "../components/hero-story/frames";
import type { Input, Quote, Size, Stock } from "./engine";
import { sessionOf, tradingDays } from "./market";
import type { Signal } from "./portfolio";

const DAYS = tradingDays("2026-06-22", "2026-12-24");

type Company = {
  company: string;
  size: Size;
  sector: string;
  /** The price before the first day, the usual daily move, and the average drift per day. */
  start: number;
  swing: number;
  drift: number;
  /** News before the open: the date and how far the price jumps. */
  gaps?: Record<string, number>;
  /** Days without any trading. */
  halted?: string[];
};

const COMPANIES: Record<string, Company> = {
  BRKWA: { company: "Brackwater Pumps", size: "mid", sector: "Industrials", start: 61.4, swing: 0.016, drift: 0.0018, gaps: { "2026-08-04": 0.062 } },
  OSTRE: { company: "Ostrel Dental", size: "small", sector: "Health Care", start: 23.8, swing: 0.026, drift: -0.0016, gaps: { "2026-07-30": -0.118 } },
  VELMA: { company: "Velmara Circuits", size: "mid", sector: "Semiconductors", start: 48.2, swing: 0.024, drift: 0.0042, gaps: { "2026-08-19": 0.094, "2026-11-18": 0.051 } },
  DUNMA: { company: "Dunmarsh Stores", size: "mid", sector: "Retail", start: 37.6, swing: 0.019, drift: -0.0028, gaps: { "2026-08-20": -0.083 } },
  CORVE: { company: "Corvance Software", size: "small", sector: "Software", start: 18.9, swing: 0.029, drift: -0.0014, gaps: { "2026-10-29": -0.142 } },
  NPELL: { company: "Northpell Freight", size: "mid", sector: "Transportation", start: 84.5, swing: 0.017, drift: 0.0002, gaps: { "2026-10-07": -0.057 } },
  ILVRA: { company: "Ilvera Biologics", size: "small", sector: "Biotechnology", start: 12.3, swing: 0.036, drift: 0.0004, halted: ["2026-09-02", "2026-09-03"] },
  PELWO: { company: "Pellworth Steel", size: "mid", sector: "Materials", start: 29.7, swing: 0.021, drift: 0.0019 },
  HALWO: { company: "Hallowmere Homes", size: "mid", sector: "Homebuilding", start: 71.2, swing: 0.018, drift: 0.0013 },
  SUNDR: { company: "Sundrel Solar", size: "small", sector: "Energy", start: 14.6, swing: 0.033, drift: -0.0022 },
  GRNLO: { company: "Grenlock Security", size: "mid", sector: "Software", start: 102.5, swing: 0.02, drift: 0.0021 },
  MARRO: { company: "Marrowby Cruises", size: "small", sector: "Travel", start: 9.85, swing: 0.028, drift: 0.0011, halted: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"] },
  FENLA: { company: "Fenlark Apparel", size: "small", sector: "Apparel", start: 33.1, swing: 0.025, drift: -0.0017 },
  QUILM: { company: "Quillmoor Paper", size: "mid", sector: "Packaging", start: 55.9, swing: 0.014, drift: 0.0009 },
};

const signal = (id: number, ticker: string, direction: Signal["direction"], horizonDays: number, lockedAt: string, page: string, reason: string): Signal => ({
  id: `sample-${id}`,
  ticker,
  company: COMPANIES[ticker].company,
  direction,
  horizonDays,
  lockedAt,
  reason,
  sourceUrl: `https://example.com/sample/${page}`,
});

const SIGNALS = [
  signal(1, "BRKWA", "long", 60, "2026-06-24T21:10:00Z", "brackwater-orders", "The order backlog grew for a third quarter in a row while the share price stayed flat."),
  signal(2, "OSTRE", "long", 40, "2026-06-30T12:45:00Z", "ostrel-new-clinics", "New clinics opened ahead of plan, which should lift second quarter sales."),
  signal(3, "VELMA", "long", 130, "2026-07-02T20:30:00Z", "velmara-capacity", "Two large customers reserved next year's capacity, and that is not yet in the company's own forecast."),
  signal(4, "DUNMA", "short", 45, "2026-07-14T13:30:00Z", "dunmarsh-inventory", "Inventory rose much faster than sales, which usually ends in markdowns."),
  signal(5, "CORVE", "long", 90, "2026-08-05T20:45:00Z", "corvance-pricing", "A new price list raises revenue per customer without extra cost."),
  signal(6, "NPELL", "long", 70, "2026-08-19T21:00:00Z", "northpell-contracts", "Contract renewals came in at higher rates than a year ago."),
  signal(7, "ILVRA", "long", 60, "2026-09-01T22:15:00Z", "ilvera-trial", "The next trial results are due soon, and the company holds cash for two more years."),
  signal(8, "PELWO", "short", 50, "2026-09-10T20:20:00Z", "pellworth-imports", "Cheaper imports are arriving just as two of its plants return from maintenance."),
  signal(9, "HALWO", "long", 80, "2026-09-25T20:05:00Z", "hallowmere-land", "It bought its land before prices rose, so margins should hold up better than at other builders."),
  signal(10, "NPELL", "short", 60, "2026-10-08T20:40:00Z", "northpell-warning", "Its largest customer is moving freight in house, which undoes the case for the contract renewals."),
  signal(11, "SUNDR", "long", 60, "2026-10-15T20:10:00Z", "sundrel-installations", "Installations picked up after the summer, and costs per panel are still falling."),
  signal(12, "VELMA", "long", 40, "2026-10-21T20:35:00Z", "velmara-second-plant", "A second plant is starting earlier than announced."),
  signal(13, "GRNLO", "long", 60, "2026-10-31T15:00:00Z", "grenlock-renewals", "Customers are renewing for longer terms, which makes next year's revenue easier to see."),
  signal(14, "MARRO", "long", 50, "2026-11-12T21:30:00Z", "marrowby-bookings", "Winter bookings are ahead of last year at higher ticket prices."),
  signal(15, "FENLA", "short", 40, "2026-11-24T21:15:00Z", "fenlark-discounts", "Discounts started weeks earlier than last year, which points to weak demand."),
  signal(16, "QUILM", "long", 60, "2026-12-08T21:20:00Z", "quillmoor-prices", "It announced price increases that its main competitors have already matched."),
];

/** The last sessions have a price for every hour, the earlier ones only for 13:30. */
const HOURLY_FROM = DAYS[DAYS.length - 15];

/** Each day a small gap overnight, then a move until the close, with the hours in between somewhere along the way. */
function stock({ size, sector, start, swing, drift, gaps = {}, halted = [] }: Company, seed: number): Stock {
  const days = mulberry32(seed);
  const hours = mulberry32(seed + 5000);
  const normal = (random: () => number) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const cents = (price: number) => Math.round(price * 100) / 100;
  const prices: Stock["prices"] = {};
  let price = start;
  for (const date of DAYS) {
    price *= Math.exp(swing * 0.4 * normal(days) + (gaps[date] ?? 0));
    const open = price;
    price *= Math.exp(swing * 0.9 * normal(days) + drift);
    // From hour to hour towards the close, off the straight way by as much as chance allows.
    const session = sessionOf(date);
    const close = session[session.length - 1];
    let last = { at: session[0].at, price: open };
    const during: Record<string, number> = {};
    for (const { time, at } of session.slice(1, -1)) {
      const part = (at - last.at) / (close.at - last.at);
      const spread = swing * 0.9 * Math.sqrt((part * (close.at - at)) / (close.at - session[0].at));
      last = { at, price: last.price * Math.exp(part * Math.log(price / last.price) + spread * normal(hours)) };
      if (time === "13:30" || date >= HOURLY_FROM) during[time] = cents(last.price);
    }
    if (!halted.includes(date)) prices[date] = { open: cents(open), hours: during, close: cents(price) };
  }
  return { market: "US", size, sector, prices };
}

export const SAMPLE: Input = {
  signals: SIGNALS,
  stocks: Object.fromEntries(Object.entries(COMPANIES).map(([ticker, company], i) => [ticker, stock(company, 1000 + i)])),
  days: DAYS,
};

/** Equal parts of every company above, bought at the first open and left alone. A halted one counts at its last price. */
function basket(stocks: Stock[]): Stock["prices"] {
  const last = stocks.map((s) => s.prices[DAYS[0]].open!);
  const first = [...last];
  const now = (price: (quote: Quote) => number | undefined, date: string) => {
    stocks.forEach((s, i) => (last[i] = (s.prices[date] && price(s.prices[date])) ?? last[i]));
    return (100 * last.reduce((sum, p, i) => sum + p / first[i], 0)) / last.length;
  };
  return Object.fromEntries(
    DAYS.map((date) => {
      const times = [...new Set(stocks.flatMap((s) => Object.keys(s.prices[date]?.hours ?? {})))].sort();
      const open = now((q) => q.open, date);
      const hours = Object.fromEntries(times.map((time) => [time, now((q) => q.hours?.[time], date)]));
      return [date, { open, hours, close: now((q) => q.close, date) }];
    }),
  );
}

const index = (start: number, swing: number, drift: number, seed: number) => stock({ company: "", size: "mid", sector: "", start, swing, drift }, seed).prices;

/** Lines to compare with. The two indexes have their real names and invented prices. */
export const SAMPLE_BENCHMARKS = [
  { name: "S&P 500", short: "S&P 500", prices: index(1000, 0.0065, 0.0006, 501) },
  { name: "Nasdaq 100", short: "Nasdaq", prices: index(1000, 0.0095, 0.0008, 502) },
  { name: "Similar companies", short: "Similar", prices: basket(Object.values(SAMPLE.stocks)) },
];
export const SAMPLE_BENCHMARK_NOTE = "Sample prices, not the real indexes";

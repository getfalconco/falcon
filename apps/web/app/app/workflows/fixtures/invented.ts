/**
 * ONLY FOR TESTS: INVENTED DATA, NOT A RECORD OF ANYTHING. The page counted on it before there was real data; it stays
 * because it has every kind of event, rule and report. Nothing the page loads may import it.
 *
 * 120 invented companies, their prices and what happened to them in 2026.
 *
 * The prices know nothing of the events: they are drawn first, from a seed of their own, and no event moves one.
 * So no event type here is a good or a bad reason to trade, and any strategy that looks good was lucky. Nothing was
 * tuned to a result, and nothing depends on today's date or on chance.
 *
 * What came later has seeds of its own, so that it changed nothing that was there: five more kinds of events, the shares
 * traded a day, a market index with 200 closes from before the first day, the debt and cash of each report, and the day
 * each earnings date was announced. Volumes know nothing of prices or events either, and the "S&P 500" is as invented as
 * the companies: it is the part of their daily moves that all of them share.
 *
 * There are more companies and a longer period here than in the Portfolio page's sample, which has too few for
 * most workflows to reach 30 trades.
 */
import { mulberry32 } from "../../../components/hero-story/frames";
import type { Size, Stock } from "../../engine";
import { openAt, sessionOf, tradingDays } from "../../market";
import { SECTORS as REAL_SECTORS, OLD_SECTORS, type EventType, type Sector } from "../model";
import type { Pack } from "../pack";

const SECTORS: Sector[] = ["Biotechnology", "Energy", "Health Care", "Homebuilding", "Industrials", "Materials", "Retail", "Semiconductors", "Software", "Transportation"];

export type SampleEvent = {
  id: string;
  type: EventType;
  ticker: string;
  /** The UTC instant from which it was known. */
  lockedAt: string;
  /** The company as it was then. */
  size: Size;
  sector: string;
  /** Insider trades and departures only. */
  side?: "bought" | "sold";
  who?: "CEO" | "CFO";
  /** When the scanned news first had it, which may be later than the event; null if never. Left out for what is no news: a date, a price or a volume. */
  newsAt?: string | null;
  /** What happened, in one sentence. */
  text: string;
};

export type Data = {
  /** Oldest first. */
  events: SampleEvent[];
  names: Record<string, string>;
  stocks: Record<string, Stock>;
  days: string[];
  /** Shares traded, by ticker and date. */
  volumes: Record<string, Record<string, number>>;
  /** Closes of the S&P 500, the last one on the last of `days`. The first may be from long before the first day. */
  index: number[];
  /** By ticker, oldest first: debt and cash in million dollars, and when the report came out. */
  reports: Record<string, { at: string; debt: number; cash: number }[]>;
  /** Earnings dates, and when each was announced. */
  announced: { ticker: string; day: string; at: string }[];
};

const STARTS = ["Tarn", "Quil", "Vesk", "Murl", "Halv", "Oster", "Brill", "Dorn", "Kelm", "Pryd", "Sarv", "Wend", "Yarl", "Crov", "Fenn"];
const ENDS = ["wick", "mere", "holt", "ora", "stead", "ric", "bury", "anne"];
const TRADES: Partial<Record<Sector, string[]>> = {
  Biotechnology: ["Biologics", "Therapeutics"],
  Energy: ["Energy", "Solar"],
  "Health Care": ["Medical", "Clinics"],
  Homebuilding: ["Homes", "Builders"],
  Industrials: ["Pumps", "Tools"],
  Materials: ["Steel", "Chemicals"],
  Retail: ["Stores", "Outfitters"],
  Semiconductors: ["Circuits", "Devices"],
  Software: ["Software", "Systems"],
  Transportation: ["Freight", "Lines"],
};

type Rates = Partial<Record<EventType, { perYear: number; before: number; after: number }>>;
/** How often a year each happens to a company, and how much of it the scanned news has before the event and after it. */
const TYPES: Rates = {
  metric: { perYear: 0.75, before: 0.15, after: 0.2 },
  contract: { perYear: 0.6, before: 0.35, after: 0.3 },
  impairment: { perYear: 0.35, before: 0.25, after: 0.4 },
  late: { perYear: 0.35, before: 0.3, after: 0.3 },
  officer: { perYear: 0.6, before: 0.45, after: 0.4 },
  insider: { perYear: 3, before: 0.2, after: 0.25 },
  earnings: { perYear: 4, before: 0.6, after: 0.35 },
};
const LATER_TYPES: Rates = {
  debt: { perYear: 0.25, before: 0.2, after: 0.35 },
  restate: { perYear: 0.25, before: 0.15, after: 0.45 },
  delist: { perYear: 0.35, before: 0.25, after: 0.4 },
  offering: { perYear: 0.8, before: 0.2, after: 0.6 },
  buyback: { perYear: 0.7, before: 0.15, after: 0.65 },
};

const TEXTS: Partial<Record<EventType, string[]>> = {
  metric: ["Its report no longer gives the number of active customers.", "Its report no longer gives the order backlog.", "It stopped reporting sales at existing locations."],
  contract: ["A supply contract with a large customer ended.", "A service contract was not renewed.", "A distribution contract was cancelled early."],
  impairment: ["It wrote down goodwill from an earlier purchase.", "It wrote down the value of a plant.", "It wrote down inventory."],
  late: ["It told the regulator that its quarterly report will be late.", "It told the regulator that its annual report will be late."],
  earnings: ["It released its quarterly results."],
  debt: ["A lender asked for its loan back early after a broken agreement.", "Its bonds became due at once after a missed payment."],
  restate: ["It said that its past financial statements should no longer be relied on."],
  delist: ["The exchange told it that its share price is below the minimum.", "The exchange told it that a missing report puts its listing at risk."],
  offering: ["It is selling new shares to the public.", "It registered new shares and is selling them to a few funds."],
  buyback: ["Its board approved a plan to buy back shares."],
};

const HOUR = 3_600_000;

/** Oldest first; at the same minute by ticker. */
export const inTime = (a: { lockedAt: string; ticker: string }, b: { lockedAt: string; ticker: string }) => a.lockedAt.localeCompare(b.lockedAt) || a.ticker.localeCompare(b.ticker);

function build(): Data {
  const days = tradingDays("2026-01-02", "2026-12-24");
  const names: Data["names"] = {};
  const stocks: Data["stocks"] = {};

  const prices = mulberry32(2026);
  const normal = (random: () => number) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const cents = (price: number) => Math.round(price * 100) / 100;
  /** What all companies, and all of one sector, share on a day. */
  const market = days.map(() => 0.0003 + 0.007 * normal(prices));
  const sectors = SECTORS.map(() => days.map(() => 0.006 * normal(prices)));

  // Twelve companies a sector, half of them small.
  const companies = STARTS.flatMap((start) => ENDS.map((end) => [start, end])).map(([start, end], i) => {
    const sector = SECTORS[i % SECTORS.length];
    const size: Size = Math.floor(i / SECTORS.length) % 2 ? "small" : "mid";
    const ticker = (start.slice(0, 3) + end.slice(0, 2)).toUpperCase();
    names[ticker] = `${start}${end} ${TRADES[sector]![Math.floor(i / 20) % 2]}`;
    return { ticker, sector, size, group: i % SECTORS.length };
  });

  companies.forEach(({ ticker, sector, size, group }, i) => {
    const swing = size === "small" ? 0.026 : 0.016;
    const drift = 0.0006 * normal(prices);
    let price = (size === "small" ? 8 : 30) * Math.exp(1.4 * prices());
    // One company in fifteen does not trade for four days.
    const halt = i % 15 === 7 ? 20 + Math.floor(prices() * (days.length - 40)) : null;
    const quotes: Stock["prices"] = {};
    days.forEach((date, d) => {
      const move = drift + market[d] + sectors[group][d];
      price *= Math.exp(0.3 * move + 0.4 * swing * normal(prices));
      const open = cents(price);
      price *= Math.exp(0.7 * move + 0.9 * swing * normal(prices));
      if (halt === null || d < halt || d >= halt + 4) quotes[date] = { open, close: cents(price) };
    });
    stocks[ticker] = { market: "US", size, sector, prices: quotes };
  });

  /** Events of these types, each set with a seed and ids of its own. */
  const draw = (seed: number, types: Rates, name: string): SampleEvent[] => {
    const chance = mulberry32(seed);
    const pick = <T>(items: readonly T[]) => items[Math.floor(chance() * items.length)];
    const events: Omit<SampleEvent, "id">[] = [];
    companies.forEach(({ ticker, sector, size }) => {
      const add = (type: EventType, day: number) => {
        // Some before the open, most after the close, a few in between.
        const part = chance();
        const hour = part < 0.25 ? -1.5 + chance() : part < 0.8 ? 6.6 + 1.5 * chance() : 0.5 + 5 * chance();
        const at = Math.round((openAt(days[day]) + hour * HOUR) / 60_000) * 60_000;
        const { before, after } = types[type]!;
        const seen = chance();
        const gap = chance();
        const newsAt = seen < before ? at - (0.2 + 60 * gap) * HOUR : seen < before + after ? at + (0.2 + 70 * gap) * HOUR : null;
        const side = type === "insider" ? (chance() < 0.4 ? "bought" : "sold") : undefined;
        const who = type === "officer" ? pick(["CEO", "CFO"] as const) : undefined;
        events.push({
          type,
          ticker,
          lockedAt: new Date(at).toISOString(),
          size,
          sector,
          ...(side && { side }),
          ...(who && { who }),
          newsAt: newsAt === null ? null : new Date(Math.round(newsAt / 60_000) * 60_000).toISOString(),
          text: side ? `A board member ${side} shares of the company.` : who ? `The ${who} left the company.` : pick(TEXTS[type]!),
        });
      };
      for (const [type, { perYear }] of Object.entries(types) as [EventType, { perYear: number }][]) {
        if (type === "earnings") {
          // Every quarter, some weeks in.
          const week = 15 + Math.floor(chance() * 25);
          for (let q = 0; q < 4; q++) add(type, Math.min(days.length - 1, week + q * 62 + Math.floor(chance() * 4)));
        } else {
          for (let left = 2 * perYear; left > 0; left--) if (chance() < Math.min(1, left) / 2) add(type, 1 + Math.floor(chance() * (days.length - 1)));
        }
      }
    });

    return events.sort(inTime).map((e, i) => ({ id: `${name}-${i + 1}`, ...e }));
  };
  const events = draw(7, TYPES, "event");

  const trading = mulberry32(11);
  const volumes = Object.fromEntries(
    companies.map(({ ticker, size }) => {
      // Half a million to eight million dollars a day at a small company, ten times that at a mid-size one.
      const dollars = (size === "small" ? 0.5e6 : 5e6) * Math.exp(2.8 * trading());
      const usual = dollars / stocks[ticker].prices[days[0]].close!;
      return [
        ticker,
        Object.fromEntries(
          days.flatMap((date) => {
            const [spread, busy, more] = [normal(trading), trading(), trading()];
            // One day in fifty is a busy one.
            const shares = Math.round(usual * Math.exp(0.35 * spread) * (busy < 0.02 ? 2.5 + 5 * more : 1));
            return stocks[ticker].prices[date] ? [[date, shares]] : [];
          }),
        ),
      ];
    }),
  );

  const past = mulberry32(12);
  let level = 5000;
  const index = [...Array.from({ length: 200 }, () => 0.0003 + 0.007 * normal(past)), ...market].map((move) => cents((level *= Math.exp(move))));

  const releases = new Map(companies.map(({ ticker }) => [ticker, events.filter((e) => e.type === "earnings" && e.ticker === ticker)]));

  const books = mulberry32(13);
  const reports = Object.fromEntries(
    companies.map(({ ticker, size }) => {
      const scale = size === "small" ? 40 : 400;
      let cash = scale * Math.exp(normal(books));
      // One company in six has no debt.
      let debt = books() < 1 / 6 ? 0 : scale * Math.exp(0.3 + 1.1 * normal(books));
      const tenth = (n: number) => Math.round(n * 10) / 10;
      return [
        ticker,
        // The first is from the autumn before.
        ["2025-11-12T13:00:00.000Z", ...releases.get(ticker)!.map((e) => e.lockedAt)].map((at) => {
          const report = { at, debt: tenth(debt), cash: tenth(cash) };
          cash *= Math.exp(0.25 * normal(books));
          debt *= Math.exp(0.15 * normal(books));
          return report;
        }),
      ];
    }),
  );

  const dates = mulberry32(14);
  const announced = [...releases.values()].flat().map(({ ticker, lockedAt }) => {
    const day = lockedAt.slice(0, 10);
    // Most a few weeks ahead, one in ten only days before.
    const ahead = dates() < 0.1 ? 1 + 3 * dates() : 7 + 28 * dates();
    return { ticker, day, at: new Date(Math.round((openAt(day) - ahead * 24 * HOUR) / 60_000) * 60_000).toISOString() };
  });

  return { events: [...events, ...draw(15, LATER_TYPES, "more")].sort(inTime), names, stocks, days, volumes, index, reports, announced };
}

let built: Data | undefined;
/** Made on the first call and kept. */
export const sampleData = () => (built ??= build());

/** Everything has data here, also what the real data does not have. */
const EVERYTHING = { boxes: new Proxy({}, { get: () => "real" }) as Pack["offer"]["boxes"], sectors: [...REAL_SECTORS, ...OLD_SECTORS], details: true };

/** The same data as the page's counting takes it. A small company trades ten million dollars a day here, a mid-size one fifty. */
export function packOf(data: Data): Pack {
  const { days } = data;
  const tickers = Object.keys(data.stocks);
  const at = new Map(tickers.map((t, i) => [t, i]));
  const inAlphabet = [...tickers].sort();
  const cells = (value: (ticker: string, day: string) => number | undefined) => Float64Array.from(tickers.flatMap((t) => days.map((d) => value(t, d) ?? NaN)));
  return {
    days,
    opens: days.map(openAt),
    closes: days.map((d) => sessionOf(d).at(-1)!.at),
    tickers,
    names: tickers.map((t) => data.names[t] ?? t),
    sectors: tickers.map((t) => data.stocks[t].sector),
    first: tickers.map(() => 0),
    length: tickers.map(() => days.length),
    start: tickers.map((_, i) => i * days.length),
    open: cells((t, d) => data.stocks[t].prices[d]?.open),
    close: cells((t, d) => data.stocks[t].prices[d]?.close),
    volume: cells((t, d) => data.volumes[t]?.[d]),
    typical: cells((t) => (data.stocks[t].size === "mid" ? 50e6 : 10e6)),
    splits: tickers.map(() => []),
    breaks: tickers.map(() => []),
    index: data.index,
    benchmark: null,
    recorded: data.events.map((e) => ({ type: e.type, company: at.get(e.ticker)!, at: Date.parse(e.lockedAt), about: { side: e.side, who: e.who } })),
    filing: (n) => {
      const { id, text, newsAt } = data.events[n];
      return { id, text, newsAt: typeof newsAt === "string" ? Date.parse(newsAt) : newsAt };
    },
    offer: EVERYTHING,
    // By the alphabet, so that a case can be counted by hand.
    lot: (company) => inAlphabet.indexOf(tickers[company]),
    reports: Object.fromEntries(Object.entries(data.reports).map(([t, all]) => [at.get(t)!, all.map((r) => ({ at: Date.parse(r.at), debt: r.debt * 1e6, cash: r.cash * 1e6 }))])),
    announced: data.announced.map(({ ticker, day, at: when }) => ({ company: at.get(ticker)!, day: days.indexOf(day), at: Date.parse(when) })).sort((a, b) => a.at - b.at),
  };
}

/** Reads a pack and the free sources once for all stocks of a run. Nothing here costs anything or asks the AI. */

import fs from "node:fs";
import path from "node:path";
import { collectCalendar, collectNews, type NewsRow } from "@falcon/collectors";
import { sourcesIn } from "../price-forecast-locks.ts";
import { readParams } from "../price-forecast.ts";
import { kindOf } from "../projection.ts";
import { FINANCIALS } from "../financials.ts";
import { splitsBetween, type Market } from "../market.ts";
import { get } from "../sec-list.ts";
import { readRates } from "../treasury.ts";
import { cutOf, gather, macroItems, ratesItem, readUniverse, type Common, type Net, type Upcoming } from "./gather.ts";
import type { Input, Item } from "./inputs.ts";
import { startsOn, type Start } from "./start.ts";

export const network = (finnhubKey: string | null, log: (line: string) => void): Net => ({
  get: (url) => get(url),
  news: async (tickers, days) => {
    if (!finnhubKey) throw new Error("FINNHUB_API_KEY is not set");
    return (await collectNews({ key: finnhubKey, symbols: tickers, days, log })).articles;
  },
  macro: async () => (await collectCalendar({ types: ["macro"] })).events,
});

export type Prepared = { day: string; market: Market; common: Common; starts: Map<number, Start | { none: string }> };

/** The companies by their tickers in the pack. Throws for one that is not there. */
export function ciksOf(m: Market, tickers: readonly string[]): number[] {
  const known = new Map(m.firms.map((f) => [f.ticker, f.cik]));
  return tickers.map((t) => {
    const cik = known.get(t);
    if (!cik) throw new Error(`${t} is not in the pack`);
    return cik;
  });
}

export async function prepare(net: Net, pack: string, market: Market, ciks: readonly number[], kept: string, log: (line: string) => void): Promise<Prepared> {
  const day = market.days.at(-1)!;
  const moment = cutOf(day);
  const starts = startsOn(market, day, await sourcesIn(pack, day, market), readParams(), new Set(ciks));
  const listed = market.firms.filter((f) => f.left === null && kindOf(f) === "company");
  const read = await readUniverse(path.join(pack, FINANCIALS), listed, moment);
  const rates = path.join(kept, "rates");
  const none = (what: string) => (err: unknown) => (log(`${what}: ${err instanceof Error ? err.message : err}`), null);
  const year = Number(day.slice(0, 4));
  const from = await readRates(rates, year - 1, day).then(() => ratesItem([year - 1, year].map((y) => fs.readFileSync(path.join(rates, `treasury-${y}.csv`), "utf8")), day), none("interest rates"));
  const events = await net.macro().then((e) => macroItems(e, day), none("the calendar of the economy"));
  const news: NewsRow[] | null = await net.news(market.firms.filter((f) => ciks.includes(f.cik)).map((f) => f.ticker), 30).catch(none("news"));
  const upcoming = path.join(pack, "upcoming.json");
  const common: Common = {
    day, moment, ...read, params: readParams(), places: new Map(market.firms.map((f, i) => [f.cik, i])),
    upcoming: fs.existsSync(upcoming) ? (JSON.parse(fs.readFileSync(upcoming, "utf8")) as Upcoming) : null,
    market: [...(from ? [from] : []), ...(events ?? [])] satisfies Item[], news,
  };
  return { day, market, common, starts };
}

export const inputFor = (net: Net, p: Prepared, s: Start, kept: string): Promise<Input> => gather(net, p.common, { cik: s.cik, name: s.name, ticker: s.ticker }, path.join(kept, "filings"));

/** An earlier close in the shares of the newest day. Pure. */
export function inTodaysShares(m: Market, cik: number, day: string, close: number): number {
  const f = m.firms.find((x) => x.cik === cik);
  return f ? close / splitsBetween(f, m.days.indexOf(day)) : close;
}

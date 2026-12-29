/**
 * Everything the page of one company shows. The questions come in from the page, which asks who it is before each of
 * them. Closes, and what is worked out from them, are only read for those who may see that (lib/auth/price-views.ts), by
 * the licence of the prices. For anybody else they are not in what this returns, and nothing says that they could be.
 */
import type { Query } from "@/lib/falcon/db";
import { kindsOf } from "../after/company";
import { LAST_PAGE } from "../data/filters";
import { companyOf, type CompanyRow } from "../data/read";
import { collectedSince, readCompanyEvents } from "../events/read";
import type { EventGroup } from "../events/types";
import type { CompanyRecords, FilesPack } from "../workflows/pack-files";

/** Daily closes of one company, null where it did not trade. `cuts`: places from which the closes cannot be compared with those before. */
export type Closes = { days: string[]; closes: (number | null)[]; cuts: number[]; marks: { at: number; types: string[] }[] };

export type Filed = { day: string; types: string[] };

export type CompanyData = {
  company: Omit<CompanyRow, "cik">;
  /** Null when the database did not answer. `since`: the first day whose filings were read as they came. */
  events: { groups: EventGroup[]; more: boolean; since: string | null } | null;
  /** Null when the files cannot be read, "none" when the company is not in them. `from`: the first day they cover. */
  records: (CompanyRecords & { from: { insider: string; buybacks: string } }) | "none" | null;
  closes?: Closes;
  /** Kinds of events it had, for what came after such events (../after). */
  after?: { cik: string; kinds: ReturnType<typeof kindsOf> };
};

/** The ticker in an address, or null when it cannot be one. Next hands it over as it stands in the address. */
export function tickerIn(param: string): string | null {
  try {
    const text = decodeURIComponent(param).trim();
    return /^[\w.\-/ ]{1,20}$/.test(text) ? text : null;
  } catch {
    return null;
  }
}

type Params = Record<string, string | string[] | undefined>;
export type Shown = { page: number; /** All insider trades and not only the newest. */ all: boolean };

export function readShown(params: Params): Shown {
  const page = Number(params.page);
  return { page: Number.isInteger(page) && page >= 1 && page <= LAST_PAGE ? page : 1, all: params.trades === "all" };
}

/** Null when it has no closes. An event of a day without trading is marked on the next day with it. */
export function closesOf(pack: Pick<FilesPack, "days" | "first" | "length" | "start" | "close" | "breaks">, place: number, filed: Filed[]): Closes | null {
  const [first, start] = [pack.first[place], pack.start[place]];
  const all = Array.from(pack.close.subarray(start, start + pack.length[place]), (n) => (Number.isFinite(n) ? Number(n.toPrecision(7)) : null));
  const closes = all.slice(0, all.findLastIndex((n) => n !== null) + 1);
  if (closes.length < 2) return null;
  const days = pack.days.slice(first, first + closes.length);
  const marks = new Map<number, string[]>();
  for (const { day, types } of filed) {
    const at = day < days[0] ? -1 : days.findIndex((d) => d >= day);
    if (at >= 0) marks.set(at, [...new Set([...(marks.get(at) ?? []), ...types])]);
  }
  return { days, closes, cuts: pack.breaks[place].map((d) => d - first).filter((i) => i > 0 && i < closes.length), marks: [...marks].map(([at, types]) => ({ at, types })).sort((a, b) => a.at - b.at) };
}

/** All days with an event of one company: the page shows only some of them at a time, the chart marks all. */
const filedDays = (query: Query, cik: string) =>
  query<Filed>("select (accepted_at at time zone 'America/New_York')::date::text as day, array_agg(distinct type) as types from falcon.events where cik = $1 group by 1 order by 1", [cik]);

type Asked = { ticker: string; page: number; /** Whether this person may see what comes from prices. */ prices: boolean; query: Query; pack: () => Promise<FilesPack | null>; failed: (what: string) => (error: unknown) => null | Promise<null> };

/** Null when no company has this ticker. Throws when the database does not answer that. */
export async function loadCompany({ ticker, page, prices, query, pack, failed }: Asked): Promise<CompanyData | null> {
  const found = await companyOf(query, ticker);
  if (!found) return null;
  const { cik, ...company } = found;
  const [events, files, filed] = await Promise.all([
    Promise.all([readCompanyEvents(query, cik, page), collectedSince(query)]).then(([shown, since]) => ({ ...shown, since }), failed("events")),
    pack().catch(failed("files")),
    prices ? filedDays(query, cik).catch(failed("marks")) : null,
  ]);
  const place = files?.placeOf(cik) ?? -1;
  const from = (kind: "insider" | "buyback") => files!.periods?.[kind]?.from ?? files!.days[0];
  const closes = prices && files && place >= 0 ? closesOf(files, place, filed ?? []) : null;
  return {
    company,
    events,
    records: !files ? null : place < 0 ? "none" : { ...files.recordsOf(place), from: { insider: from("insider"), buybacks: from("buyback") } },
    ...(closes && { closes }),
    ...(prices && files && place >= 0 && { after: { cik, kinds: kindsOf(files, place) } }),
  };
}

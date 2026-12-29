/**
 * Everything the page of one company shows, but for what takes long (later.ts). The questions come in from the page, which
 * asks who it is before each of them.
 *
 * There are two groups. What companies told SEC is for every account. Closes, and what is worked out from them, are only
 * for those who may see that (lib/auth/price-views.ts), by the licence of the prices: all of it is in `prices`, which is
 * made in one place below. For anybody else nothing of it is read, it is not in what this returns, and no word says so.
 */
import type { Financials } from "@/lib/falcon/financials";
import type { Query } from "@/lib/falcon/db";
import { kindsOf } from "../after/company";
import { LAST_PAGE } from "../data/filters";
import { companyOf, type CompanyRow } from "../data/read";
import { collectedSince, readCompanyEvents } from "../events/read";
import type { EventGroup } from "../events/types";
import { resultsFrom } from "../expected";
import type { CompanyRecords, FilesPack } from "../workflows/pack-files";
import { figuresOf, type Figures } from "./figures";
import INDUSTRIES from "./industries.json";
import { insiderLine, insidersOf } from "./insiders";
import { closesOf, lastCloseOf, pricedFacts, type Closes, type LastClose } from "./prices";
import { projectedOf, type Locked, type Projected } from "./projection";
import { newerOf, upTo } from "./reach";
import { forecastFor, moveAfter, releasesOf, type Forecast, type Move, type Release } from "./results";
import { sheetOf, type Sheet } from "./sheet";
import { standsOut } from "./stands-out";
import { splitsOf } from "./valuation";

export type CompanyData = {
  /** `industry`: SEC's name for what it does, or null. */
  company: Omit<CompanyRow, "cik"> & { industry: string | null };
  out: { id: string; text: string }[];
  /** Null when Falcon has no reports of it. */
  figures: Figures | null;
  /** In words: the report the figures go up to, and that newer results are known. Null when there is none to name. */
  reach: { upTo: string | null; newer: string | null };
  /** `next`: the day its results are expected on. Null when the files cannot be read. */
  results: { next: string | null; releases: Release[] } | null;
  /** Null when the database did not answer. `since`: the first day whose filings were read as they came. */
  events: { groups: EventGroup[]; more: boolean; since: string | null } | null;
  /** Debt and cash. `through`: the last day whose reports were read, null when the files are not there. */
  sheet: { newest: Sheet | null; through: string | null };
  /** Null when the files cannot be read, "none" when the company is not in them. `from`: the first day they cover. */
  records: (Omit<CompanyRecords, "sheet"> & { from: { insider: string; buybacks: string }; /** The last six months in one line. */ line: string | null }) | "none" | null;
  prices?: Prices;
};
export type Prices = {
  /** Null when it has no closes. */
  last: LastClose | null;
  chart: (Closes & { left: string[] }) | null;
  projection: Projected;
  /** After each of the releases. */
  moves: (Move | null)[];
  forecast: Forecast | null;
  /** Kinds of events it had, for what came after such events (../after). */
  after: { cik: string; kinds: ReturnType<typeof kindsOf> };
};
/** For the parts that come later. It stays on the server: it has the prices. */
export type Later = { pack: FilesPack; place: number; f: Financials | null; newer: string | null };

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
export type Shown = { page: number; /** All events and not only the newest: every page after the first is one of all. */ events: boolean; /** All insider trades. */ trades: boolean };

export function readShown(params: Params): Shown {
  const n = Number(params.page);
  const page = Number.isInteger(n) && n >= 1 && n <= LAST_PAGE ? n : 1;
  return { page, events: page > 1 || params.events === "all", trades: params.trades === "all" };
}

const sicOf = async (query: Query, cik: string) => (await query<{ sic: number | null }>("select sic from falcon.companies where cik = $1", [cik]))[0]?.sic ?? null;

type Asked = {
  ticker: string;
  page: number;
  /** The day in New York. */
  today: string;
  /** Whether this person may see what comes from prices. */
  prices: boolean;
  query: Query;
  pack: () => Promise<FilesPack | null>;
  financials: (cik: string) => Promise<Financials | null>;
  /** The newest locked projection of a company. */
  projection: (query: Query, cik: string) => Promise<Locked | null>;
  failed: (what: string) => (error: unknown) => null | Promise<null>;
};

/** Null when no company has this ticker. Throws when the database does not answer that. */
export async function loadCompany({ ticker, page, today, prices, query, pack, financials, projection, failed }: Asked): Promise<{ data: CompanyData; later: Later | null } | null> {
  const found = await companyOf(query, ticker);
  if (!found) return null;
  const { cik, ...company } = found;
  const [events, sic, files, f, forecast, locked] = await Promise.all([
    Promise.all([readCompanyEvents(query, cik, page), collectedSince(query)]).then(([shown, since]) => ({ ...shown, since }), failed("events")),
    sicOf(query, cik).catch(failed("industry")),
    pack().catch(failed("files")),
    financials(cik).catch(failed("financials")),
    prices ? forecastFor(query, cik, today).catch(failed("forecast")) : null,
    prices ? projection(query, cik).catch(failed("projection")) : null,
  ]);
  const place = files?.placeOf(cik) ?? -1;
  const own = files && place >= 0 ? files : null;
  const releases = own ? releasesOf(own, place) : [];
  const records = own?.recordsOf(place) ?? null;
  const sheet = sheetOf(f, records?.sheet ?? null, today);
  const newer = newerOf(f, releases, records?.sheet ?? null);
  const from = (kind: "insider" | "buyback") => own!.periods?.[kind]?.from ?? own!.days[0];

  const priced = (): { shown: Prices; facts: ReturnType<typeof pricedFacts> | undefined } => {
    const chart = own && closesOf(own, place);
    return {
      shown: {
        last: chart && lastCloseOf(chart, own!.days[own!.days.length - 1]),
        chart,
        projection: own ? projectedOf(locked, chart, splitsOf(own, place)) : { none: "There is no projection: Falcon has no prices of this company." },
        moves: own ? releases.map((r) => moveAfter(own, place, r.at)) : [],
        forecast,
        after: { cik, kinds: own ? kindsOf(own, place) : [] },
      },
      facts: own ? pricedFacts(own, place, f, chart, releases) : undefined,
    };
  };
  const { shown, facts } = prices ? priced() : { shown: undefined, facts: undefined };
  const filed = own ? own.recorded.filter((e) => e.company === place && e.type !== "insider") : [];
  return {
    data: {
      company: { ...company, industry: (INDUSTRIES as Record<string, string>)[sic ?? ""] ?? null },
      out: standsOut({ today, f, records, sheet, filed, ...(facts && { prices: facts }) }),
      figures: f && figuresOf(f),
      reach: { upTo: f && upTo(f), newer },
      results: files && { next: own && resultsFrom(own, today)(place), releases },
      events,
      sheet: { newest: sheet, through: f?.through ?? records?.through.sheet ?? null },
      records: !files ? null : !records ? "none" : { insider: records.insider, buybacks: records.buybacks, through: records.through, from: { insider: from("insider"), buybacks: from("buyback") }, line: records.through.insider ? insiderLine(insidersOf(records.insider, records.through.insider)) : null },
      ...(shown && { prices: shown }),
    },
    later: own && { pack: own, place, f, newer },
  };
}

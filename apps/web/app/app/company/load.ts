/**
 * What the page of one company shows. `loadCompany` has what it opens with, `loadMore` what stands behind "All events and
 * figures", and what takes long is counted in later.tsx. The questions come in from the page, which asks who it is before
 * each of them.
 *
 * There are two groups. What companies told SEC is for every account. Closes, and what is worked out from them, are only
 * for those who may see that (lib/auth/price-views.ts), by the licence of the prices: all of it is in `prices`, which is
 * made in one place below. The Falcon Forecast is a key of its own, `forecast`, because fewer may see it. For anybody else
 * nothing of it is read, it is not in what this returns, and no word says so.
 */
import type { Financials } from "@/lib/falcon/financials";
import type { Query } from "@/lib/falcon/db";
import { kindsOf } from "../after/company";
import { LAST_PAGE } from "../data/filters";
import { companyOf, type CompanyRow } from "../data/read";
import { collectedSince, readCompanyEvents } from "../events/read";
import type { EventGroup } from "../events/types";
import type { ShownForecast } from "../forecast/types";
import { resultsFrom } from "../expected";
import { numbersOf } from "../numbers/read";
import type { Reading } from "../numbers/types";
import type { CompanyRecords, FilesPack } from "../workflows/pack-files";
import { figuresOf, type Figures } from "./figures";
import INDUSTRIES from "./industries.json";
import { insidersOf, type Insiders } from "./insiders";
import { marksOf, type Mark } from "./marks";
import { closesOf, lastCloseOf, pricedFacts, type Closes, type LastClose } from "./prices";
import { newerOf, upTo } from "./reach";
import { forecastFor, moveAfter, releasesOf, type Forecast as NextMove, type Move, type Release } from "./results";
import { sheetOf, type Sheet } from "./sheet";
import { standsOut } from "./stands-out";
import { countMayBeOld, splitsOf } from "./valuation";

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
  /** From when on its forms 8-K are there, where results and buybacks come from. `since`: the first day of its prices, which need not be its first on the market. "none": a foreign company files others, or it is not in the files. */
  filings: "all" | { since: string } | "none";
  /** Debt and cash. `through`: the last day whose reports were read, null when the files are not there. */
  sheet: { newest: Sheet | null; through: string | null };
  /** Null when the files cannot be read, "none" when the company is not in them. `from`: the first day they cover. */
  records: (Omit<CompanyRecords, "sheet"> & { from: { insider: string; buybacks: string }; /** The last six months. */ lately: Insiders | null }) | "none" | null;
  prices?: Prices;
  forecast?: ShownForecast;
};
/** Null when the database did not answer. `since`: the first day whose filings were read as they came. */
export type Events = { groups: EventGroup[]; more: boolean; since: string | null } | null;
export type More = { events: Events; /** How large the next move after results may be. */ nextMove?: NextMove | null };
export type Prices = {
  /** Null when it has no closes. */
  last: LastClose | null;
  /** Null when there are not two days to draw a line between. */
  chart: (Closes & { marks: Mark[] }) | null;
  /** After each of the releases. */
  moves: (Move | null)[];
  /** Kinds of events it had, for what came after such events (../after). */
  after: { cik: string; kinds: ReturnType<typeof kindsOf> };
  /** "The numbers". Only there once one of them is clear (../numbers/read.ts). */
  numbers?: Reading[];
};
/** For the parts that come later. It stays on the server: it has the prices. */
export type Later = { pack: FilesPack; place: number; f: Financials | null };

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
  /** The newest locked Falcon Forecast of a company. Null when this person may not see one. */
  forecast: ((query: Query, cik: string) => Promise<ShownForecast>) | null;
  failed: (what: string) => (error: unknown) => null | Promise<null>;
};

/** Null when no company has this ticker. Throws when the database does not answer that. */
export async function loadCompany({ ticker, today, prices, query, pack, financials, forecast, failed }: Omit<Asked, "page">): Promise<{ data: CompanyData; cik: string; later: Later | null } | null> {
  const found = await companyOf(query, ticker);
  if (!found) return null;
  const { cik, ...company } = found;
  const [sic, files, f, locked] = await Promise.all([
    sicOf(query, cik).catch(failed("industry")),
    pack().catch(failed("files")),
    financials(cik).catch(failed("financials")),
    prices && forecast ? forecast(query, cik).catch(failed("forecast")) : null,
  ]);
  const place = files?.placeOf(cik) ?? -1;
  const own = files && place >= 0 ? files : null;
  const releases = own ? releasesOf(own, place) : [];
  const records = own?.recordsOf(place) ?? null;
  const sheet = sheetOf(f, records?.sheet ?? null, today);
  const newer = newerOf(f, releases, records?.sheet ?? null);
  const from = (kind: "insider" | "buyback") => own!.periods?.[kind]?.from ?? own!.days[0];

  const priced = (): { shown: Prices; facts: ReturnType<typeof pricedFacts> | undefined } => {
    const closes = own && closesOf(own, place);
    const numbers = own && numbersOf(own, place);
    return {
      shown: {
        last: closes && lastCloseOf(closes, own!.days[own!.days.length - 1]),
        chart: closes && closes.days.length > 1 ? { ...closes, marks: marksOf(own!, place, closes, f) } : null,
        moves: own ? releases.map((r) => moveAfter(own, place, r.at)) : [],
        after: { cik, kinds: own ? kindsOf(own, place) : [] },
        ...(numbers && { numbers }),
      },
      facts: own ? pricedFacts(own, place, f, closes, releases) : undefined,
    };
  };
  // Filings from before its first price are not in the files.
  const filings = !own || f?.foreign ? "none" : own.first[place] > 0 ? { since: own.days[own.first[place]] } : "all";
  const { shown, facts } = prices ? priced() : { shown: undefined, facts: undefined };
  const filed = own ? own.recorded.filter((e) => e.company === place && e.type !== "insider") : [];
  return {
    data: {
      company: { ...company, industry: (INDUSTRIES as Record<string, string>)[sic ?? ""] ?? null },
      out: standsOut({ today, f, records, sheet, filed, ...(facts && { prices: facts }) }),
      figures: f && figuresOf(f),
      reach: { upTo: f && upTo(f), newer },
      filings,
      results: files && { next: own && resultsFrom(own, today)(place), releases },
      sheet: { newest: sheet, through: f?.through ?? records?.through.sheet ?? null },
      records: !files ? null : !records ? "none" : { insider: records.insider, buybacks: records.buybacks, through: records.through, from: { insider: from("insider"), buybacks: from("buyback") }, lately: records.through.insider ? insidersOf(records.insider, records.through.insider) : null },
      ...(shown && { prices: shown }),
      ...(prices && forecast && { forecast: stillStands(locked, own, place, f) }),
    },
    cik,
    later: own && { pack: own, place, f },
  };
}

/**
 * A forecast is locked in the shares of its day. After a split its prices are of other shares, and it waits for the next one.
 * The AI's is not made anew each week, so whether the number of shares is still good is asked here.
 */
function stillStands(locked: ShownForecast | null, pack: FilesPack | null, place: number, f: Financials | null): ShownForecast {
  if (!locked) return { none: "it could not be read" };
  if ("none" in locked || !pack) return locked;
  const { days, splits, breaks } = splitsOf(pack, place);
  return [...splits.map(([d]) => d), ...breaks].some((d) => days[d] > locked.day) ? { none: "a split since the last one" } : locked.ai && countMayBeOld(pack, place, f) ? { none: "the number of shares may be out of date" } : locked;
}

/** What stands behind "All events and figures" and needs the database. */
export async function loadMore({ cik, page, today, prices, query, failed }: Pick<Asked, "page" | "today" | "prices" | "query" | "failed"> & { cik: string }): Promise<More> {
  const [events, nextMove] = await Promise.all([
    Promise.all([readCompanyEvents(query, cik, page), collectedSince(query)]).then(([shown, since]) => ({ ...shown, since }), failed("events")),
    prices ? forecastFor(query, cik, today).catch(failed("next move")) : null,
  ]);
  return { events, ...(prices && { nextMove }) };
}

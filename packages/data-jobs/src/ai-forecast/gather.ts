/**
 * Everything that is known of a company at the close of one day, as items with a date and a link. All of it is free: SEC,
 * the Treasury, the Fed's and the labor bureau's calendars, and Finnhub's list of news.
 *
 * THE MOMENT is the close that the forecast starts from. What came after it, also in the same evening, waits for the next
 * one: the price it starts from cannot hold it, and a forecast that knew of it would look better than it is.
 *
 * NEWS is its headline, publisher, day and link, never the text of an article: Finnhub's terms say nothing of an AI.
 */

import fs from "node:fs";
import path from "node:path";
import { buildHeadline, extractPdufa, filingDocumentText, filingFolder, filingIndexUrl, htmlBlocks, parseHeader, pickDocuments, pressRelease, withoutClickbait, type MarketEvent, type NewsRow } from "@falcon/collectors";
import { addDays, closeMinute, nyInstant } from "../calendar.ts";
import type { Filings, Fitted, Site } from "../price-forecast.ts";
import { dayOf, formulaItem, reportItems, sectorItem, similarItem, universeAt, type Full, type Listed, type Universe } from "./business.ts";
import { isImportant } from "./due.ts";
import type { Company, Input, Item } from "./inputs.ts";

export const cutOf = (day: string): number => nyInstant(day, closeMinute(day));

/** Asks the network, and is an invented one in the tests. `get` gives null for what is not there. */
export type Net = { get: (url: string) => Promise<string | null>; news: (tickers: string[], days: number) => Promise<NewsRow[]>; macro: () => Promise<MarketEvent[]> };

const FILING_DAYS = 100;
const MOST_FILINGS = 10;
const EVENTS = /^(8-K|6-K|SC 13D|SCHEDULE 13D|425$|SC TO-T|SC 14D9)/;
const REPORTS = /^(10-K|10-Q|20-F|40-F)/;
const OFFERS = /^(S-1|S-3|F-1|F-3|424B[13457]$)/;
const LATE = /^NT (10-K|10-Q|20-F)/;
const MOST_OFFERS = 2;
/** Votes at a meeting, bylaws, a code of ethics, and the list of exhibits. */
const DULL = new Set(["5.03", "5.05", "5.07", "9.01"]);
/** Characters of a filing. The newest results are read further than the others. */
const [RELEASE, OTHER] = [12_000, 2_500];

export type Listing = { accession: string; at: number; form: string; items: string[] };
type Columns = { accessionNumber: string[]; acceptanceDateTime: string[]; form: string[]; items: string[] };

export const isResults = (f: Pick<Listing, "form" | "items">): boolean => /^8-K/.test(f.form) && f.items.includes("2.02");

/** The filings that can matter, newest first, from SEC's list of a company. `reported`: those whose figures are given already. Pure. */
export function worthReading(c: Columns, moment: number, reported: ReadonlySet<string>): Listing[] {
  const all = c.form
    .map((form, i): Listing => ({ accession: c.accessionNumber[i]!, at: Date.parse(c.acceptanceDateTime[i]!), form, items: (c.items[i] ?? "").split(",").filter(Boolean) }))
    .filter((f) => f.at < moment && f.at >= moment - FILING_DAYS * 86_400_000 && !reported.has(f.accession))
    .filter((f) => EVENTS.test(f.form) || REPORTS.test(f.form) || OFFERS.test(f.form) || LATE.test(f.form))
    .filter((f) => !/^8-K/.test(f.form) || !f.items.length || f.items.some((i) => !DULL.has(i)))
    .sort((a, b) => b.at - a.at);
  const offers = new Set(all.filter((f) => OFFERS.test(f.form)).slice(0, MOST_OFFERS));
  const kept = all.filter((f) => !OFFERS.test(f.form) || offers.has(f));
  const first = kept.slice(0, MOST_FILINGS);
  // The last results stay in, however many filings came after them.
  const results = kept.find(isResults);
  return results && !first.includes(results) ? [...first.slice(0, -1), results] : first;
}

export type Read = { headline: string; /** Of the press release, or of the filing itself. */ text: string };
/** What a filing says. It never changes, so it is kept in `kept`. */
export async function readFiling(net: Pick<Net, "get">, kept: string | null, company: Company, f: Listing): Promise<Read> {
  const file = kept && path.join(kept, `${f.accession}.json`);
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as Read;
  const folder = filingFolder(String(company.cik), f.accession);
  const page = await net.get(`${folder}${f.accession}-index-headers.html`);
  const documents = page === null ? [] : pickDocuments(f.form, folder, parseHeader(page).documents);
  const said = EVENTS.test(f.form) ? (documents.slice(1).find((d) => /^EX-99\.?0?1\b/i.test(d.type)) ?? documents[1]) : undefined;
  const at = REPORTS.test(f.form) ? undefined : (said ?? documents[0]);
  const raw = at && (await net.get(at.url));
  const text = raw ? filingDocumentText(raw, { form: f.form, primary: at === documents[0] }).replace(/[^\S\n]+/g, " ").replace(/\n{2,}/g, "\n").trim() : "";
  const read = { headline: buildHeadline({ ticker: company.ticker, company: company.name, form: f.form, items: f.items, title: raw && said ? pressRelease(htmlBlocks(raw)).title : null }), text };
  if (file && (text || REPORTS.test(f.form))) {
    fs.mkdirSync(kept!, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(read));
  }
  return read;
}

const VIEW = /\b(outlook|guidance|expects?|expected|anticipates?|forecasts?|targets?|sees|raises?|raised|reaffirm\w*|lowers?|lowered|withdr[ae]w\w*)\b/i;
const AHEAD = /\b(fiscal|full[- ]year|year[- ]end|quarter|20\d\d|FY\d*|range|between|approximately)\b/i;
const LAWYERS = /forward[- ]looking|actual results|undue reliance|safe harbor|risks and uncertainties|conference call|webcast|dial[- ]in/i;
const [MOST_SENTENCES, LONGEST] = [8, 320];
/** The sentences of a release that look ahead with a number in them. Pure. */
export const guidanceIn = (text: string): string[] =>
  [...new Set(text.split(/\n|(?<=[.!?])\s+(?=[A-Z"“])/).map((s) => s.trim()))].filter((s) => s.length >= 30 && s.length <= LONGEST && /\d/.test(s) && VIEW.test(s) && AHEAD.test(s) && !LAWYERS.test(s)).slice(0, MOST_SENTENCES);

/** Whole lines up to so many characters. Pure. */
const upTo = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, Math.max(text.lastIndexOf("\n", most), most - 400)).trim()} [cut here]`);

const DUE = [
  ["LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths", "12 months after"],
  ["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo", "the second year after"],
  ["LongTermDebtCurrent", "12 months after, as part of the balance sheet"],
] as const;
type Fact = { end: string; val: number; accn: string; form: string; filed: string };
/** Debt that falls due, as the newest report has it. The balance sheet's own line only when there is no table of it. */
async function debtItems(net: Net, cik: number, day: string): Promise<Item[]> {
  const out: Item[] = [];
  for (const [tag, within] of DUE) {
    if (tag === "LongTermDebtCurrent" && out.length) break;
    const text = await net.get(`https://data.sec.gov/api/xbrl/companyconcept/CIK${String(cik).padStart(10, "0")}/us-gaap/${tag}.json`);
    const facts = text === null ? [] : ((JSON.parse(text) as { units: { USD?: Fact[] } }).units.USD ?? []);
    // The day of filing has no hour, so the day of the forecast itself is left out.
    const last = facts.filter((f) => f.filed < day && f.end >= addDays(day, -400)).sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed)).at(-1);
    if (last) out.push({ id: `debt-due-${out.length + 1}`, type: "debt-due", date: last.filed, link: filingIndexUrl(String(cik), last.accn), cik, about: "company", title: "Debt that falls due", data: { amount: last.val, due_within: `${within} ${last.end}`, as_of: last.end, form: last.form } });
  }
  return out;
}

const COLUMNS = { months_3: "3 Mo", year_1: "1 Yr", years_2: "2 Yr", years_10: "10 Yr" } as const;
/** The Treasury's own table: the last day before `day`, since that day's own comes in the evening, and a year earlier. Pure. */
export function ratesItem(csvs: readonly string[], day: string): Item | null {
  const rows = csvs.flatMap((csv) => {
    const [head, ...lines] = csv.trim().split(/\r?\n/).map((l) => l.replaceAll('"', "").split(","));
    return lines.map((l) => {
      const [m, d, y] = l[0]!.split("/");
      return { day: `${y}-${m}-${d}`, ...(Object.fromEntries(Object.entries(COLUMNS).map(([k, name]) => [k, ((v) => (v ? Number(v) : null))(l[head!.indexOf(name)])])) as Record<keyof typeof COLUMNS, number | null>) };
    });
  }).sort((a, b) => (a.day < b.day ? -1 : 1));
  const before = (d: string) => rows.findLast((r) => r.day < d && r.day >= addDays(d, -10));
  const now = before(day);
  if (!now) return null;
  const { day: date, ...rates } = now;
  return { id: "rates", type: "rates", date, link: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve", cik: null, about: "market", title: "Interest rates of the US Treasury", data: { ...rates, a_year_before: before(addDays(date, -364)) ?? null } };
}

const EVENT_DAYS = 100;
/** What the Fed and the labor bureau have on their calendars. Pure. */
export const macroItems = (events: readonly MarketEvent[], day: string): Item[] => {
  const seen = new Map<string, number>();
  return events
    .filter((e) => e.type === "macro" && e.date > day && e.date <= addDays(day, EVENT_DAYS))
    .sort((a, b) => a.date.localeCompare(b.date))
    // The next two of each kind say enough.
    .filter((e) => ((n) => (seen.set(e.title.split(",")[0]!, n), n <= 2))((seen.get(e.title.split(",")[0]!) ?? 0) + 1))
    .map((e) => ({ id: `event-${e.id.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`, type: "event", date: day, link: e.sourceUrl, cik: null, about: "market", title: `${e.title}, ${e.date}`, data: { kind: "economy", on: e.date, what: e.title, certainty: "on the agency's calendar" } }));
};

const [NEWS_DAYS, MOST_NEWS] = [30, 25];
/** All headlines about the company of the last 30 days, the newest first. Pure. */
const newsOf = (rows: readonly NewsRow[], company: Company, moment: number): NewsRow[] =>
  withoutClickbait([...rows].filter((r) => r.symbols.includes(company.ticker) && Date.parse(r.publishedAt) < moment && Date.parse(r.publishedAt) >= moment - NEWS_DAYS * 86_400_000).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)));
/** Headlines only. Of a large company the newest 25 are two days: the important ones of the 30 days come first, then the newest. Pure. */
export const newsItems = (rows: readonly NewsRow[], company: Company, moment: number): Item[] => {
  const all = newsOf(rows, company, moment);
  const kept = new Set([...all.filter((r) => isImportant(r.headline)), ...all.filter((r) => !isImportant(r.headline))].slice(0, MOST_NEWS));
  return all
    .filter((r) => kept.has(r))
    .map((r) => ({ id: `news-${r.id}`, type: "news", date: dayOf(Date.parse(r.publishedAt)), link: r.url, cik: company.cik, about: "company", title: `${r.headline} (${r.source})`, data: { headline: r.headline, publisher: r.source } }));
};

export type Upcoming = { sessions: string[]; company: number[]; at: number[]; day: number[] };
/** Falcon's own estimate of the day of the next results, by the newest release before the moment. `place`: of the company in the pack. Pure. */
export function resultsItem(u: Upcoming, place: number, cik: number, day: string, moment: number): Item | null {
  const last = u.company.findLastIndex((c, i) => c === place && u.at[i]! * 1000 < moment);
  const on = last < 0 || u.day[last]! < 0 ? null : u.sessions[u.day[last]!]!;
  if (!on || on <= day) return null;
  return { id: "event-results", type: "event", date: dayOf(u.at[last]! * 1000), link: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=8-K`, cik, about: "company", title: `Next results, expected ${on}`, data: { kind: "next results", on, what: null, certainty: "estimated from the days of earlier results, not announced" } };
}

/** What is the same for every company of a run. */
export type Common = {
  day: string;
  moment: number;
  universe: Universe;
  /** The site's reader of what companies told SEC. */
  full: (cik: number) => Promise<Full | null>;
  site: Pick<Site, "known">;
  params: Fitted;
  places: ReadonlyMap<number, number>;
  upcoming: Upcoming | null;
  market: Item[];
  /** Null: the news could not be asked for. */
  news: NewsRow[] | null;
};

const NEVER = ["Options: the slot is there, no data yet", "Court cases, unless a filing or a headline names one", "What analysts expect", "The day of the next results as the company announced it", "Calls with analysts, and what a report says beyond its figures"];

/** Everything of one company, and what there is nothing of. */
export async function gather(net: Net, c: Common, company: Omit<Company, "industry">, kept: string | null): Promise<Input> {
  const { day, moment } = c;
  const { cik } = company;
  const list = await net.get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
  if (list === null) throw new Error(`SEC has no filings of ${company.ticker}`);
  const { filings, sicDescription } = JSON.parse(list) as { filings: { recent: Columns }; sicDescription?: string };
  const who: Company = { ...company, industry: sicDescription || null };
  const f = await c.full(cik);
  const reports = f ? reportItems(f, cik, moment, c.site) : [];
  const accession = (i: Item) => i.id.replace(/^results-/, "");
  const read = await (async () => {
    const out: Array<Listing & Read> = [];
    for (const one of worthReading(filings.recent, moment, new Set(reports.filter((i) => i.type === "results").map(accession)))) out.push({ ...one, ...(await readFiling(net, kept, who, one)) });
    return out;
  })();
  const newest = read.find(isResults);
  const of = (x: Listing) => ({ date: dayOf(x.at), link: filingIndexUrl(String(cik), x.accession), cik, about: "company" as const });
  const told = read.map((x): Item => ({ ...of(x), id: `${isResults(x) ? "release" : "filing"}-${x.accession}`, type: "filing", title: x.headline, data: { form: x.form, headline: x.headline, text: upTo(x.text, x === newest ? RELEASE : OTHER) || null } }));
  const guidance = read.filter((x) => isResults(x) || /^6-K/.test(x.form)).map((x) => ({ x, sentences: guidanceIn(x.text) })).find((g) => g.sentences.length);
  const looks: Item[] = guidance ? [{ ...of(guidance.x), id: `guidance-${guidance.x.accession}`, type: "guidance", title: `What the company expects: ${guidance.x.headline}`, data: { sentences: guidance.sentences } }] : [];
  const fda = new Map(read.flatMap((x) => extractPdufa(x.text).filter((p) => p.date > day).map((p) => [p.date, { x, p }] as const)));
  const approvals = [...fda.values()].map(({ x, p }): Item => ({ ...of(x), id: `event-fda-${p.date}`, type: "event", title: `FDA decision expected ${p.date}`, data: { kind: "approval", on: p.date, what: p.drug, certainty: "as the company said in this filing" } }));
  const debt = await debtItems(net, cik, day);
  const news = c.news && newsItems(c.news, who, moment);
  const unsent = (c.news ? newsOf(c.news, who, moment).length : 0) - (news?.length ?? 0);
  const results = c.upcoming && c.places.has(cik) ? resultsItem(c.upcoming, c.places.get(cik)!, cik, day, moment) : null;
  const [formula, sector, similar] = [f && formulaItem(c.universe, cik, f, c.params, day, moment, c.site), sectorItem(c.universe, cik, day), similarItem(c.universe, cik, day)];
  const missing: Array<[string, unknown]> = [
    ["Figures of the company", reports.length], ["Recent filings", told.length], ["Guidance: none was found in the filings", looks.length], ["Debt that falls due: the company gives no table of it that can be read", debt.length],
    [news ? "News: no headlines about the company in 30 days" : "News: it could not be read", news?.length], ["An expected day of the next results", results], ["Dates of approvals: none was found in the filings", approvals.length], [`News: ${unsent} more headlines of these 30 days`, unsent === 0],
    ["What the formula expects of the business: it needs two years of figures in dollars", formula], ["Companies of its sector", sector], ["Similar companies", similar],
    ["Interest rates", c.market.some((i) => i.type === "rates")], ["The calendar of the economy", c.market.some((i) => i.type === "event")],
  ];
  return { company: who, day, items: [...reports, ...debt, ...told, ...looks, ...(news ?? []), ...(results ? [results] : []), ...approvals, ...c.market, ...[sector, similar, formula].flatMap((i) => i ?? [])], missing: [...missing.flatMap(([name, there]) => (there ? [] : [name])), ...NEVER] };
}

/** The companies of a pack with everything of them that is the same for all. Reads files of the pack only. */
export async function readUniverse(file: string, listed: readonly Listed[], moment: number): Promise<Pick<Common, "universe" | "full" | "site">> {
  const site = (await import(new URL("../../../../apps/web/lib/falcon/financials.ts", import.meta.url).href)) as Pick<Site, "known"> & { readFinancials: (file: string, cik: number) => Promise<Full | null> };
  const filings = new Map<number, Filings>();
  const full = (cik: number) => site.readFinancials(file, cik);
  for (const { cik } of listed) {
    const f = await full(cik);
    // Only what is asked for: all of it, of 5,000 companies, is a gigabyte.
    if (f) filings.set(cik, { kind: f.kind, foreign: f.foreign, reports: f.reports, rows: f.rows.flatMap(({ figure, end, months, value, currency, at }) => (["revenue", "netIncome", "impairment", "equity"].includes(figure) ? [{ figure, end, months, value, currency, at }] : [])) } as unknown as Filings);
  }
  return { universe: universeAt(listed, filings, moment, site), full, site };
}

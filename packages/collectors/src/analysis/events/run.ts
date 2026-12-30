/**
 * The event catcher: `collect filings` rows in, the filings that could move
 * a stock out, each with the rule that matched, a sentence of evidence, its
 * times, the price move and whether news was found. No model, no paid data,
 * nothing stored. It does not say where a price goes; that is not tested.
 *
 *   1. rules (judge.ts, rules.ts) on the filing's main document,
 *   2. late-filing notices, which `collect filings` does not read (late.ts),
 *   3. daily closes from Yahoo (prices.ts),
 *   4. Finnhub company news from the event date on (news.ts).
 */

import { nyToday, type CikMap } from "../../shared/edgar.ts";
import { readData } from "../../shared/data.ts";
import { HttpError, secGet } from "../../shared/http.ts";
import { addDays } from "../../shared/abnormal.ts";
import { YahooPriceSource } from "../../shared/yahoo-history.ts";
import { dropWithoutReading, judge, type Filing, type Happened, type Match } from "./judge.ts";
import { lateNotices } from "./late.ts";
import { checkNews, notChecked, type NewsCheck, type RawArticle } from "./news.ts";
import { movedLittle, priceMove, type Close, type PriceMove } from "./prices.ts";
import { SIZE, type Strength } from "./rules.ts";

export type SizeGroup = "small" | "mid" | "large" | "unknown";

export type EventRow = {
  accession: string;
  ticker: string;
  symbols: string[];
  company: string;
  form: string;
  amendment: boolean;
  items: string[];
  type: string;
  strength: Strength;
  /** The rule that matched ("item 4.02", "8.01 phrase: buyback", "form NT 10-Q"). */
  rule: string;
  reason: string;
  /** One sentence copied from the filing; null when none could be read. */
  evidence: string | null;
  /** The other rules the filing matched. */
  also: Match[];
  url: string;
  documentUrl: string | null;
  /** The press release and the second exhibit, when the filing has them. */
  ex991: string | null;
  ex992: string | null;
  happened: Happened;
  /** When SEC accepted the filing. */
  acceptedAt: string;
  /** When we saw it, and what that time is: a filing read later was not seen at its time. */
  seenAt: string;
  seenBasis: "given with the filing" | "time of this run";
  size: { group: SizeGroup; marketCapUsdBn: number | null; asOf: string };
  price: PriceMove | null;
  priceSource: string;
  news: NewsCheck;
  /** The time price and news were judged at: this run, or `asKnownHours` after acceptance. */
  judgedAsOf: string;
  fresh: boolean;
};

export type DroppedRow = { accession: string; ticker: string; company: string; form: string; items: string[]; headline: string; url: string; documentUrl: string | null; acceptedAt: string; reason: string };

export type EventsOptions = {
  /** Rows of `collect filings`. */
  filings: readonly Filing[];
  /** Accessions already judged: left out. */
  seen?: Iterable<string>;
  /** SEC's CIK list, to add the late-filing notices of the filings' days; without it they are left out. */
  ciks?: CikMap;
  /** Finnhub's articles of a ticker from a day to an instant; without it news is "not checked". */
  news?: (ticker: string, fromDate: string, toMs: number) => Promise<RawArticle[]>;
  /** Judge price and news as they stood this many hours after each filing was accepted, for past filings (default: now). */
  asKnownHours?: number;
  /** Text of a sec.gov URL (default: http.ts secGet, at most 4 a second). */
  get?: (url: string) => Promise<string>;
  /** Daily closes of a ticker, oldest first (default: Yahoo). */
  closes?: (ticker: string, from: string) => Promise<readonly Close[]>;
  onEvent?: (row: EventRow) => void;
  onDropped?: (row: DroppedRow) => void;
  now?: () => number;
  log?: (line: string) => void;
};

export type EventsResult = { events: EventRow[]; dropped: DroppedRow[]; counts: { filings: number; late: number; events: Record<Strength, number>; fresh: number; dropped: number; unread: number } };

type Industry = { generatedAt: string; companies: Record<string, [number, number | null]> };
let industry: Industry | null = null;
const industryOf = (ticker: string) => (industry ??= readData<Industry>("company-industry.json")).companies[ticker.replace(/\./g, "-")] ?? industry.companies[ticker] ?? null;

/** The size group of a market value in US$ billion. Pure. */
export function sizeGroup(capUsdBn: number | null): SizeGroup {
  if (capUsdBn === null) return "unknown";
  return capUsdBn < SIZE.mid ? "small" : capUsdBn < SIZE.large ? "mid" : "large";
}

/** Fresh: strong or medium, news looked for and not found, and a small move. Anything missing is not fresh. Pure. */
export function isFresh(strength: Strength, news: Pick<NewsCheck, "status">, price: Pick<PriceMove, "move" | "normalMove"> | null): boolean {
  return (strength === "strong" || strength === "medium") && news.status === "not found in scanned sources" && movedLittle(price) === true;
}

const PRICE_SOURCE = "Yahoo daily closes, adjusted for splits and dividends";

export async function collectEvents(opts: EventsOptions): Promise<EventsResult> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (() => undefined);
  const get = opts.get ?? ((url: string) => secGet(url));
  const yahoo = new YahooPriceSource();
  const closesOf = opts.closes ?? ((ticker: string, from: string) => yahoo.dailyBars(ticker.replace(/\./g, "-"), from, nyToday(now())));
  const seen = new Set(opts.seen ?? []);
  const input = [...new Map(opts.filings.map((f) => [f.accession, f])).values()];
  const days = input.map((f) => nyToday(Date.parse(f.publishedAt))).sort();
  const late = opts.ciks && days.length ? await lateNotices(days[0]!, days.at(-1)!, opts.ciks, get, log) : [];
  const result: EventsResult = { events: [], dropped: [], counts: { filings: input.length, late: late.length, events: { strong: 0, medium: 0, earnings: 0, unsorted: 0 }, fresh: 0, dropped: 0, unread: 0 } };
  const { counts } = result;

  /** A document's text, or null when it cannot be read. A 403 is SEC's rate limit page: the run stops. */
  const read = async (url: string | undefined): Promise<string | null> => {
    if (!url) return null;
    try {
      return await get(url);
    } catch (err) {
      if (err instanceof HttpError && err.status === 403) throw err;
      log(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };

  const queue = [...input, ...late].filter((f) => !seen.has(f.accession));
  let done = 0;
  for (const f of queue) {
    if (++done % 200 === 0) log(`${done} of ${queue.length} filings judged`);
    const ticker = f.symbols[0] ?? "";
    const facts = industryOf(ticker);
    const sic = facts?.[0] ?? null;
    let doc: string | null = null;
    let release: string | null = null;
    if (!dropWithoutReading(f, sic)) {
      doc = await read(f.documents[0]?.url);
      if (doc === null) counts.unread++;
      if (/^6-K/.test(f.form) || (f.items.some((i) => i === "7.01" || i === "8.01") && !f.items.includes("2.02"))) release = await read(f.documents.find((d) => /^EX-99/i.test(d.type))?.url);
    }
    const d = judge(f, sic, doc, release, facts?.[1] ?? null);
    if (!d.kept) {
      counts.dropped++;
      const row: DroppedRow = { accession: f.accession, ticker, company: f.company, form: f.form, items: f.items, headline: f.headline, url: f.url, documentUrl: f.documents[0]?.url ?? null, acceptedAt: f.publishedAt, reason: d.reason };
      result.dropped.push(row);
      opts.onDropped?.(row);
      continue;
    }

    const [main, ...also] = d.matches as [Match, ...Match[]];
    const accepted = Date.parse(f.publishedAt);
    const asOf = opts.asKnownHours === undefined ? now() : Math.min(now(), accepted + opts.asKnownHours * 3_600_000);
    const acceptedDay = nyToday(accepted);
    let price: PriceMove | null = null;
    try {
      price = priceMove(await closesOf(ticker, addDays(acceptedDay, -150)), accepted, asOf);
    } catch (err) {
      log(`${ticker} prices: ${err instanceof Error ? err.message : String(err)}`);
    }
    let news = notChecked(opts.news ? "unsorted filings are not checked" : "no news source given");
    if (opts.news && main.strength !== "unsorted") {
      // An event date after the acceptance is a typing slip on the cover; the acceptance day stands in for it, as for a missing one.
      const from = d.happened.date && d.happened.date <= acceptedDay ? d.happened.date : acceptedDay;
      try {
        news = checkNews(await opts.news(ticker, from, asOf), { ticker, company: f.company, fromDate: from, toMs: asOf, checkedAtMs: now() });
      } catch (err) {
        news = notChecked(err instanceof Error ? err.message : String(err));
      }
    }
    const exhibit = (n: 1 | 2) => f.documents.find((x) => new RegExp(`^EX-99\\.?0?${n}\\b`, "i").test(x.type))?.url ?? null;
    const fresh = isFresh(main.strength, news, price);
    const row: EventRow = {
      accession: f.accession,
      ticker,
      symbols: f.symbols,
      company: f.company,
      form: f.form,
      amendment: f.form.endsWith("/A"),
      items: f.items,
      type: main.type,
      strength: main.strength,
      rule: main.rule,
      reason: main.reason,
      evidence: main.evidence,
      also,
      url: f.url,
      documentUrl: f.documents[0]?.url ?? null,
      ex991: exhibit(1) ?? f.documents.find((x) => /^EX-99$/i.test(x.type))?.url ?? null,
      ex992: exhibit(2),
      happened: d.happened,
      acceptedAt: f.publishedAt,
      seenAt: f.seenAt ?? new Date(now()).toISOString(),
      seenBasis: f.seenAt ? "given with the filing" : "time of this run",
      size: { group: sizeGroup(facts?.[1] ?? null), marketCapUsdBn: facts?.[1] ?? null, asOf: industry!.generatedAt },
      price,
      priceSource: PRICE_SOURCE,
      news,
      judgedAsOf: new Date(asOf).toISOString(),
      fresh,
    };
    counts.events[main.strength]++;
    if (fresh) counts.fresh++;
    result.events.push(row);
    opts.onEvent?.(row);
  }
  return result;
}

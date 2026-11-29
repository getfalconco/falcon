/**
 * `ipo_pricing(ticker)`: how a company's IPO went. The offer terms come from
 * its final IPO prospectus on EDGAR (the 424B4, or a 424B1 / 424B3 when that
 * is what was filed): offer price, shares offered, gross proceeds, the
 * over-allotment option, the underwriters and the pricing date. The first
 * trading day (open, high, low, close, volume) and the latest close come from
 * the price sources `history` uses (Databento daily bars, Yahoo's daily chart
 * when Databento lacks the day), and the moves against the offer price are
 * computed here. The offer price is only ever read from the prospectus.
 *
 * A listing without a priced prospectus (a direct listing, a SPAC unit IPO,
 * a merger listing) is named as such when the filings show it. Pure helpers
 * (parseIpoProspectus, parseUnderwriters, firstTradingDay, ipoMoves) are
 * exported for tests.
 */

import { DATABENTO_LABEL, databentoBars } from "./databento";
import { barsFromChart } from "./history";
import { archiveBase, companyForTicker, documentText, fullTextSearch, secText, submissions, type Recent } from "./sec";
import { ToolError, addDays, displayName, nyParts, round, type DeskToolContext } from "./util";
import { yahooChart } from "./yahoo";

export const IPO_TOOL_NAME = "ipo_pricing";

/** Forms that can be the final IPO prospectus, best first. */
const FINAL_FORMS = ["424B4", "424B1", "424B3"] as const;
/** Prospectuses read at most per call (each is about 1 MB). */
const MAX_DOCS = 2;
/** Calendar days after the expected first trading day within which the first bar still counts as that day. */
const FIRST_DAY_SLACK = 6;

/* ------------------------------------------------------------------ parsing (pure) */

export type IpoKind = "ipo" | "spac" | "direct_listing" | "unknown";

export type IpoTerms = {
  kind: IpoKind;
  /** Per share, ADS or unit, as printed on the cover. */
  price: number | null;
  unit: "share" | "ADS" | "unit";
  /** The cover text the price was read from, word for word. */
  priceQuote: string | null;
  priceBasis: "cover sentence" | "cover table" | null;
  sharesTotal: number | null;
  sharesByCompany: number | null;
  sharesBySellers: number | null;
  optionShares: number | null;
  /** The cover table's total for the public offering price, when it has one. */
  grossProceeds: number | null;
  pricingDate: string | null;
  /** "Prospectus dated ..." or "The date of this prospectus is ..." as printed. */
  dateQuote: string | null;
  tradingStart: string | null;
  deliveryDate: string | null;
  symbol: string | null;
  exchange: string | null;
  underwriters: { name: string; shares: number | null }[];
};

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "October 29, 2026" -> "2026-10-29"; null when it is not a date. Pure. */
export function isoDate(s: string | undefined): string | null {
  const m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s*(\d{4})$/.exec((s ?? "").trim());
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.startsWith(m[1]!.toLowerCase().slice(0, 3)));
  const day = Number(m[2]);
  if (month < 0 || day < 1 || day > 31) return null;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const toNum = (s: string | undefined): number | null => {
  if (!s) return null;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

const UNIT = /(shares?|American Depositary Shares?|ADSs?|units?)/i;
const unitOf = (s: string | undefined): IpoTerms["unit"] => (!s ? "share" : /unit/i.test(s) ? "unit" : /ADS|Depositary/i.test(s) ? "ADS" : "share");
const DATE = /([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s*\d{4})/;

/** The cover page as one line (tables read as cells joined by |): the first 15,000 characters. */
function coverOf(text: string): string {
  return text.slice(0, 15_000).replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ");
}

/** The sentence around index `at` in `flat`, trimmed to at most 400 characters. */
function sentenceAt(flat: string, at: number, end: number): string {
  const start = Math.max(flat.lastIndexOf(". ", at) + 2, flat.lastIndexOf("|", at) + 1, at - 300, 0);
  const stop = flat.indexOf(".", end);
  return flat.slice(start, stop > 0 && stop - end < 100 ? stop + 1 : end).trim();
}

/**
 * The underwriters and their allocations from the underwriting table ("Underwriter | Number of Shares", then a name
 * and a number per row, ending at "Total"), in table order. Rows may be one per line or one cell per line. Pure.
 */
export function parseUnderwriters(text: string): { name: string; shares: number | null }[] {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!/^(underwriters?|name)\b/i.test(lines[i]!.trim())) continue;
    const head = lines
      .slice(i, i + 3)
      .join("|")
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);
    if (!/^(underwriters?|name)$/i.test(head[0] ?? "") || !/^number\s+of\s+(shares|ADSs|American Depositary|units|common)/i.test(head[1] ?? "")) continue;
    // "Name | Number of shares" is also a director or holder table: it counts only right after text about underwriters.
    if (!/^underwriters?$/i.test(head[0]!) && !/underwrit/i.test(lines.slice(Math.max(0, i - 3), i).join(" "))) continue;
    const cells = lines
      .slice(i, i + 200)
      .join("|")
      .split("|")
      .map((c) => c.replace(/\(\d\)/g, "").trim())
      .filter(Boolean);
    const out: { name: string; shares: number }[] = [];
    let name: string | null = null;
    let total: number | null | undefined;
    for (let j = 2; j < cells.length && out.length < 60; j++) {
      const c = cells[j]!;
      if (/^total\b/i.test(c)) {
        total = toNum(cells[j + 1]?.replace(/\$\s*/, ""));
        break;
      }
      const n = /^[\d,]+$/.test(c) ? toNum(c) : null;
      if (n !== null) {
        if (name) out.push({ name, shares: n });
        name = null;
      } else if (c.length <= 120 && /[A-Za-z]/.test(c) && !/^(number\s+of|table\s+of\s+contents$)/i.test(c)) {
        // A group heading ("Bookrunners", "Co-Managers") is a name with no number after it: the next name replaces it.
        name = c;
      }
    }
    // The rows must add up to the table's total (page numbers and stray rows would not).
    const sum = out.reduce((s, u) => s + u.shares, 0);
    if (out.length && total !== undefined && (total === null || Math.abs(sum - total) <= Math.max(1, total * 0.001))) return out;
  }
  return [];
}

/** The offer terms from a 424B prospectus's text (htmlToText output). Pure. */
export function parseIpoProspectus(text: string): IpoTerms {
  const flat = coverOf(text);
  let price: number | null = null;
  let unit: IpoTerms["unit"] = "share";
  let priceQuote: string | null = null;
  let priceBasis: IpoTerms["priceBasis"] = null;

  // Each pattern captures the price and the unit it is quoted per (either group may be empty).
  const SENTENCES: [RegExp, number, number[]][] = [
    // "The initial public offering price is $15.00 per share", "... price per share of our Class A common stock is $34.00"
    [/(?:initial\s+)?public\s+offering\s+price(?:\s+per\s+(share|ADS|American Depositary Share|unit))?(?:\s+of\s+(?:our|the|each)\s+[^$.|]{0,60}?)?\s+(?:is|of|will\s+be|was)\s+(?:US)?\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:per\s+(share|ADS|American Depositary Share|unit))?/i, 2, [1, 3]],
    // A SPAC: "Each unit has an offering price of $10.00"
    [/each\s+(unit|share|ADS)\s+has\s+an\s+offering\s+price\s+of\s+(?:US)?\$\s?(\d[\d,]*(?:\.\d+)?)/i, 2, [1]],
    [/offering\s+price\s+of\s+(?:US)?\$\s?(\d[\d,]*(?:\.\d+)?)\s+per\s+(share|ADS|American Depositary Share|unit)/i, 1, [2]],
    // "PRICE $34.00 A SHARE"
    [/\bPRICE\s+(?:US)?\$\s?(\d[\d,]*(?:\.\d+)?)\s+(?:A|PER)\s+(SHARE|ADS|UNIT)\b/i, 1, [2]],
  ];
  for (const [re, p, u] of SENTENCES) {
    const m = re.exec(flat);
    if (!m || toNum(m[p]) === null) continue;
    price = toNum(m[p]);
    unit = unitOf(u.map((i) => m[i]).find(Boolean));
    priceQuote = sentenceAt(flat, m.index, m.index + m[0].length);
    priceBasis = "cover sentence";
    break;
  }
  // The cover table: "Initial public offering price | $ | 15.00 | $ | 140,625,000 |" (per share, then total).
  const table = /(?:initial\s+)?public\s+offering\s+price(?:\s*\(\d\))?\s*\|\s*(?:(?:US)?\$\s*\|?\s*)?(\d[\d,]*\.\d+)\s*\|[\s|]*(?:(?:US)?\$\s*\|?\s*)?(\d[\d,]{3,}(?:\.\d+)?)?/i.exec(flat);
  const tablePrice = toNum(table?.[1]);
  if (price === null && tablePrice !== null) {
    price = tablePrice;
    priceQuote = table![0].replace(/\s*\|\s*/g, " | ").trim();
    priceBasis = "cover table";
    const per = /\|\s*Per\s+(Share|ADS|Unit)\s*\|/i.exec(flat);
    unit = unitOf(per?.[1]);
  }
  const tableTotal = toNum(table?.[2]);
  const grossProceeds = tablePrice !== null && price !== null && Math.abs(tablePrice - price) < 1e-9 && tableTotal !== null && tableTotal > price * 100 ? tableTotal : null;

  const head = flat.slice(0, 1_500);
  const sharesTotal = toNum(new RegExp(`(\\d[\\d,]{3,})\\s+${UNIT.source}\\b`, "i").exec(head)?.[1]);
  // "We are offering 9,375,000 shares", "Reddit, Inc. is offering 15,276,527 shares"
  const sharesByCompany = toNum(/\b(?:we\s+are|is)\s+(?:offering|selling)\s+(\d[\d,]{3,})\s+(?:shares|American\s+Depositary|ADSs|units)/i.exec(flat)?.[1]);
  const sharesBySellers = toNum(/selling\s+(?:stockholders?|shareholders?)[^.]{0,160}?(?:offering|selling)\s+(?:an\s+(?:additional|aggregate)\s+(?:of\s+)?)?(\d[\d,]{3,})\s+(?:shares|ADSs|American\s+Depositary)/i.exec(flat)?.[1]);
  const optionShares = toNum(/option[^.]{0,160}?purchase\s+(?:up\s+to\s+)?(?:an\s+)?(?:aggregate\s+of\s+)?(?:additional\s+)?(\d[\d,]{3,})\s+(?:additional\s+)?(?:shares|ADSs|American\s+Depositary|units)/i.exec(flat)?.[1]);

  const dated = new RegExp(`(?:Prospectus\\s+dated|date\\s+of\\s+this\\s+prospectus\\s+is)\\s+${DATE.source}`, "i").exec(flat);
  let pricingDate = isoDate(dated?.[1]);
  let dateQuote = dated ? dated[0].trim() : null;
  if (!pricingDate) {
    // Some covers end with the date on its own line ("October 14, 2026").
    for (const line of text.slice(0, 15_000).split("\n")) {
      const d = isoDate(line.replace(/\|/g, "").trim());
      if (d) {
        pricingDate = d;
        dateQuote = line.replace(/\|/g, "").trim();
        break;
      }
    }
  }
  const tradingStart = isoDate(new RegExp(`begin\\s+trading\\s+(?:on\\s+[^.]{0,60}?\\s+)?on\\s+(?:or\\s+about\\s+)?${DATE.source}`, "i").exec(flat)?.[1]);
  const deliveryDate = isoDate(new RegExp(`deliver(?:y|ed)?[^.]{0,120}?\\bon\\s+(?:or\\s+about\\s+)?${DATE.source}`, "i").exec(flat)?.[1]);
  // "under the symbol “ASPE.”", "“GBC . ”", cp1252 quotes (U+0093/U+0094), or none: "under the symbol ARM."
  const symbol = /under\s+the\s+(?:ticker\s+|trading\s+)?symbols?\s*[“"'‘\u0091\u0093]?\s*([A-Z][A-Z0-9.\-]{0,7}?)\s*\.?\s*(?:[”"'’\u0092\u0094]|(?=[\s,;)]|\.(?:\s|$)|$))/.exec(flat)?.[1] ?? null;
  const exchange = /(?:listing|listed|list)\s+(?:our\s+[^.]{0,60}?\s+)?on\s+(?:the\s+)?(Nasdaq\s+(?:Global\s+Select|Global|Capital)\s+Market|New\s+York\s+Stock\s+Exchange|NYSE\s+American|NYSE\s+Arca|NYSE|Nasdaq|Cboe[\w ]{0,20})/i.exec(flat)?.[1]?.replace(/\s+/g, " ") ?? null;

  const spac = /blank\s+check\s+company|initial\s+business\s+combination/i.test(flat);
  const direct = /not\s+being\s+underwritten|without\s+a\s+firm[-\s]commitment\s+underwritten\s+offering|direct\s+listing|resale\s+(?:of\s+up\s+to\s+[\d,]+\s+shares\s+)?(?:of\s+[^.]{0,60}?)?by\s+(?:the\s+)?(?:registered|selling)\s+(?:stockholders|shareholders)/i.test(flat);
  const isIpo = /initial\s+public\s+offering|no\s+(?:established\s+)?public\s+(?:trading\s+)?market/i.test(flat);
  const kind: IpoKind = direct && price === null ? "direct_listing" : spac ? "spac" : isIpo && price !== null ? "ipo" : "unknown";

  return {
    kind,
    price,
    unit,
    priceQuote,
    priceBasis,
    sharesTotal,
    sharesByCompany,
    sharesBySellers,
    optionShares,
    grossProceeds,
    pricingDate,
    dateQuote,
    tradingStart,
    deliveryDate,
    symbol,
    exchange,
    underwriters: kind === "direct_listing" ? [] : parseUnderwriters(text),
  };
}

/* ------------------------------------------------------------------ prices (pure) */

export type DayBar = { date: string; open: number; high: number; low: number; close: number; volume: number };

/**
 * The first trading day: the first bar on or after `start`. Bars before `start` are another security's history under
 * the same ticker (or when-issued trading) and are left out. `found` is false when that bar comes more than
 * FIRST_DAY_SLACK days after `start` (the first day itself is missing from the data). Pure.
 */
export function firstTradingDay(bars: readonly DayBar[], start: string): { bar: DayBar | null; found: boolean; earlier: number } {
  const i = bars.findIndex((b) => b.date >= start);
  if (i < 0) return { bar: null, found: false, earlier: bars.length };
  const bar = bars[i]!;
  return { bar, found: bar.date <= addDays(start, FIRST_DAY_SLACK), earlier: i };
}

const pctMove = (to: number | null | undefined, from: number | null | undefined) => (to && from ? round((to / from - 1) * 100, 2) : null);

/** The moves against the offer price and the first day, in percent. Pure. */
export function ipoMoves(price: number | null, first: DayBar | null, latest: DayBar | null) {
  return {
    firstDayOpenVsOfferPct: pctMove(first?.open, price),
    firstDayCloseVsOfferPct: pctMove(first?.close, price),
    firstDayCloseVsOpenPct: pctMove(first?.close, first?.open),
    firstDayHighVsOfferPct: pctMove(first?.high, price),
    firstDayLowVsOfferPct: pctMove(first?.low, price),
    latestVsOfferPct: latest && first && latest.date > first.date ? pctMove(latest.close, price) : null,
    latestVsFirstDayClosePct: latest && first && latest.date > first.date ? pctMove(latest.close, first.close) : null,
  };
}

/* ------------------------------------------------------------------ EDGAR */

type Filing = { form: string; date: string; url: string; accession: string };

function rowsOf(cik: string, r: Recent): Filing[] {
  const out: Filing[] = [];
  for (let i = 0; i < r.form.length; i++) {
    const form = r.form[i]!;
    if (!(FINAL_FORMS as readonly string[]).includes(form)) continue;
    const acc = r.accessionNumber[i]!;
    // Filings from the 1990s often name no primary document: their full submission text file has the prospectus.
    const doc = r.primaryDocument?.[i] || `${acc}.txt`;
    out.push({ form, date: r.filingDate[i]!, url: `${archiveBase(cik, acc)}/${doc}`, accession: acc });
  }
  return out;
}

/** The filer's 424B1/B3/B4 prospectuses, oldest first, with the forms it filed (for naming a listing without one). */
async function prospectuses(cik: string, signal: AbortSignal): Promise<{ list: Filing[]; forms: Set<string>; oldest: string | null }> {
  const sub = await submissions(cik, signal);
  const forms = new Set(sub.filings.recent.form);
  let list = rowsOf(cik, sub.filings.recent);
  // A filer with more than 1,000 filings keeps its oldest in extra pages: read up to two when the recent page has none.
  const files = (sub.filings as { files?: { name?: string; filingFrom?: string }[] }).files ?? [];
  const oldest = [sub.filings.recent.filingDate.at(-1), ...files.map((f) => f.filingFrom)].filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0] ?? null;
  if (!list.some((f) => f.form !== "424B3")) {
    for (const f of files.slice(-2).reverse()) {
      if (!f.name || !/^CIK\d{10}-submissions-\d{3}\.json$/.test(f.name)) continue;
      const page = await secText(`https://data.sec.gov/submissions/${f.name}`, signal).then((t) => JSON.parse(t) as Recent, () => null);
      if (!page?.form) continue;
      for (const x of page.form ?? []) forms.add(x);
      list = [...list, ...rowsOf(cik, page)];
    }
  }
  const rank = (f: string) => FINAL_FORMS.indexOf(f as (typeof FINAL_FORMS)[number]);
  // The IPO prospectus is the oldest final one; a 424B3 is often a later resale or supplement, so it comes last.
  list.sort((a, b) => (rank(a.form) === 2) !== (rank(b.form) === 2) ? rank(a.form) === 2 ? 1 : -1 : a.date < b.date ? -1 : a.date > b.date ? 1 : rank(a.form) - rank(b.form));
  return { list, forms, oldest };
}

/** A filer the ticker map lacks (listed in the last days): EDGAR full-text search for 424B4/424B1 naming the ticker. */
async function searchCik(symbol: string, today: string, signal: AbortSignal): Promise<{ cik: string; name: string } | null> {
  const res = await fullTextSearch({ q: `"${symbol}"`, forms: ["424B4", "424B1"], startdt: addDays(today, -365), enddt: today }, signal);
  const hit = res.hits.find((h) => new RegExp(`\\(${symbol.replace(/[.\-]/g, "[.\\-]")}[,)]`).test((h._source.display_names ?? []).join(" ")));
  const cik = hit?._source.ciks?.[0];
  if (!hit || !cik) return null;
  const name = (hit._source.display_names?.[0] ?? symbol).replace(/\s*\(.*$/, "");
  return { cik, name };
}

/** What a filer's forms say about a listing without a priced prospectus. */
function listingGuess(forms: Set<string>, oldest: string | null): string {
  const has = (...f: string[]) => f.some((x) => forms.has(x));
  if (oldest && oldest < "2002-01-01" && !has("S-1", "S-1/A", "F-1", "F-1/A")) return `Its EDGAR filings go back to ${oldest} with no IPO registration in the index, so its IPO most likely predates EDGAR's electronic filings (before about 1996 to 2001).`;
  if (has("8-K12B", "8-K12G3") || (has("S-4", "S-4/A", "F-4", "F-4/A") && !has("S-1", "S-1/A", "F-1", "F-1/A"))) return "Its filings include merger registration or proxy forms (S-4/F-4, 425), so it most likely listed through a merger such as a SPAC combination rather than a priced IPO.";
  if (has("10-12B", "10-12B/A", "10-12G")) return "Its filings include a Form 10 registration, so it most likely listed as a spin-off rather than through a priced IPO.";
  if (has("S-1", "S-1/A", "F-1", "F-1/A")) return "It filed an S-1/F-1 registration but no final 424B prospectus is in its filing index; the IPO may not have priced yet, or the listing was a direct listing.";
  if (has("20-F", "40-F", "6-K")) return "It files as a foreign private issuer (20-F/40-F); its US listing may predate EDGAR or have come without a US IPO prospectus.";
  return "Its EDGAR filing index has no IPO registration; the IPO may predate EDGAR (before about 2001) or the company listed another way.";
}

/* ------------------------------------------------------------------ the tool */

type Split = { date: string; ratio: number };
type PriceSeries = { bars: DayBar[]; label: string; source: "databento" | "yahoo"; daily: boolean; splits: Split[] | null; liveNote?: string };

/** Yahoo's daily ranges: "max" comes back weekly or monthly, so the shortest of these that reaches `start`. */
const YAHOO_DAILY = [["1y", 1], ["2y", 2], ["5y", 5], ["10y", 10], ["20y", 20], ["30y", 30]] as const;

/** The splits in a Yahoo chart (events.splits), oldest first, as new shares per old share. Pure. */
export function chartSplits(chart: unknown): Split[] {
  const raw = (chart as { events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> } } | null)?.events?.splits;
  if (!raw || typeof raw !== "object") return [];
  return Object.values(raw)
    .filter((s) => typeof s.date === "number" && (s.numerator ?? 0) > 0 && (s.denominator ?? 0) > 0)
    .map((s) => ({ date: nyParts(s.date! * 1000).date, ratio: s.numerator! / s.denominator! }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** The combined split ratio of the splits after `date` (1 when none). Pure. */
export function splitFactorAfter(splits: readonly Split[], date: string): number {
  return splits.filter((s) => s.date > date).reduce((f, s) => f * s.ratio, 1);
}

async function priceSeries(symbol: string, start: string | null, today: string, signal: AbortSignal): Promise<PriceSeries | null> {
  const d = await databentoBars(symbol, "max");
  if (d && start && start >= d.from) {
    const bars = d.bars.map((b) => ({ date: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }));
    if (firstTradingDay(bars, start).found) return { bars, label: DATABENTO_LABEL, source: "databento", daily: true, splits: null };
  }
  const years = start ? (Date.parse(today) - Date.parse(start)) / (365.25 * 86_400_000) : 30;
  const range = YAHOO_DAILY.find(([, y]) => y > years + 0.05)?.[0] ?? "30y";
  const chart = await yahooChart(symbol, range, "1d", signal).catch(() => null);
  if (!chart) return null;
  const bars = barsFromChart(chart).map(({ adj: _adj, ...b }) => b);
  const granularity = typeof chart.meta.dataGranularity === "string" ? chart.meta.dataGranularity : "1d";
  const regular = chart.meta.currentTradingPeriod?.regular;
  const now = Date.now() / 1000;
  const open = regular?.start !== undefined && regular?.end !== undefined && now >= regular.start && now < regular.end;
  return {
    bars,
    label: "Yahoo Finance chart (v8), daily bars",
    source: "yahoo",
    daily: granularity === "1d",
    splits: chartSplits(chart),
    ...(open ? { liveNote: "The latest bar is today's, market still open (Yahoo, may be delayed about 15 minutes)." } : {}),
  };
}

const bar = (b: DayBar | null) => (b ? { date: b.date, open: round(b.open, 4), high: round(b.high, 4), low: round(b.low, 4), close: round(b.close, 4), volume: Math.round(b.volume) } : null);

export async function ipoPricingTool(symbol: string, ctx: DeskToolContext, signal: AbortSignal) {
  const today = nyParts(ctx.now?.() ?? Date.now()).date;
  const known = await companyForTicker(symbol, signal);
  const company = known ? { cik: known.cik, name: known.name } : await searchCik(symbol, today, signal).catch(() => null);
  if (!company) throw new ToolError(`${symbol} is not in SEC's list of registrants and no 424B4/424B1 prospectus in the last year names it, so there is no IPO prospectus to read. Check the ticker with lookup.`);
  const name = displayName(company.name);
  const { list, forms, oldest } = await prospectuses(company.cik, signal);

  // Read the oldest candidates until one is the IPO prospectus with a price (or a direct listing's).
  let terms: IpoTerms | null = null;
  let filing: Filing | null = null;
  const read: Filing[] = [];
  for (const f of list.slice(0, MAX_DOCS)) {
    const text = await documentText(f.url, signal).catch((err: unknown) => {
      if (signal.aborted) throw err;
      return null;
    });
    read.push(f);
    if (text === null) continue;
    const t = parseIpoProspectus(text);
    if (t.kind === "ipo" || t.kind === "spac" || t.kind === "direct_listing") {
      terms = t;
      filing = f;
      break;
    }
  }

  // Trading starts the day after pricing, or on the prospectus date itself when it is dated the first trading day
  // (common before about 2005): a bar on the prospectus date can only be that first session.
  const start = terms?.tradingStart ?? terms?.pricingDate ?? (filing ? addDays(filing.date, -3) : null);
  const series = await priceSeries(symbol, start, today, signal);
  const first = series?.daily && start ? firstTradingDay(series.bars, start) : null;
  const latest = series?.bars.at(-1) ?? null;
  const firstBar = first?.found ? first.bar : null;
  const price = terms?.kind === "direct_listing" ? null : (terms?.price ?? null);
  // The bars are split-adjusted; the offer price is not. Yahoo names the splits, so the offer is adjusted the same way.
  const splitsAfter = series?.splits && firstBar ? series.splits.filter((s) => s.date > firstBar.date) : [];
  const factor = series?.splits && firstBar ? splitFactorAfter(series.splits, firstBar.date) : 1;
  const comparable = price !== null && factor !== 1 ? round(price / factor, 6) : price;
  const moves = comparable !== null && comparable !== undefined ? ipoMoves(comparable, firstBar, latest) : null;

  const offer = terms && filing
    ? {
        kind: terms.kind,
        form: filing.form,
        filed: filing.date,
        url: filing.url,
        pricingDate: terms.pricingDate,
        ...(terms.dateQuote ? { dateQuote: terms.dateQuote } : {}),
        ...(terms.tradingStart ? { expectedTradingStart: terms.tradingStart } : {}),
        ...(terms.deliveryDate ? { deliveryDate: terms.deliveryDate } : {}),
        price: terms.kind === "direct_listing" ? null : terms.price,
        unit: terms.unit,
        ...(terms.priceQuote && terms.kind !== "direct_listing" ? { priceQuote: terms.priceQuote, priceBasis: terms.priceBasis } : {}),
        sharesOffered: terms.sharesTotal,
        ...(terms.sharesByCompany !== null ? { sharesByCompany: terms.sharesByCompany } : {}),
        ...(terms.sharesBySellers !== null ? { sharesBySellingHolders: terms.sharesBySellers } : {}),
        ...(terms.optionShares !== null ? { overAllotmentOptionShares: terms.optionShares } : {}),
        grossProceeds: terms.grossProceeds,
        symbol: terms.symbol,
        exchange: terms.exchange,
        underwriters: terms.underwriters,
      }
    : null;
  const grossComputed = offer && offer.grossProceeds === null && price !== null && terms?.sharesTotal ? Math.round(price * terms.sharesTotal) : null;

  const notes: string[] = [];
  if (!filing) {
    notes.push(
      list.length
        ? `Read ${read.map((f) => `the ${f.form} filed ${f.date}`).join(" and ")}: no IPO offer price could be read from ${read.length > 1 ? "them" : "it"}. Read the cover with filing_text(url) to check before saying anything about the offer price. ${listingGuess(forms, oldest)}`
        : `No 424B1, 424B3 or 424B4 prospectus in ${name}'s EDGAR filing index. ${listingGuess(forms, oldest)}`,
      "There is no offer price to compare with: never take one from news or other sources.",
    );
  } else if (terms!.kind === "direct_listing") {
    notes.push("Direct listing: shares were registered for resale by existing holders and no underwritten offering priced, so there is no IPO offer price. The first-day open is the exchange's opening auction price.");
  } else if (terms!.kind === "spac") {
    notes.push("SPAC: this prospectus is a blank-check company's IPO, usually of units at $10.00; units, shares and warrants or rights later trade under separate tickers, so compare the security that was priced.");
  }
  if (filing && price === null && terms!.kind !== "direct_listing") notes.push("The prospectus was found but its offer price could not be read; read its cover with filing_text(url).");
  if (terms && terms.symbol && terms.symbol.replace(/[.\-]/g, "") !== symbol.replace(/[.\-]/g, "")) notes.push(`The prospectus lists the symbol ${terms.symbol}, not ${symbol}: check that this is the same security.`);
  if (offer && !offer.underwriters.length && terms!.kind !== "direct_listing") notes.push('Underwriters not parsed from the underwriting table; read them with filing_text(url, "underwriting").');
  if (!series) notes.push(`No daily prices found for ${symbol} (Databento or Yahoo): the first trading day and latest price are not available.`);
  else if (first && !first.found) {
    notes.push(first.bar ? `The first trading day is not in the data: the first bar on or after ${start} is ${first.bar.date}, more than ${FIRST_DAY_SLACK} days later.` : `No bar on or after ${start} in the data: the first trading day is not available.`);
  }
  if (first?.found && first.earlier > 0) notes.push(`The price data has ${first.earlier} bar(s) before ${start} (another security that used this ticker earlier, or when-issued trading); they are left out.`);
  if (filing && !start && series) notes.push("No pricing date was found, so the first trading day could not be placed.");
  if (series?.liveNote) notes.push(series.liveNote);
  if (series && !series.daily) notes.push("Yahoo returned only weekly or monthly bars this far back, so the first trading day is not available.");
  if (moves) {
    notes.push(
      factor !== 1
        ? `moves are computed by Falcon against the offer price adjusted for the ${splitsAfter.length} split(s) since the IPO (offerPriceSplitAdjusted = price / ${round(factor, 6)}), because the daily bars are split-adjusted.`
        : series?.source === "databento"
          ? "moves are computed by Falcon from the prospectus offer price and the split-adjusted daily bars; a split since the IPO would distort them."
          : "moves are computed by Falcon from the prospectus offer price and the daily bars (no split since the IPO).",
    );
  }
  if (grossComputed) notes.push("grossProceedsComputed is the offer price times the shares offered (the cover table total was not read), before the over-allotment option.");

  const what = terms?.kind === "direct_listing" ? "direct listing prospectus" : terms?.kind === "spac" ? "SPAC IPO prospectus" : "final IPO prospectus";
  const filingLabel = filing ? `SEC EDGAR, ${filing.form} filed ${filing.date} (${what})` : null;
  const priceLabel = series ? `${series.label}${latest ? `, as of ${latest.date}` : ""}` : null;
  return {
    ticker: symbol,
    company: name,
    cik: company.cik,
    ...(filing ? { url: filing.url } : {}),
    offer,
    ...(grossComputed ? { grossProceedsComputed: grossComputed } : {}),
    ...(factor !== 1 && comparable !== null ? { splitsSinceIpo: splitsAfter, offerPriceSplitAdjusted: comparable } : {}),
    ...(!filing && read.length ? { prospectusesRead: read.map((f) => ({ form: f.form, filed: f.date, url: f.url })) } : {}),
    firstDay: firstBar ? bar(firstBar) : null,
    ...(first && !first.found && first.bar ? { firstAvailableBar: bar(first.bar) } : {}),
    latest: latest && (!firstBar || latest.date > firstBar.date) ? { date: latest.date, close: round(latest.close, 4) } : null,
    moves,
    notes,
    source: filingLabel ?? priceLabel ?? "SEC EDGAR submissions index",
    sources: [
      ...(filingLabel ? [{ covers: ["offer", "url"], label: filingLabel, url: filing!.url }] : []),
      ...(factor !== 1 ? [{ covers: ["splitsSinceIpo"], label: "Yahoo Finance chart (v8) split events" }, { covers: ["offerPriceSplitAdjusted"], label: `Computed by Falcon from the SEC EDGAR ${filing!.form} offer price and Yahoo Finance split events` }] : []),
      ...(priceLabel ? [{ covers: ["firstDay", "firstAvailableBar", "latest"], label: priceLabel }] : []),
      ...(moves && priceLabel ? [{ covers: ["moves"], label: `Computed by Falcon from the SEC EDGAR ${filing!.form} offer price and ${series!.source === "databento" ? "Databento EQUS.SUMMARY" : "Yahoo Finance"} daily bars` }] : []),
      ...(grossComputed ? [{ covers: ["grossProceedsComputed"], label: `Computed by Falcon from the SEC EDGAR ${filing!.form} offer price and shares offered` }] : []),
    ],
  };
}

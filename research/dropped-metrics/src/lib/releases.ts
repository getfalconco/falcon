/** The quarterly earnings releases of one company, in order, one per fiscal quarter. */
import { documents, filingText, hasFiling, header, listedExhibits, type Company, type Doc, type Filing } from "./company.ts";
import { parseHtml, type Parsed } from "./html.ts";
import { metricsOf, tokens, blockText, type Metric } from "./metrics.ts";

export type Release = {
  accession: string; accepted: string; items: string; sic: string; period: string; form: string;
  exhibits: { type: string; filename: string; chars: number; images: number }[];
  /** Why the release cannot show that a metric is missing; empty when it can. */
  unreadable: string;
  parsed: Parsed; metrics: Metric[];
  /** Word sets of every block that has a number. */
  bags: Set<string>[];
  exits: Set<string>[];
  mentions: Set<string>[];
  pointers: Set<string>[];
  item201: boolean;
  saleNews: boolean;
  discontinued: boolean;
  reshaped: boolean;
  ticker: string;
};

const day = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * day).toISOString().slice(0, 10);

/** Latest fiscal quarter end at least 5 days before `filed`, from the pattern of the company's own period ends. */
export function periodOf(filed: string, ends: string[]): string {
  const past = ends.filter((e) => e <= addDays(filed, -5));
  let p = past.at(-1);
  if (!p) return "";
  while (addDays(p, 91 + 8) <= filed) p = addDays(p, 91);
  return p;
}
export function periodEnds(c: Company): string[] {
  const out: string[] = [];
  for (const f of c.filings) if (/^10-[QK]/.test(f.form) && !f.form.includes("/A") && f.report) out.push(f.report);
  out.sort();
  return out.filter((e, i) => i === 0 || Date.parse(e) - Date.parse(out[i - 1]!) > 45 * day);
}

/** An earnings release carries results for the period and financial statements. */
export function looksQuarterly(text: string): boolean {
  const t = text.toLowerCase();
  return /net (income|loss|earnings|\(loss\)|\(income\))/.test(t) && /(three|twelve|thirteen|fourteen|sixteen|twelve|seventeen|13|12|14|16)[ -]*(months?|weeks?)|quarter/.test(t) && /(balance sheets?|total assets|statements? of (consolidated )?(operations|income|earnings|cash))/.test(t);
}

/** The release shows an income statement and a balance sheet or cash flow statement as tables. A preliminary results release does not. */
export function hasStatements(p: Parsed): boolean {
  const rows = p.blocks.filter((b) => b.kind === "row" && b.nums.length > 0).map((b) => (b as { label: string }).label.toLowerCase());
  const has = (r: RegExp) => rows.some((l) => r.test(l));
  return has(/\bnet (income|loss|earnings|\(loss\)|\(income\))|\b(income|loss|earnings) (for the (period|quarter|year)|attributable)/) && (has(/^total assets/) || has(/^total liabilities/) || (has(/\boperating activities/) && has(/\binvesting activities/) && has(/\bfinancing activities/)));
}
const SALE = /\b(definitive agreement|completed|closed|announced|anticipated|pending|agreed|agreement|planned|intends?|expected|following|as a result of|result of)\b.{0,90}\b(sale|divestiture|disposition|spin-?off|separation)\b.{0,140}\b(business|segment|division|subsidiary|operations|unit|mine|plant)\b|\b(sold|divested) (its|our|the|substantially all).{0,100}\b(business|segment|division|subsidiary|operations|mine|plant)\b/i;
export const saleNews = (p: Parsed): boolean => p.blocks.some((b) => b.kind === "text" && b.text.length < 900 && !/forward-looking|risks|uncertaint|not limited to|could cause|may (not )?be/i.test(b.text) && SALE.test(b.text));
export const showsDiscontinued = (p: Parsed): boolean => p.blocks.some((b) => b.kind === "row" && b.nums.some((n) => n !== 0) && /discontinued operations/i.test(b.label));

export function exhibitsOf(txt: string): Doc[] {
  return documents(txt).filter((d) => /^EX-99/.test(d.type));
}

export function tickerIn(txt: string): string {
  const plain = txt.slice(0, 400_000).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ");
  const m = /\(\s*(?:the\s+)?(?:NYSE(?: American| MKT| Arca)?|NASDAQ(?:\s?(?:GS|GM|CM|Global Select(?: Market)?|Global Market|Capital Market))?|New York Stock Exchange|AMEX|Nasdaq(?: Global Select| Global| Capital)?(?: Market)?)(?:\s*(?:and|\/|,)\s*[A-Z]+)?\s*[:\-–]\s*"?([A-Z]{1,5}(?:[.\-\/][A-Z])?)\b/i.exec(plain);
  if (m) return m[1]!.toUpperCase();
  const x = /name="dei:TradingSymbol"[^>]*>(?:<[^>]+>)*\s*([A-Z.\-]{1,7})\s*</.exec(txt);
  return x ? x[1]!.toUpperCase() : "";
}

export async function releasesOf(c: Company, opts: { offline?: boolean; from?: string } = {}): Promise<Release[]> {
  const ends = periodEnds(c);
  const by = new Map<string, Release>();
  const from = opts.from ?? "2016-12-01";
  for (const f of c.filings) {
    if (f.form !== "8-K" || !f.items.includes("2.02") || f.filed < from) continue;
    if (opts.offline && !hasFiling(c.cik, f.accession)) continue;
    const period = periodOf(f.filed, ends);
    if (!period || by.has(period)) continue;
    const txt = await filingText(c.cik, f.accession);
    const r = readRelease(txt, f, period);
    if (r) by.set(period, r);
  }
  const out = [...by.values()].sort((a, b) => a.accepted.localeCompare(b.accepted));
  const done201 = c.filings.filter((f) => /^8-K/.test(f.form) && f.items.includes("2.01")).map((f) => f.filed);
  const iso = (a: string) => `${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}`;
  out.forEach((r, i) => { if (i) r.item201 = done201.some((d) => d > iso(out[i - 1]!.accepted) && d <= iso(r.accepted)); });
  return out;
}

const DATES = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\.? \d{1,2}\b|\b(fiscal |fy ?)?20[12]\d\b(?![,.]?\d)|\bq[1-4]\b|\(\d\)|\b\d{1,2}(st|nd|rd|th)\b/gi;
/** A quantity, not a date or a footnote mark. */
export const hasFigure = (t: string): boolean => /\$\s?\d|\d(\.\d+)?\s?(%|percent|million|billion|thousand|basis|bps|points)|\d,\d{3}|\d\.\d|\b\d{2,}\b/i.test(t.replace(DATES, " "));
const WORDS = 16;
/** Word sets of table rows, and of each stretch of about a dozen content words around a number in the text. */
export function bagsOf(p: Parsed): Set<string>[] {
  const out: Set<string>[] = [];
  for (const b of p.blocks) {
    if (b.kind === "row") { out.push(new Set(tokens(blockText(b)))); continue; }
    if (b.head) { const cells = b.text.split(" | ").map((c) => new Set(tokens(c))); out.push(...cells, new Set(cells.flatMap((c) => [...c]))); continue; }
    // A sentence that says a figure is no longer given does not give it.
    if (!/\d/.test(b.text) || /\b(no longer|replac(e|es|ed|ing)|discontinu\w+ (the )?(reporting|disclos)|ceas\w+ (reporting|disclos)|will not (report|disclos|provid)|not limited to|forward-looking|private securities litigation)\b/i.test(b.text)) continue;
    const words = b.text.split(/\s+/);
    for (let i = 0; i === 0 || i + WORDS / 2 < words.length; i += WORDS / 2) {
      const w = words.slice(i, i + WORDS * 1.5).join(" ");
      if (hasFigure(w)) out.push(new Set(tokens(w)));
    }
  }
  return out;
}
const RESHAPED = /\b(realign(ed|ment|ing)?|re-?segment\w*|(new|revised|changed?|changes? (in|to)) (its |our |the )?(operating|reportable|reporting|business) (segments?|structure|model)|segment (realignment|reorgani[sz]ation|reporting structure|changes?))\b/i;
export const reshaped = (p: Parsed): boolean => p.blocks.some((b) => b.kind === "text" && b.text.length < 900 && RESHAPED.test(b.text) && !/forward-looking|not limited to|could|may (not )?/i.test(b.text));
/** Every sentence, with or without figures, apart from those that say a figure has ended and the legal small print. */
export const mentionsOf = (p: Parsed): Set<string>[] => p.blocks.filter((b) => b.kind === "text" && b.text.length < 900 && !/\b(no longer|replac(e|es|ed|ing)|discontinu\w+|ceas\w+|legacy|formerly|previously|not limited to|forward-looking|uncertaint\w+)\b/i.test(b.text)).map((b) => new Set(tokens(blockText(b))));
/** Sentences that send the reader to another document. */
export const pointersOf = (p: Parsed): Set<string>[] => p.blocks.filter((b) => b.kind === "text" && /\b(10-[qk]|quarterly report|annual report|supplement(al)? (information|materials?|data|package)?|investor (presentation|deck|relations (web)?site)|on (our|the company's|its) (investor relations )?web ?site)\b/i.test(b.text) && !/risk factors|forward-looking|uncertaint/i.test(b.text)).map((b) => new Set(tokens(blockText(b))));
const EXIT = /\b(sale|divestiture|disposition|disposal|spin-?off|separation|wind-?down|exit|closure|closing) of\b|\bdivest|\bexited\b|\bdiscontinued operation|\bsold (our|its|the)\b|\bceased\b|\bheld for sale\b/i;
export const exitsOf = (p: Parsed): Set<string>[] => p.blocks.filter((b) => b.kind === "text" && EXIT.test(b.text)).map((b) => new Set(tokens(blockText(b))));

/** Null when the filing is not a quarterly earnings release (monthly sales, a preannouncement, a conference). */
export function readRelease(txt: string, f: Filing, period: string): Release | null {
  const h = header(txt);
  const ex = exhibitsOf(txt);
  if (!ex.length) return null;
  const parts = ex.map((d) => ({ d, p: /<PDF>/i.test(d.body.slice(0, 200)) ? { blocks: [], tables: [], chars: 0, images: 0 } as Parsed : parseHtml(d.body) }));
  const all = parts.map((x) => x.p.blocks.map(blockText).join(" ")).join(" ") + " " + parts.map((x) => x.p.tables.map((t) => t.labels.join(" ")).join(" ")).join(" ");
  if (!looksQuarterly(all)) return null;
  if (!parts.some((x) => hasStatements(x.p))) return null;
  const parsed: Parsed = { blocks: [], tables: [], chars: 0, images: 0 };
  for (const { p } of parts) {
    const base = parsed.tables.length;
    for (const b of p.blocks) parsed.blocks.push(b.kind === "row" ? { ...b, table: b.table + base } : b);
    parsed.tables.push(...p.tables);
    parsed.chars += p.chars;
    parsed.images += p.images;
  }
  const why: string[] = [];
  for (const { d, p } of parts) if (p.chars < 1500 && (p.images > 0 || /<PDF>/i.test(d.body.slice(0, 200)) || p.chars < 200)) why.push(`${d.type} unreadable (${p.chars} characters, ${p.images} images)`);
  const listed = listedExhibits(txt);
  if (listed > ex.length) why.push(`cover lists ${listed} exhibits, ${ex.length} present`);
  return {
    accession: f.accession, accepted: h.accepted, items: f.items, sic: h.sic, period, form: f.form,
    exhibits: parts.map(({ d, p }) => ({ type: d.type, filename: d.filename, chars: p.chars, images: p.images })),
    unreadable: why.join("; "), parsed, metrics: metricsOf(parsed),
    bags: bagsOf(parsed), exits: exitsOf(parsed), mentions: mentionsOf(parsed), pointers: pointersOf(parsed), item201: false, saleNews: saleNews(parsed), discontinued: showsDiscontinued(parsed), reshaped: reshaped(parsed),
    ticker: tickerIn(txt),
  };
}

import type { FlagRelease } from "./flag.ts";
export const forFlags = (r: Release): FlagRelease => ({
  accession: r.accession, period: r.period, unreadable: r.unreadable, bags: r.bags,
  metrics: r.metrics.map((m) => ({ key: m.key, name: m.name, values: m.values, kind: m.kind, context: m.row?.section ? tokens(m.row.section) : [] })), exits: r.exits, mentions: r.mentions, pointers: r.pointers, item201: r.item201, saleNews: r.saleNews, discontinued: r.discontinued, reshaped: r.reshaped,
  rows: r.parsed.blocks.filter((b) => b.kind === "row").map((b) => ({ label: b.label, nums: b.nums })),
});

/**
 * `filings(ticker, form?, query?)`: a company's SEC filings, newest first
 * (its EDGAR submissions index), or, with a query, EDGAR full-text search
 * over its filings since 2001. `filing_text(url, query?)`: a bounded excerpt
 * of one archived document, around the query's best matches, so the model
 * can quote it.
 */

import { archiveBase, companyForTicker, documentText, fullTextSearch, secText, submissions, type FtsHit } from "./sec";
import { COMPANY_STATEMENT_NOTE, ToolError, addDays, displayName, isPressExhibit, nyParts, type DeskToolContext } from "./util";

export const FORM_FILTERS = ["8-K", "10-K", "10-Q", "4", "SC 13D", "SC 13G", "DEF 14A", "S-1", "S-3", "6-K", "20-F", "144", "any"] as const;
export type FormFilter = (typeof FORM_FILTERS)[number];

/** The EDGAR form types each filter matches (amendments included). */
const FORMS: Record<Exclude<FormFilter, "any">, string[]> = {
  "8-K": ["8-K", "8-K/A"],
  "10-K": ["10-K", "10-K/A", "10-KT"],
  "10-Q": ["10-Q", "10-Q/A"],
  "4": ["4", "4/A"],
  "SC 13D": ["SC 13D", "SC 13D/A", "SCHEDULE 13D", "SCHEDULE 13D/A"],
  "SC 13G": ["SC 13G", "SC 13G/A", "SCHEDULE 13G", "SCHEDULE 13G/A"],
  "DEF 14A": ["DEF 14A", "DEFA14A", "PRE 14A"],
  "S-1": ["S-1", "S-1/A"],
  "S-3": ["S-3", "S-3/A", "S-3ASR"],
  "6-K": ["6-K", "6-K/A"],
  "20-F": ["20-F", "20-F/A"],
  "144": ["144", "144/A"],
};

/** Without a form filter: these are left out (insider and routine paperwork; ask for "4" or "144" to see them). */
const NOISE = /^(4|4\/A|3|3\/A|5|5\/A|144|144\/A|424B\d|FWP|13F-HR|13F-NT|N-PX|UPLOAD|CORRESP|EFFECT|SD|CERT\w*|25-NSE|IRANNOTICE)$/;

export const ITEMS_8K: Record<string, string> = {
  "1.01": "Entry into a material definitive agreement",
  "1.02": "Termination of a material definitive agreement",
  "1.03": "Bankruptcy or receivership",
  "1.05": "Material cybersecurity incident",
  "2.01": "Completion of acquisition or disposition of assets",
  "2.02": "Results of operations and financial condition",
  "2.03": "Creation of a direct financial obligation",
  "2.04": "Triggering events that accelerate an obligation",
  "2.05": "Exit or disposal costs",
  "2.06": "Material impairments",
  "3.01": "Delisting or listing-rule notice",
  "3.02": "Unregistered sales of equity securities",
  "3.03": "Material modification of security holders' rights",
  "4.01": "Change in certifying accountant",
  "4.02": "Non-reliance on previous financial statements",
  "5.01": "Change in control",
  "5.02": "Departure or appointment of directors or officers; compensation",
  "5.03": "Amendments to articles or bylaws; fiscal year change",
  "5.05": "Code of ethics change or waiver",
  "5.07": "Shareholder vote results",
  "5.08": "Shareholder director nominations",
  "7.01": "Regulation FD disclosure",
  "8.01": "Other events",
  "9.01": "Financial statements and exhibits",
};

export const DEFAULT_LIMIT = 15;
/** Full-text search window when `days` is not given. */
export const FTS_DEFAULT_DAYS = 3 * 365;
export const MAX_LIMIT = 25;

const itemList = (raw: string | undefined) =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((code) => (ITEMS_8K[code] ? `${code} ${ITEMS_8K[code]}` : code));

export type FilingsInput = { form?: FormFilter; query?: string; days?: number; limit?: number };

export async function filingsTool(symbol: string, input: FilingsInput, ctx: DeskToolContext, signal: AbortSignal) {
  const company = await companyForTicker(symbol, signal);
  if (!company) throw new ToolError(`${symbol} is not in SEC's list of registrants, so it has no EDGAR filings under that ticker.`);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.round(input.limit ?? DEFAULT_LIMIT)));
  const forms = input.form && input.form !== "any" ? FORMS[input.form] : null;
  const today = nyParts(ctx.now?.() ?? Date.now()).date;
  const since = input.days ? addDays(today, -Math.round(input.days)) : null;
  const name = displayName(company.name);

  if (input.query?.trim()) {
    const q = input.query.trim().slice(0, 200);
    const from = since ?? addDays(today, -FTS_DEFAULT_DAYS);
    const res = await fullTextSearch({ q, ciks: [company.cik], forms: forms ?? undefined, startdt: from, enddt: today }, signal);
    // EDGAR ranks by relevance; the newest matches are what a reader usually wants.
    const newest = [...res.hits].sort((a, b) => ((a._source.file_date ?? "") < (b._source.file_date ?? "") ? 1 : -1));
    const rows = newest.slice(0, limit).map((h: FtsHit) => {
      const [adsh, file] = h._id.split(":");
      const s = h._source;
      return {
        date: s.file_date ?? null,
        form: s.form ?? s.file_type ?? null,
        ...(s.period_ending ? { period: s.period_ending } : {}),
        ...(s.items?.length ? { items: s.items.map((c) => (ITEMS_8K[c] ? `${c} ${ITEMS_8K[c]}` : c)) } : {}),
        title: s.file_description || s.file_type || null,
        url: adsh && file ? `${archiveBase(company.cik, adsh)}/${file}` : null,
        accession: adsh ?? null,
      };
    });
    return {
      ticker: symbol,
      company: name,
      cik: company.cik,
      mode: "full-text search",
      query: q,
      window: { from, to: today },
      totalMatches: res.total,
      filings: rows,
      notes: [
        `Newest first among EDGAR's ${Math.min(res.hits.length, 100)} most relevant matches filed ${from} to ${today}${since ? "" : " (default window; pass days for another, up to 3650)"}. Read one with filing_text(url, query).`,
        'Use double quotes inside the query for an exact phrase, e.g. "supply agreement".',
      ],
      source: "SEC EDGAR full-text search",
    };
  }

  const sub = await submissions(company.cik, signal);
  const r = sub.filings.recent;
  const rows: Record<string, unknown>[] = [];
  let skipped = 0;
  for (let i = 0; i < r.form.length && rows.length < limit; i++) {
    const form = r.form[i]!;
    const date = r.filingDate[i]!;
    if (since && date < since) break;
    if (forms ? !forms.includes(form) : NOISE.test(form)) {
      if (!forms) skipped++;
      continue;
    }
    const acc = r.accessionNumber[i]!;
    const doc = r.primaryDocument?.[i] ?? "";
    const base = archiveBase(company.cik, acc);
    const items = itemList(r.items?.[i]);
    rows.push({
      date,
      form,
      ...(r.reportDate?.[i] ? { period: r.reportDate[i] } : {}),
      ...(items.length ? { items } : {}),
      title: r.primaryDocDescription?.[i] || form,
      // Form 4 and 13D/G primary documents are XSL views; the raw XML sits beside them.
      url: doc ? `${base}/${doc.replace(/^xsl[^/]+\//, "")}` : `${base}/${acc}-index.htm`,
      indexUrl: `${base}/${acc}-index.htm`,
    });
  }
  const oldest = r.filingDate.at(-1);
  return {
    ticker: symbol,
    company: name,
    cik: company.cik,
    mode: "recent filings",
    filter: input.form ?? "material (Forms 3/4/5, 144, prospectus supplements and routine paperwork left out)",
    filings: rows,
    notes: [
      ...(rows.length === 0 ? [`No matching filings${since ? ` since ${since}` : ""} in the last ${r.form.length} filings (back to ${oldest}).`] : []),
      ...(!forms && skipped ? [`${skipped} insider or routine filings skipped; ask for form "4" or "144" to list them.`] : []),
      "Dates are EDGAR filing dates. Read one with filing_text(url, query).",
    ],
    source: "SEC EDGAR submissions index",
  };
}

/* ------------------------------------------------------------------ filing_text */

export const EXCERPT_CHARS = 10_000;
const MAX_EXCERPT_CHARS = 20_000;

const ARCHIVE = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\/[\w.\-]+$/;

/** The documents of a filing's -index.htm page (engine sec.ts parseFilingIndex). Pure. */
export function parseFilingIndex(html: string): { type: string; description: string; url: string }[] {
  const out: { type: string; description: string; url: string }[] = [];
  const table = /<table[^>]*class="tableFile"[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1] ?? "";
  for (const row of table.split(/<tr[^>]*>/i).slice(1)) {
    const cells = Array.from(row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map((m) => m[1] ?? "");
    if (cells.length < 4) continue;
    const href = /href="([^"]+)"/i.exec(cells[2] ?? "")?.[1];
    if (!href) continue;
    const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
    out.push({ description: strip(cells[1] ?? ""), type: strip(cells[3] ?? ""), url: new URL(href.replace(/^\/ix\?doc=/, ""), "https://www.sec.gov").toString() });
  }
  return out;
}

/** A document's filing index page: .../{cik}/{18 digits}/{10-2-6 accession}-index.htm. Pure. */
export function filingIndexUrl(documentUrl: string): string | null {
  const m = /^(https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/(\d{10})(\d{2})(\d{6}))\//.exec(documentUrl);
  return m ? `${m[1]}/${m[2]}-${m[3]}-${m[4]}-index.htm` : null;
}

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "its", "our", "their", "what", "how", "about", "any", "has", "have", "into"]);

/** A table's unit line ("(In thousands, except per share data)", "(in millions)", "$000s"). */
const UNIT_LINE = /\bin\s+(thousands|millions|billions)\b|\(\s*(?:in\s+)?(?:US)?\$?\s?000'?s?\s*\)|\$\s?000s?\b/i;

/** Financial statements a query can name, and the table titles that are that statement. */
const STATEMENTS: [query: RegExp, title: RegExp][] = [
  [
    /statements?\s+of\s+(\w+\s+)?(operations|income|earnings|comprehensive)|income\s+statements?|profit\s+(and|&)\s+loss|\bp&l\b/i,
    /statements?\s+of\s+(\w+\s+)?(operations|income|earnings|comprehensive\s+(loss|income))|income\s+statements?|profit\s+(and|&)\s+loss/i,
  ],
  [/balance\s+sheets?|financial\s+(position|condition)/i, /balance\s+sheets?|statements?\s+of\s+financial\s+(position|condition)/i],
  [/cash\s+flows?/i, /statements?\s+of\s+(\w+\s+)?cash\s+flows?/i],
  [/statements?\s+of\s+(changes\s+in\s+)?(stockholders|shareholders|equity)|equity\s+statement/i, /statements?\s+of\s+(changes\s+in\s+)?(stockholders|shareholders|equity)/i],
  [/reconciliation|non-?gaap/i, /reconciliation|non-?gaap/i],
];

/** Forward-looking-statements and safe-harbor boilerplate, by its heading or its own words. */
const BOILERPLATE = /forward[-\s]looking\s+statements?|safe\s+harbou?r|cautionary\s+(note|statement)|private\s+securities\s+litigation\s+reform\s+act/i;

/** A table block: lines [start, end); start to rows are its title and unit lines, rows to end its rows. */
export type TableBlock = { start: number; rows: number; end: number };

const isRow = (p: string) => p.includes("|");
const allCaps = (t: string) => /[A-Z]{2}/.test(t) && !/[a-z]/.test(t);
const tableTitle = (t: string) => UNIT_LINE.test(t) || STATEMENTS.some(([, title]) => title.test(t));

/** A line just above a table that names it: a title, an all-caps company or statement name, a unit line, "(unaudited)". */
function isCaption(p: string): boolean {
  const t = p.trim();
  if (!t || t.length > 160 || t.includes("|") || !/[a-z]/i.test(t)) return false;
  return tableTitle(t) || /^\(.*\)$/.test(t) || allCaps(t) || isHeading(t);
}

/**
 * The tables in a document's text (rows are lines with " | " cells, as htmlToText writes them): each a run
 * of consecutive rows, a label wrapped onto its own line or a footnote between two parts kept in, with the
 * few title and unit lines just above it. Pure.
 */
export function tableBlocks(paras: string[]): TableBlock[] {
  const out: TableBlock[] = [];
  for (let i = 0; i < paras.length; ) {
    if (!isRow(paras[i]!)) {
      i++;
      continue;
    }
    let e = i + 1;
    for (;;) {
      if (e < paras.length && isRow(paras[e]!)) e++;
      else if (e + 1 < paras.length && /^\|/.test(paras[e + 1]!) && paras[e]!.length <= 400 && !allCaps(paras[e]!) && !tableTitle(paras[e]!)) e += 2;
      else break;
    }
    let s = i;
    const floor = out.at(-1)?.end ?? 0;
    while (s > floor && i - s < 5 && isCaption(paras[s - 1]!)) s--;
    out.push({ start: s, rows: i, end: e });
    i = e;
  }
  return out;
}

/** A table of contents: most rows are a short label and a page number. */
function tocLike(paras: string[], b: TableBlock): boolean {
  let n = 0;
  for (let j = b.rows; j < b.end; j++) if (paras[j]!.length < 100 && /\|\s*\d{1,3}\s*\|?\s*$/.test(paras[j]!)) n++;
  return n >= Math.max(2, (b.end - b.rows) * 0.6);
}

/**
 * Up to `max` characters of `text` around the paragraphs that best match `query` (word hits, an exact
 * phrase counts extra), in document order. Each hit brings its whole section when it fits, else whole
 * paragraphs around it. A section whose heading names the query comes first; forward-looking-statements
 * and safe-harbor boilerplate comes last unless the query asks for it. A table is one unit, scored by the query words in its title and row labels; a
 * query naming a financial statement ("statements of operations", "balance sheet", "cash flows",
 * "non-GAAP reconciliation") puts that statement's table first, title and unit line included. A table
 * bigger than the budget gives its rows from the top, marked [table continues]. Without a query (or no
 * match): the start of the document. Pure.
 */
export function excerpt(text: string, query: string | undefined, max = EXCERPT_CHARS): { excerpts: string[]; matched: boolean } {
  const paras = text.split("\n");
  const q = query ?? "";
  const terms = Array.from(
    new Set(
      q
        .toLowerCase()
        .replace(/["']/g, " ")
        .split(/[^a-z0-9.%$&-]+/)
        .filter((w) => w.length >= 3 && !STOP.has(w)),
    ),
  );
  const phrase = q.toLowerCase().replace(/["']/g, "").trim();
  const blocks = tableBlocks(paras);
  const blockOf: (TableBlock | undefined)[] = new Array(paras.length);
  for (const b of blocks) for (let j = b.start; j < b.end; j++) blockOf[j] = b;
  const scored: { i: number; score: number }[] = [];
  if (terms.length) {
    // Each paragraph's section heading (the last heading line at or above it, table rows never one).
    const headingOf: number[] = new Array(paras.length);
    let h = -1;
    paras.forEach((p, i) => {
      const b = blockOf[i];
      if (!(b && i >= b.rows) && isHeading(p)) h = i;
      headingOf[i] = h;
    });
    const wantsBoilerplate = BOILERPLATE.test(q);
    paras.forEach((p, i) => {
      if (blockOf[i]) return;
      const low = p.toLowerCase();
      let score = 0;
      for (const t of terms) if (low.includes(t)) score += 1;
      const hasPhrase = phrase.length >= 6 && low.includes(phrase);
      if (hasPhrase) score += terms.length + 2;
      if (score <= 0) return;
      score += Math.min(1, p.length / 800);
      // A heading that names the query ("Going Concern" for "going concern") brings its whole section first.
      if (headingOf[i] === i && (hasPhrase || terms.every((t) => low.includes(t)))) score += 10;
      // Forward-looking-statements and safe-harbor boilerplate names every risk without saying anything about it.
      const head = headingOf[i]! >= 0 ? paras[headingOf[i]!]! : "";
      if (!wantsBoilerplate && (BOILERPLATE.test(head) || BOILERPLATE.test(p))) score /= 4;
      scored.push({ i, score });
    });
    const named = STATEMENTS.filter(([re]) => re.test(q)).map(([, title]) => title);
    const wantsTable = /\btables?\b/i.test(q);
    for (const b of blocks) {
      const title = paras.slice(b.start, b.rows).join(" ");
      const lowTitle = title.toLowerCase();
      // A row's label is its text before the first cell; a title can also sit in the first rows.
      const labels = paras
        .slice(b.rows, b.end)
        .map((p) => p.split("|")[0]!)
        .join("\n")
        .toLowerCase();
      const head = `${title}\n${paras.slice(b.rows, Math.min(b.end, b.rows + 2)).join("\n")}`;
      let score = 0;
      let rowHits = 0;
      for (const t of terms) {
        if (lowTitle.includes(t)) score += 1.5;
        else if (labels.includes(t)) {
          score += 1;
          rowHits++;
        }
      }
      if (phrase.length >= 6 && lowTitle.includes(phrase)) score += terms.length + 2;
      if (named.some((re) => re.test(head))) score += 10;
      if (wantsTable) score += 2;
      // A table of contents matches words without saying anything; any other table is the figures
      // themselves, ahead of prose that names the same line items.
      if (score > 0) score = tocLike(paras, b) ? score / 2 - 1 : score + (rowHits >= 2 ? 2 : 1);
      if (score > 0) scored.push({ i: b.start, score });
    }
  }
  if (!scored.length) {
    let out = "";
    for (const p of paras) {
      if (out.length + p.length + 1 > max) {
        out = out ? `${out}\n[document continues]` : sentenceCut(p, max);
        break;
      }
      out += (out ? "\n" : "") + p;
    }
    return { excerpts: [out], matched: false };
  }
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const chosen = new Set<number>();
  const continues = new Map<number, string>();
  const len = (j: number) => paras[j]!.length + 1;
  let used = 0;
  /** Characters lines [s, e) would add. */
  const cost = (s: number, e: number) => {
    let n = 0;
    for (let j = s; j < e; j++) if (!chosen.has(j)) n += len(j);
    return n;
  };
  const take = (s: number, e: number) => {
    for (let j = s; j < e; j++) {
      if (chosen.has(j)) continue;
      chosen.add(j);
      used += len(j);
    }
  };
  /** The lines that go in together with line j: its whole table, or the line alone. */
  const unitOf = (j: number): [number, number] => {
    const b = blockOf[j];
    return b ? [b.start, b.end] : [j, j + 1];
  };
  for (const { i } of scored) {
    if (chosen.has(i)) continue;
    if (used >= max * 0.9) break;
    const b = blockOf[i];
    if (b) {
      // A table: whole, or its title and as many whole rows from the top as fit.
      if (used + cost(b.start, b.end) <= max) {
        take(b.start, b.end);
        continue;
      }
      if (used > 0 && max - used < 1_500) continue;
      let j = b.start;
      while (j < b.end && (chosen.has(j) || used + len(j) <= max)) {
        take(j, j + 1);
        j++;
      }
      if (j < b.end) continues.set(j - 1, "[table continues]");
      continue;
    }
    // A paragraph: its whole section (heading to next heading, tables in it whole) when it fits;
    // otherwise whole paragraphs and tables around it, reading forward first, never part of one.
    let [s, e] = sectionOf(paras, i, blockOf);
    if (blockOf[s]) s = blockOf[s]!.start;
    // A section that ends at a table's title (the next heading) stops before that table's caption lines.
    const tail = blockOf[e - 1];
    if (tail && e < tail.end) e = tail.start;
    if (used + cost(s, e) <= max) {
      take(s, e);
      continue;
    }
    if (used > 0 && used + len(i) > max) continue;
    take(i, i + 1);
    let lo = i - 1;
    let hi = i + 1;
    for (;;) {
      const [hs, he] = hi < e ? unitOf(hi) : [hi, hi];
      const canHi = hi < e && !chosen.has(hi) && used + cost(hs, he) <= max;
      if (canHi) {
        take(hs, he);
        hi = he;
      }
      const [ls] = lo >= s ? unitOf(lo) : [lo];
      const canLo = lo >= s && !chosen.has(lo) && used + cost(ls, lo + 1) <= max;
      if (canLo) {
        take(ls, lo + 1);
        lo = ls - 1;
      }
      if (!canHi && !canLo) break;
    }
    if (hi < e && !chosen.has(hi)) continues.set(hi - 1, "[section continues]");
  }
  const order = Array.from(chosen).sort((a, b) => a - b);
  const excerpts: string[] = [];
  let cur: string[] = [];
  let last = -2;
  const flush = () => {
    if (!cur.length) return;
    const mark = continues.get(last);
    excerpts.push(mark ? `${cur.join("\n")}\n${mark}` : cur.join("\n"));
    cur = [];
  };
  for (const j of order) {
    if (j !== last + 1) flush();
    cur.push(paras[j]!.length > HARD_PARAGRAPH_CHARS ? sentenceCut(paras[j]!, HARD_PARAGRAPH_CHARS) : paras[j]!);
    last = j;
  }
  flush();
  return { excerpts, matched: true };
}

/** A paragraph longer than this (a whole document on one line) is cut at a sentence end. */
const HARD_PARAGRAPH_CHARS = 20_000;

/** `p` cut to at most `max` characters at the last sentence end, marked as continuing. Pure. */
export function sentenceCut(p: string, max: number): string {
  if (p.length <= max) return p;
  const head = p.slice(0, max);
  let end = -1;
  for (const m of Array.from(head.matchAll(/[.!?]["')\]]?(?=\s)/g))) end = m.index! + m[0].length;
  const cut = end > max * 0.5 ? head.slice(0, end) : head.replace(/\s+\S*$/, "");
  return `${cut} [paragraph continues]`;
}

/** A heading line: "Item 8.01 Other Events", "Exhibit 99.1", or a short title without sentence punctuation. Pure. */
export function isHeading(p: string): boolean {
  const t = p.trim();
  if (!t || t.length > 120 || t.includes("|")) return false;
  if (/^item\s+\d{1,2}(\.\d{2})?[a-z]?\b/i.test(t)) return true;
  if (/^(exhibit|part)\s+[\divx]/i.test(t)) return true;
  return t.length <= 80 && /^[A-Z]/.test(t) && !/[.;,:]$/.test(t) && t.split(/\s+/).length <= 10;
}

/**
 * The section around paragraph `i`: [start, end) from its heading to the next heading. With `tables`
 * (each line's table block), a line among a table's rows (a wrapped row label) is never a heading. Pure.
 */
export function sectionOf(paras: string[], i: number, tables?: readonly (TableBlock | undefined)[]): [number, number] {
  const heading = (j: number) => isHeading(paras[j]!) && !(tables?.[j] && j >= tables[j]!.rows);
  let s = i;
  while (s > 0 && !heading(s)) s--;
  let e = i + 1;
  while (e < paras.length && !heading(e)) e++;
  return [s, e];
}

/** Section headings ("Item 1A. Risk Factors") found in a document, for a follow-up query. Pure. */
export function headings(text: string, max = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^(item\s+\d{1,2}[a-z]?\.?)\s*[|:.-]?\s*([^|]{3,90})/i.exec(line.trim());
    if (!m) continue;
    const h = `${m[1]!.replace(/\s+/g, " ")} ${m[2]!.trim()}`.replace(/\s*\|.*$/, "").trim();
    const key = h.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h);
    if (out.length >= max) break;
  }
  return out;
}

export async function filingTextTool(input: { url: string; query?: string; maxChars?: number }, _ctx: DeskToolContext, signal: AbortSignal) {
  let url = String(input.url ?? "").trim().replace(/^http:/, "https:").replace("https://sec.gov/", "https://www.sec.gov/").replace(/#.*$/, "");
  url = url.replace(/^https:\/\/www\.sec\.gov\/ix\?doc=\//, "https://www.sec.gov/");
  if (!ARCHIVE.test(url)) throw new ToolError("url must be an SEC archive document (https://www.sec.gov/Archives/edgar/data/...), as returned by the filings tool.");
  let documentUrl = url;
  if (/-index\.html?$/.test(url)) {
    const docs = parseFilingIndex(await secText(url, signal, "text/html"));
    const primary = docs.find((d) => /\.(htm|html|txt|xml)$/i.test(d.url));
    if (!primary) throw new ToolError("That filing index lists no readable document.");
    documentUrl = primary.url;
  }
  // The filing's other documents (an 8-K's press release is exhibit 99.1), read alongside.
  const indexUrl = filingIndexUrl(documentUrl);
  const [text, others] = await Promise.all([
    documentText(documentUrl, signal),
    indexUrl && indexUrl !== url ? secText(indexUrl, signal, "text/html").then(parseFilingIndex, () => []) : Promise.resolve([]),
  ]);
  if (!text.trim()) throw new ToolError("That document has no readable text (it may be an image or a PDF).");
  const max = Math.min(MAX_EXCERPT_CHARS, Math.max(1_000, Math.round(input.maxChars ?? EXCERPT_CHARS)));
  const q = input.query?.trim().slice(0, 200);
  const { excerpts, matched } = excerpt(text, q, max);
  const hs = headings(text);
  const otherDocs = others
    .filter((d) => d.url !== documentUrl && /\.(htm|html|txt|xml|pdf)$/i.test(d.url) && !/^(EX-101|GRAPHIC|ZIP|XML)/i.test(d.type) && !/R\d+\.htm$/i.test(d.url) && !/complete submission/i.test(d.description))
    .slice(0, 8)
    .map((d) => ({ type: d.type, description: d.description, url: d.url }));
  return {
    url: documentUrl,
    documentChars: text.length,
    ...(q ? { query: q, matched } : {}),
    excerpts,
    ...(hs.length && (!q || !matched) ? { sections: hs } : {}),
    ...(otherDocs.length && (!matched || text.length < 15_000) ? { otherDocuments: otherDocs } : {}),
    notes: [
      isPressExhibit(others.find((d) => d.url === documentUrl)?.type, documentUrl) ? COMPANY_STATEMENT_NOTE : null,
      q && !matched ? "No paragraph matched the query; this is the start of the document. Try other words or a section name below." : null,
      !q ? "Start of the document. Pass query (e.g. a section name or topic) for the relevant passage." : null,
      otherDocs.length && (!matched || text.length < 15_000) ? "otherDocuments: the filing's exhibits (an 8-K's press release is usually EX-99.1); read one with filing_text." : null,
      "Quote only text that appears in excerpts; tables read as cells joined by |.",
      excerpts.some((x) => /\[(section|paragraph|document|table) continues\]/.test(x))
        ? "An excerpt marked [section continues], [table continues] or [paragraph continues] stops before its section or table ends: call filing_text again with a query on its last words (for a table, the same query with maxChars up to 20000) to read on before quoting or concluding."
        : null,
    ].filter(Boolean),
    source: "SEC EDGAR archive",
  };
}

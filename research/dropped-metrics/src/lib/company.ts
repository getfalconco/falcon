/** One company's filing list and earnings releases, from SEC submissions and full-text filings. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CACHE, cachedText, HttpStatus, pool, readGz, secFetch, writeGz } from "./net.ts";

export type Filing = { accession: string; form: string; filed: string; report: string; accepted: string; items: string };
export type Company = { cik: number; name: string; sic: string; sicDescription: string; tickers: string[]; exchanges: string[]; fye: string; filings: Filing[] };

type Cols = Record<string, (string | number)[]>;
function rowsOf(c: Cols): Filing[] {
  return (c.accessionNumber ?? []).map((a, i) => ({
    accession: String(a),
    form: String(c.form![i] ?? ""),
    filed: String(c.filingDate![i] ?? ""),
    report: String(c.reportDate![i] ?? ""),
    accepted: String(c.acceptanceDateTime![i] ?? ""),
    items: String(c.items![i] ?? ""),
  }));
}

export async function loadCompany(cik: number): Promise<Company | null> {
  const id = String(cik).padStart(10, "0");
  const t = await cachedText(`submissions/${id}.json.gz`, `https://data.sec.gov/submissions/CIK${id}.json`);
  if (!t) return null;
  const j = JSON.parse(t);
  const filings = rowsOf(j.filings.recent);
  for (const f of j.filings.files ?? []) {
    if (f.filingTo < "2016-06-01") continue;
    const p = await cachedText(`submissions/${f.name}.gz`, `https://data.sec.gov/submissions/${f.name}`);
    if (p) filings.push(...rowsOf(JSON.parse(p)));
  }
  filings.sort((a, b) => (a.accepted || a.filed).localeCompare(b.accepted || b.filed));
  const seen = new Set<string>();
  return {
    cik, name: j.name, sic: String(j.sic ?? ""), sicDescription: String(j.sicDescription ?? ""),
    tickers: j.tickers ?? [], exchanges: j.exchanges ?? [], fye: String(j.fiscalYearEnd ?? ""),
    filings: filings.filter((f) => !seen.has(f.accession) && seen.add(f.accession)),
  };
}

export const folder = (cik: number, acc: string): string => `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, "")}`;
export const indexUrl = (cik: number, acc: string): string => `${folder(cik, acc)}/${acc}-index.htm`;
const txtPath = (cik: number, acc: string) => join(CACHE, "filings", String(cik), `${acc}.txt.gz`);
export const hasFiling = (cik: number, acc: string): boolean => existsSync(txtPath(cik, acc));

/** Types that come after the readable documents. */
const TAIL = /<TYPE>(GRAPHIC|ZIP|EXCEL|JSON|XML|EX-101[^\n]*)\s*\n/;
const MAX = 12_000_000;

/**
 * The full submission text (header, 8-K, every exhibit), cut where only
 * images and XBRL files remain. If an exhibit of type EX-99 could still
 * follow, the reader downloads on: a filing whose cover lists more 99.x
 * exhibits than were read is fetched whole.
 */
export async function filingText(cik: number, acc: string): Promise<string> {
  const path = txtPath(cik, acc);
  if (existsSync(path)) return readGz(path);
  const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}.txt`;
  let from = 0;
  let cut = -1;
  let text: string;
  try {
    text = (await secFetch(url, (s) => {
      TAIL.lastIndex = 0;
      const m = TAIL.exec(s.slice(from));
      if (m) { cut = from + m.index; return true; }
      from = Math.max(0, s.length - 100);
      return s.length > MAX;
    })) as string;
    if (cut >= 0) {
      const head = text.slice(0, cut);
      if (listedExhibits(head) > (head.match(/<TYPE>EX-99/g)?.length ?? 0)) {
        text = (await secFetch(url, (s) => s.length > 60_000_000)) as string;
        text = dropTail(text);
      } else text = head;
    }
  } catch (e) {
    if (!(e instanceof HttpStatus && e.status === 404)) throw e;
    text = "";
  }
  writeGz(path, text);
  return text;
}

/** Keeps the documents that are not images or data files. */
function dropTail(t: string): string {
  const parts = t.split(/(?=<DOCUMENT>)/);
  return parts.filter((p) => !p.startsWith("<DOCUMENT>") || !TAIL.test(p.slice(0, 200))).join("");
}

/** How many different 99.x exhibits the 8-K's own exhibit list names. */
export function listedExhibits(t: string): number {
  const main = t.split(/(?=<DOCUMENT>)/).find((p) => /^<DOCUMENT>\s*<TYPE>8-K/.test(p)) ?? "";
  const plain = main.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ");
  const at = plain.search(/exhibits?\s*(no|number|index|\.)|financial statements and exhibits/i);
  return new Set([...plain.slice(Math.max(0, at)).matchAll(/(?<![\d.$])99[.\-](\d{1,2})(?!\d)/g)].map((m) => Number(m[1]))).size;
}

export type Doc = { type: string; filename: string; description: string; body: string };
export function documents(t: string): Doc[] {
  return t.split(/(?=<DOCUMENT>)/).filter((p) => p.startsWith("<DOCUMENT>")).map((p) => {
    const tag = (n: string) => new RegExp(`<${n}>([^\\n]*)`).exec(p.slice(0, 2000))?.[1]?.trim() ?? "";
    const m = /<TEXT>([\s\S]*?)(<\/TEXT>|$)/.exec(p);
    return { type: tag("TYPE"), filename: tag("FILENAME"), description: tag("DESCRIPTION"), body: m?.[1] ?? "" };
  });
}
export type Header = { accepted: string; items: string[]; sic: string };
export function header(t: string): Header {
  const h = t.slice(0, 20_000);
  return {
    accepted: /<ACCEPTANCE-DATETIME>(\d{14})/.exec(h)?.[1] ?? "",
    items: [...h.matchAll(/ITEM INFORMATION:\s*([^\n]+)/g)].map((m) => m[1]!.trim()),
    sic: /STANDARD INDUSTRIAL CLASSIFICATION:[^\n]*\[(\d{3,4})\]/.exec(h)?.[1] ?? "",
  };
}

/** The Item 2.02 8-Ks from December 2016 on, downloaded a few at a time. */
export async function prefetch(c: Company, from = "2016-12-01"): Promise<void> {
  await pool(c.filings.filter((f) => f.form === "8-K" && f.items.includes("2.02") && f.filed >= from && !hasFiling(c.cik, f.accession)), 8, async (f) => { await filingText(c.cik, f.accession); });
}

/** The main document of a 10-Q or 10-K, with its header. */
export async function mainDocument(cik: number, acc: string): Promise<string> {
  const path = join(CACHE, "periodic", String(cik), `${acc}.txt.gz`);
  if (existsSync(path)) return readGz(path);
  let text = "";
  let from = 0;
  try {
    text = (await secFetch(`https://www.sec.gov/Archives/edgar/data/${cik}/${acc}.txt`, (s) => { const end = s.indexOf("</DOCUMENT>", from); from = Math.max(0, s.length - 20); return end >= 0; })) as string;
    const end = text.indexOf("</DOCUMENT>");
    if (end >= 0) text = text.slice(0, end);
  } catch (e) {
    if (!(e instanceof HttpStatus && e.status === 404)) throw e;
  }
  writeGz(path, text);
  return text;
}

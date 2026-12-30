/**
 * Late-filing notices (Form 12b-25: NT 10-K, NT 10-Q). `collect filings`
 * does not read these forms, so the events command finds them itself: in
 * EDGAR's daily form indexes, and in the latest-filings feed for today.
 */

import { decodeEntities, filingFolder, filingIndexUrl, parseHeader, pickDocuments, nyToday, buildHeadline, type CikMap } from "../../shared/edgar.ts";
import { nyseSessions } from "../../shared/abnormal.ts";
import { HttpError } from "../../shared/http.ts";
import { isLate, type Filing } from "./judge.ts";

export type LateEntry = { form: string; cik: string; accession: string };

/** The NT 10-K and NT 10-Q lines of a daily form index. Pure. */
export function parseLateIndex(text: string): LateEntry[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = /^(NT 10-[KQ](?:\/A)?)\s{2,}.*?\s{2,}(\d{1,10})\s+\d{8}\s+edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt\s*$/.exec(line);
    return m ? [{ form: m[1]!, cik: String(Number(m[2])), accession: m[3]! }] : [];
  });
}

/** The same from EDGAR's getcurrent Atom feed. Pure. */
export function parseLateFeed(xml: string): LateEntry[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap((m) => {
    const title = decodeEntities(/<title>([\s\S]*?)<\/title>/.exec(m[1]!)?.[1] ?? "").trim();
    const t = /^(\S+(?: \S+)?) - .+ \((\d{10})\)/.exec(title);
    const accession = /accession-number=(\d{10}-\d{2}-\d{6})/.exec(m[1]!)?.[1];
    return t && accession && isLate(t[1]!) ? [{ form: t[1]!, cik: String(Number(t[2])), accession }] : [];
  });
}

/** Notices of listed companies filed from `from` to `to` (New York days), completed from their headers. */
export async function lateNotices(from: string, to: string, ciks: CikMap, get: (url: string) => Promise<string>, log: (line: string) => void): Promise<Filing[]> {
  const today = nyToday();
  const found = new Map<string, LateEntry>();
  const add = (list: LateEntry[]) => list.forEach((e) => ciks[e.cik] && found.set(e.accession, e));
  for (const day of nyseSessions(from, to)) {
    if (day >= today) continue;
    try {
      add(parseLateIndex(await get(`https://www.sec.gov/Archives/edgar/daily-index/${day.slice(0, 4)}/QTR${Math.ceil(Number(day.slice(5, 7)) / 3)}/form.${day.replace(/-/g, "")}.idx`)));
    } catch (err) {
      // No index for the day: EDGAR was closed, or it is not published yet.
      if (!(err instanceof HttpError && (err.status === 404 || err.status === 403))) throw err;
      log(`No daily index for ${day}: late notices of that day are missing`);
    }
  }
  if (to >= today) add(parseLateFeed(await get("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=NT%2010&company=&dateb=&owner=include&start=0&count=100&output=atom")));
  const out: Filing[] = [];
  for (const e of found.values()) {
    const folder = filingFolder(e.cik, e.accession);
    const header = parseHeader(await get(`${folder}${e.accession}-index-headers.html`));
    if (!header.acceptedAt) continue;
    const [company, symbols] = ciks[e.cik]!;
    out.push({ accession: e.accession, symbols: [...symbols], company, form: e.form, items: [], headline: buildHeadline({ ticker: symbols[0]!, company, form: e.form, items: [] }), url: filingIndexUrl(e.cik, e.accession), documents: pickDocuments(e.form, folder, header.documents), publishedAt: header.acceptedAt.toISOString() });
  }
  return out;
}

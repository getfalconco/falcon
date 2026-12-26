/**
 * The calendar's reads of the free sources (the parsers are pure, in
 * this folder). Each returns its events and the problems it met; none throws.
 *
 *   macro     federalreserve.gov FOMC calendar (+ the latest statement for
 *             its release time), the BLS release-schedule ICS and the CPI and
 *             jobs-report schedule pages (the ICS ends with the year). BLS refuses
 *             anonymous bots: it is asked with Falcon's declared User-Agent
 *             (the SEC one, a contact address), as its usage policy asks.
 *   dividend  Nasdaq's dividend calendar, one call per day (ex-dates).
 *   fda       EDGAR full-text search for "PDUFA" and "target action date" in
 *             8-K, 10-Q, 10-K and 6-K filings, then each document's text.
 *   lockup    the final IPO prospectuses of the last LOCKUP_LOOKBACK_DAYS:
 *             EDGAR full-text search of 424B4/424B1 for "initial public
 *             offering" and "lock-up", plus Finnhub's IPO calendar when
 *             FINNHUB_API_KEY is set; each filer is checked to be a new
 *             listing (no 10-K, 10-Q, 20-F or 40-F before the prospectus; no
 *             blank-check SIC 6770), its first 424B4/424B1 read.
 *   earnings  the reconciled Yahoo + Nasdaq calendar (shared/earnings-
 *             calendar-sources.ts).
 *   index     news headlines and summaries the caller passes in (S&P DJI's own
 *             pages answer 403 to automated clients).
 */

import { BROWSER_USER_AGENT, plainGet, secGet, secUserAgent } from "../../shared/http.ts";
import { nasdaqGetJson } from "../../shared/nasdaq.ts";
import { fetchEarningsCalendar } from "../../shared/earnings-calendar-sources.ts";
import { archiveBase, cikForTicker, documentText, submissions } from "../../shared/sec.ts";
import { addDays } from "../../shared/abnormal.ts";
import { dividendEvent, NASDAQ_DIVIDENDS_URL, parseNasdaqDividends } from "./dividends.ts";
import { earningsEvent } from "./earnings.ts";
import type { MarketEvent } from "./events.ts";
import { indexEvent, mergeIndexChanges, parseIndexNews, type IndexNews } from "./index-changes.ts";
import { lockupEvents, parseLockup, type LockupFiling } from "./lockup.ts";
import { BLS_ICS_URL, BLS_RELEASES, blsEvents, fomcEvents, FOMC_URL, latestStatementUrl, parseBlsIcs, parseBlsSchedulePage, parseFedReleaseTime, parseFomcCalendar, type BlsRelease } from "./macro.ts";
import { currentPdufaDates, extractPdufa, pdufaEvent, type PdufaDate, type PdufaFiling } from "./pdufa.ts";

export type SourceResult = { events: MarketEvent[]; problems: string[]; counts: Record<string, number> };

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 200);

/* ------------------------------------------------------------------ macro */

export async function fetchMacro(): Promise<SourceResult> {
  const problems: string[] = [];
  const events: MarketEvent[] = [];
  let fomc = 0;
  let bls = 0;
  try {
    const meetings = parseFomcCalendar(await plainGet(FOMC_URL));
    if (!meetings.length) problems.push("fomc: no meetings parsed from the Fed calendar page");
    let releaseMin: number | null = null;
    const stmt = latestStatementUrl(meetings);
    if (stmt) {
      try {
        releaseMin = parseFedReleaseTime(await plainGet(stmt));
      } catch (err) {
        problems.push(`fomc statement time: ${msg(err)}`);
      }
    }
    const ev = fomcEvents(meetings, releaseMin);
    fomc = ev.length;
    events.push(...ev);
  } catch (err) {
    problems.push(`fomc: ${msg(err)}`);
  }
  // The ICS first (it wins a date both list), then each release's schedule page, which already lists next year.
  const releases: BlsRelease[] = [];
  const blsGet = (url: string) => plainGet(url, { headers: { "User-Agent": secUserAgent() } });
  try {
    releases.push(...parseBlsIcs(await blsGet(BLS_ICS_URL)));
  } catch (err) {
    problems.push(`bls: ${msg(err)}`);
  }
  for (const [summary, kind] of Object.entries(BLS_RELEASES)) {
    try {
      const rows = parseBlsSchedulePage(await blsGet(kind.url), summary);
      if (!rows.length) problems.push(`bls ${kind.key}: no release dates on its schedule page`);
      releases.push(...rows);
    } catch (err) {
      problems.push(`bls ${kind.key}: ${msg(err)}`);
    }
  }
  const ev = blsEvents(releases);
  if (!ev.length) problems.push("bls: no CPI or jobs releases in the schedule");
  bls = ev.length;
  events.push(...ev);
  return { events, problems, counts: { fomc, bls } };
}

/* ------------------------------------------------------------------ dividends */

export async function fetchDividends(from: string, to: string): Promise<SourceResult> {
  const problems: string[] = [];
  const events: MarketEvent[] = [];
  let days = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const w = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (w === 0 || w === 6) continue;
    days++;
    const got = await nasdaqGetJson(NASDAQ_DIVIDENDS_URL(d));
    if ("error" in got) {
      if (problems.length < 5) problems.push(`nasdaq dividends ${d}: ${got.error}`);
      continue;
    }
    events.push(...parseNasdaqDividends(got.json).map(dividendEvent));
  }
  return { events, problems, counts: { days, dividends: events.length } };
}

/* ------------------------------------------------------------------ EDGAR full-text search */

type EftsHit = { accession: string; file: string; cik: string; ticker: string | null; company: string; form: string; filed: string; sics: string[] };

/** The hits of an efts answer, with the first ticker of the filer's display name ("Cogent Biosciences, Inc.  (COGT)  (CIK ...)"). Pure. */
export function eftsHits(json: unknown): { total: number; hits: EftsHit[] } {
  const h = (json as { hits?: { total?: { value?: number }; hits?: Array<{ _id?: string; _source?: Record<string, unknown> }> } })?.hits;
  const out: EftsHit[] = [];
  for (const x of h?.hits ?? []) {
    const s = x._source ?? {};
    const [adsh, file] = String(x._id ?? "").split(":");
    const ciks = Array.isArray(s.ciks) ? (s.ciks as string[]) : [];
    const names = Array.isArray(s.display_names) ? (s.display_names as string[]) : [];
    if (!adsh || !file || !ciks[0]) continue;
    const name = names[0] ?? "";
    const tick = /\(([A-Z][A-Z0-9.\-]{0,9})(?:,[^)]*)?\)\s*\(CIK/.exec(name)?.[1] ?? null;
    out.push({
      accession: adsh,
      file,
      cik: ciks[0]!,
      ticker: tick ? tick.replace(/\./g, "-") : null,
      company: name.replace(/\s*\(.*$/, "").trim(),
      form: typeof s.form === "string" ? s.form : typeof s.file_type === "string" ? s.file_type : "",
      filed: typeof s.file_date === "string" ? s.file_date : "",
      sics: Array.isArray(s.sics) ? (s.sics as string[]) : [],
    });
  }
  return { total: h?.total?.value ?? 0, hits: out };
}

async function efts(q: string, forms: string, from: string, to: string, max = 1000): Promise<{ hits: EftsHit[]; problem: string | null }> {
  const hits: EftsHit[] = [];
  try {
    for (let off = 0; off < max; off += 100) {
      const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(q)}&forms=${encodeURIComponent(forms)}&dateRange=custom&startdt=${from}&enddt=${to}&from=${off}`;
      const got = eftsHits(JSON.parse(await secGet(url)));
      hits.push(...got.hits);
      if (off + 100 >= got.total || !got.hits.length) break;
    }
    return { hits, problem: null };
  } catch (err) {
    return { hits, problem: `efts ${q} ${forms}: ${msg(err)}` };
  }
}

/* ------------------------------------------------------------------ FDA */

export const PDUFA_LOOKBACK_DAYS = 200;

/** A filing the caller already holds (the filings collector's rows fit): read too when its summary or headline names a PDUFA date. */
export type KnownFiling = { accession: string; company: string; symbols: readonly string[]; form: string; headline: string; summary: string; url: string; publishedAt: string; documents: ReadonlyArray<{ type: string; url: string }> };

/** `limit`: most filings read. */
export async function fetchPdufa(today: string, known: readonly KnownFiling[] = [], limit = Infinity): Promise<SourceResult> {
  const problems: string[] = [];
  const from = addDays(today, -PDUFA_LOOKBACK_DAYS);
  const docs = new Map<string, PdufaFiling>();
  for (const q of ['"PDUFA"', '"target action date"']) {
    const got = await efts(q, "8-K,10-Q,10-K,6-K", from, today);
    if (got.problem) problems.push(got.problem);
    for (const h of got.hits) {
      if (!h.ticker) continue;
      const url = `${archiveBase(h.cik, h.accession)}/${h.file}`;
      if (!docs.has(url)) docs.set(url, { ticker: h.ticker, company: h.company, cik: h.cik, accession: h.accession, form: h.form, filed: h.filed, url });
    }
  }
  // Filings the caller holds whose summary names a PDUFA date (their press release, EX-99.1).
  for (const r of known) {
    if (r.publishedAt.slice(0, 10) < from || !/PDUFA|target action date/i.test(`${r.summary}\n${r.headline}`)) continue;
    const ticker = r.symbols[0]?.replace(/\./g, "-");
    const ex = r.documents.find((d) => /^EX-99/i.test(d.type) && d.url) ?? r.documents[0];
    const cik = /\/data\/(\d+)\//.exec(r.url)?.[1];
    if (!ticker || !cik || !ex?.url || [...docs.values()].some((d) => d.accession === r.accession)) continue;
    docs.set(ex.url, { ticker, company: r.company, cik, accession: r.accession, form: r.form, filed: r.publishedAt.slice(0, 10), url: ex.url });
  }
  const toRead = [...docs.values()].slice(0, limit);
  const found: PdufaDate[] = [];
  let failed = 0;
  for (const f of toRead) {
    try {
      for (const m of extractPdufa(await documentText(f.url))) found.push({ ...m, filing: f });
    } catch (err) {
      failed++;
      if (failed <= 3) problems.push(`filing ${f.url}: ${msg(err)}`);
    }
  }
  if (failed > 3) problems.push(`${failed} of ${toRead.length} filings could not be read`);
  const current = currentPdufaDates(found);
  return { events: current.map(pdufaEvent), problems, counts: { filings: docs.size, read: toRead.length, mentions: found.length, dates: current.length } };
}

/* ------------------------------------------------------------------ lock-ups */

export const LOCKUP_LOOKBACK_DAYS = 380;
const PERIODIC = new Set(["10-K", "10-Q", "20-F", "40-F", "10-KT", "10-K405"]);

type IpoCandidate = { cik: string; ticker: string | null; company: string; hint: string | null; via: string };

async function finnhubIpos(from: string, to: string, key: string): Promise<{ list: Array<{ symbol: string; date: string; name: string }>; problem: string | null }> {
  try {
    const body = await plainGet(`https://finnhub.io/api/v1/calendar/ipo?from=${from}&to=${to}`, { headers: { "X-Finnhub-Token": key, "User-Agent": BROWSER_USER_AGENT } });
    const raw = (JSON.parse(body) as { ipoCalendar?: Array<Record<string, unknown>> }).ipoCalendar ?? [];
    const list = raw
      .filter((r) => /^(priced|listed)$/i.test(String(r.status ?? "")) && typeof r.symbol === "string" && /^[A-Z][A-Z0-9.\-]{0,9}$/.test(r.symbol.trim().toUpperCase()))
      .map((r) => ({ symbol: String(r.symbol).trim().toUpperCase(), date: String(r.date ?? "").slice(0, 10), name: String(r.name ?? "") }));
    return { list, problem: null };
  } catch (err) {
    return { list: [], problem: `finnhub ipo calendar: ${msg(err)}` };
  }
}

/** The filer's IPO prospectus: its first 424B4/424B1 inside the window, when no periodic report came before it. */
async function ipoProspectus(cik: string, from: string): Promise<{ filing: LockupFiling | null; why: string | null }> {
  const { sub } = await submissions(cik);
  const r = sub.filings.recent;
  const n = r.form?.length ?? 0;
  let first: { i: number; date: string } | null = null;
  let firstPeriodic: string | null = null;
  for (let i = 0; i < n; i++) {
    const form = r.form![i]!;
    const date = r.filingDate![i]!;
    if (PERIODIC.has(form) && (!firstPeriodic || date < firstPeriodic)) firstPeriodic = date;
    if ((form === "424B4" || form === "424B1") && (!first || date < first.date)) first = { i, date };
  }
  if (!first) return { filing: null, why: "no 424B4/424B1" };
  if (first.date < from) return { filing: null, why: `IPO prospectus ${first.date} is older than the window` };
  if (firstPeriodic && firstPeriodic < first.date) return { filing: null, why: `periodic report ${firstPeriodic} before the prospectus (not an IPO)` };
  const acc = r.accessionNumber![first.i]!;
  const doc = r.primaryDocument?.[first.i];
  if (!doc) return { filing: null, why: "no primary document" };
  const ticker = (sub.tickers ?? [])[0]?.toUpperCase().replace(/\./g, "-") ?? null;
  if (!ticker) return { filing: null, why: "no ticker" };
  return { filing: { ticker, company: sub.name, cik: String(sub.cik).padStart(10, "0"), form: r.form![first.i]!, filed: first.date, accession: acc, url: `${archiveBase(cik, acc)}/${doc}` }, why: null };
}

/** `limit`: most filers read. */
export async function fetchLockups(today: string, finnhubKey: string | null, onlyTickers: readonly string[] | null = null, limit = Infinity): Promise<SourceResult> {
  const problems: string[] = [];
  const from = addDays(today, -LOCKUP_LOOKBACK_DAYS);
  const cands = new Map<string, IpoCandidate>();
  if (onlyTickers?.length) {
    for (const t of onlyTickers) {
      const cik = await cikForTicker(t).catch(() => null);
      if (cik) cands.set(cik, { cik, ticker: t, company: t, hint: null, via: "ticker" });
      else problems.push(`${t}: not in SEC's ticker list`);
    }
  } else {
    const got = await efts('"initial public offering" "lock-up"', "424B4,424B1", from, today, 2000);
    if (got.problem) problems.push(got.problem);
    for (const h of got.hits) {
      // Blank-check companies: their lock-ups run from a business combination, not the prospectus.
      if (h.sics.includes("6770")) continue;
      if (!cands.has(h.cik)) cands.set(h.cik, { cik: h.cik.padStart(10, "0"), ticker: h.ticker, company: h.company, hint: h.filed, via: "efts" });
    }
    if (finnhubKey) {
      const f = await finnhubIpos(from, today, finnhubKey);
      if (f.problem) problems.push(f.problem);
      for (const ipo of f.list) {
        const cik = await cikForTicker(ipo.symbol).catch(() => null);
        if (cik && !cands.has(cik)) cands.set(cik, { cik, ticker: ipo.symbol, company: ipo.name, hint: ipo.date, via: "finnhub" });
      }
    }
  }
  const events: MarketEvent[] = [];
  let ipos = 0;
  let parsed = 0;
  let noTerms = 0;
  let failed = 0;
  const toRead = [...cands.values()].slice(0, limit);
  for (const c of toRead) {
    try {
      const p = await ipoProspectus(c.cik, from);
      if (!p.filing) continue;
      ipos++;
      const text = await documentText(p.filing.url);
      if (/blank\s+check\s+company/i.test(text.slice(0, 20_000))) continue;
      const terms = parseLockup(text);
      const ev = lockupEvents(terms, p.filing);
      if (ev.length) parsed++;
      else noTerms++;
      events.push(...ev);
    } catch (err) {
      failed++;
      if (failed <= 3) problems.push(`${c.ticker ?? c.cik}: ${msg(err)}`);
    }
  }
  if (failed > 3) problems.push(`${failed} of ${toRead.length} filers could not be read`);
  return { events, problems, counts: { candidates: cands.size, read: toRead.length, ipos, withLockup: parsed, noFixedDate: noTerms, events: events.length } };
}

/* ------------------------------------------------------------------ earnings */

export async function fetchEarnings(tickers: readonly string[], from: string, to: string): Promise<SourceResult> {
  const got = await fetchEarningsCalendar(tickers, from, to);
  return {
    events: got.entries.map((e) => earningsEvent(e)),
    problems: got.problems,
    counts: got.counts,
  };
}

/* ------------------------------------------------------------------ index changes */

/** S&P index changes announced in `news` (newest or oldest first; the news collector's rows fit). Pure. */
export function indexChanges(news: readonly IndexNews[]): SourceResult {
  const items = news
    .filter((r) => /S&P (500|MidCap|SmallCap)/i.test(r.headline) && /(join|replace|added to)/i.test(`${r.headline} ${r.summary}`))
    .sort((a, b) => (a.publishedAt < b.publishedAt ? -1 : 1));
  const changes = mergeIndexChanges(items.flatMap(parseIndexNews));
  return { events: changes.map(indexEvent), problems: [], counts: { news: items.length, changes: changes.length } };
}

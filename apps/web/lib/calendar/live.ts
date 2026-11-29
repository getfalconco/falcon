/**
 * The calendar's on-the-fly reads, used by lib/calendar/server.ts for a type
 * whose stored rows (public.calendar_events, refreshed daily in GitHub
 * Actions) are missing or stale. Same sources and the same pure parsers as
 * the refresh (packages/engine/src/calendar), lighter reads:
 *
 *   macro     the Fed's FOMC calendar page (+ the latest statement's time)
 *             and the BLS release-schedule ICS
 *   earnings  Nasdaq's earnings calendar by date and Yahoo's v7 quote for the
 *             scoped tickers, reconciled (engine options/earnings-calendar.ts;
 *             no per-company Nasdaq lookups: those take minutes)
 *   dividend  Nasdaq's dividend calendar by date
 *   fda       public.news_filings summaries (the press releases the filings
 *             sweep already holds), not EDGAR full-text search
 *   index     public.news_items headlines and summaries
 *   lockup    only for a few asked tickers: the filer's first 424B4/424B1
 *
 * Reads run under one deadline; whatever is not back by then is left out and
 * named in the notes. Per instance, answers are memoized for a while.
 * Server only.
 */

import type pg from "pg";
import { canonTicker, nasdaqCalendarReads, reconcileReads, yahooQuoteReads, type SourceRead } from "../../../../packages/engine/src/options/earnings-calendar.ts";
import { dividendEvent, NASDAQ_DIVIDENDS_URL, parseNasdaqDividends } from "../../../../packages/engine/src/calendar/dividends.ts";
import { earningsEvent } from "../../../../packages/engine/src/calendar/earnings.ts";
import type { MarketEvent } from "../../../../packages/engine/src/calendar/events.ts";
import { indexEvent, mergeIndexChanges, parseIndexNews } from "../../../../packages/engine/src/calendar/index-changes.ts";
import { lockupEvents, parseLockup } from "../../../../packages/engine/src/calendar/lockup.ts";
import { BLS_ICS_URL, blsEvents, fomcEvents, FOMC_URL, latestStatementUrl, parseBlsIcs, parseFedReleaseTime, parseFomcCalendar } from "../../../../packages/engine/src/calendar/macro.ts";
import { currentPdufaDates, extractPdufa, pdufaEvent, type PdufaDate } from "../../../../packages/engine/src/calendar/pdufa.ts";
import { addDays } from "../../../../packages/engine/src/study/abnormal.ts";
import { archiveBase, companyForTicker, documentText, SEC_USER_AGENT, submissions } from "../desk/tools/sec";
import { yahooQuotes } from "../desk/tools/yahoo";

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const NASDAQ_HEADERS = { "User-Agent": BROWSER_UA, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" };

export type LiveResult = { events: MarketEvent[]; problems: string[] };

/* ------------------------------------------------------------------ memo */

const memo = new Map<string, { at: number; ttl: number; p: Promise<unknown> }>();

function remember<T>(key: string, ttlMs: number, f: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.p as Promise<T>;
  const p = f();
  memo.set(key, { at: Date.now(), ttl: ttlMs, p });
  // A failure is not kept.
  p.catch(() => memo.delete(key));
  if (memo.size > 500) memo.delete(memo.keys().next().value!);
  return p;
}

/** For tests. */
export function resetLiveCalendar(): void {
  memo.clear();
}

async function getText(url: string, headers: Record<string, string>, signal: AbortSignal, timeoutMs = 8_000): Promise<string> {
  const res = await fetch(url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]), cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 160);

/** Runs `jobs` at most `n` at a time; a job that fails or misses the deadline gives null. */
async function pool<T>(jobs: Array<() => Promise<T>>, n: number): Promise<Array<T | null>> {
  const out: Array<T | null> = new Array(jobs.length).fill(null);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, jobs.length) }, async () => {
      while (i < jobs.length) {
        const k = i++;
        out[k] = await jobs[k]!().catch(() => null);
      }
    }),
  );
  return out;
}

const weekdays = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 200; d = addDays(d, 1)) {
    const w = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6) out.push(d);
  }
  return out;
};

/* ------------------------------------------------------------------ macro */

export function liveMacro(signal: AbortSignal): Promise<LiveResult> {
  return remember("macro", 6 * 3600_000, async () => {
    const problems: string[] = [];
    const events: MarketEvent[] = [];
    const headers = { "User-Agent": SEC_USER_AGENT };
    const [fed, bls] = await Promise.allSettled([getText(FOMC_URL, headers, signal), getText(BLS_ICS_URL, headers, signal)]);
    if (fed.status === "fulfilled") {
      const meetings = parseFomcCalendar(fed.value);
      const stmt = latestStatementUrl(meetings);
      const time = stmt ? await getText(stmt, headers, signal).then(parseFedReleaseTime, () => null) : null;
      events.push(...fomcEvents(meetings, time));
    } else problems.push(`the Fed's FOMC calendar did not answer (${msg(fed.reason)})`);
    if (bls.status === "fulfilled") events.push(...blsEvents(parseBlsIcs(bls.value)));
    else problems.push(`the BLS release schedule did not answer (${msg(bls.reason)})`);
    if (problems.length === 2) throw new Error(problems.join("; "));
    return { events, problems };
  });
}

/* ------------------------------------------------------------------ Nasdaq by date */

function nasdaqDay(url: string, signal: AbortSignal): Promise<unknown> {
  return remember(url, 30 * 60_000, async () => JSON.parse(await getText(url, NASDAQ_HEADERS, signal, 6_000)) as unknown);
}

export async function liveDividends(from: string, to: string, signal: AbortSignal): Promise<LiveResult> {
  const days = weekdays(from, to);
  const got = await pool(
    days.map((d) => () => nasdaqDay(NASDAQ_DIVIDENDS_URL(d), signal)),
    4,
  );
  const missed = days.filter((_, i) => got[i] === null);
  const events = got.flatMap((j) => (j ? parseNasdaqDividends(j).map(dividendEvent) : []));
  return { events, problems: missed.length ? [`Nasdaq's dividend calendar did not answer for ${missed.length} of ${days.length} days`] : [] };
}

/** Earnings reconciled from Nasdaq's calendar by date and Yahoo's quote of `tickers` (the confirmed flag). */
export async function liveEarnings(from: string, to: string, tickers: readonly string[], signal: AbortSignal): Promise<LiveResult> {
  const days = weekdays(from, to);
  const yahooBatches: string[][] = [];
  for (let i = 0; i < tickers.length; i += 150) yahooBatches.push(tickers.slice(i, i + 150) as string[]);
  const [nas, yah] = await Promise.all([
    pool(
      days.map((d) => () => nasdaqDay(`https://api.nasdaq.com/api/calendar/earnings?date=${d}`, signal)),
      4,
    ),
    pool(
      yahooBatches.map((b) => () => remember(`yq:${b.join(",")}`, 30 * 60_000, () => yahooQuotes(b.map((t) => t.replace(/\./g, "-")), signal))),
      3,
    ),
  ]);
  const byTicker = new Map<string, SourceRead[]>();
  const add = (t: string, r: SourceRead) => byTicker.set(t, [...(byTicker.get(t) ?? []), r]);
  nas.forEach((j, i) => {
    if (j) for (const { ticker, ...r } of nasdaqCalendarReads(days[i]!, j)) add(ticker, r);
  });
  for (const rows of yah) for (const row of rows ?? []) for (const r of yahooQuoteReads(row)) add(canonTicker(String(row.symbol ?? "")), r);
  const events: MarketEvent[] = [];
  for (const [t, reads] of byTicker) for (const e of reconcileReads(t, reads)) if (e.date >= from && e.date <= to) events.push(earningsEvent(e, "live"));
  const problems: string[] = [];
  const nMiss = nas.filter((x) => x === null).length;
  const yMiss = yah.filter((x) => x === null).length;
  if (nMiss) problems.push(`Nasdaq's earnings calendar did not answer for ${nMiss} of ${days.length} days`);
  if (yMiss) problems.push(`Yahoo's quote did not answer for ${yMiss} of ${yahooBatches.length} batches, so some dates show as estimated`);
  return { events, problems };
}

/* ------------------------------------------------------------------ the database */

export async function liveFda(db: pg.Pool, from: string, to: string): Promise<LiveResult> {
  const res = await db.query(
    `select accession, cik, company, symbols, form, url, documents, summary, headline, published_at::date::text as filed
       from public.news_filings where published_at >= $1::date and (summary ~* 'PDUFA|target action date' or headline ~* 'PDUFA|target action date') order by published_at limit 500`,
    [addDays(from, -200)],
  );
  const found: PdufaDate[] = [];
  for (const r of res.rows) {
    const ticker = Array.isArray(r.symbols) && r.symbols[0] ? String(r.symbols[0]) : null;
    if (!ticker) continue;
    const docs = Array.isArray(r.documents) ? (r.documents as Array<{ type?: string; url?: string }>) : [];
    const doc = docs.find((d) => /^EX-99/i.test(d.type ?? "") && d.url)?.url ?? String(r.url);
    const filing = { ticker, company: String(r.company ?? ""), cik: String(r.cik), accession: String(r.accession), form: String(r.form), filed: String(r.filed), url: doc };
    for (const m of extractPdufa(`${r.headline}. ${r.summary}`)) found.push({ ...m, filing });
  }
  return { events: currentPdufaDates(found).map(pdufaEvent).filter((e) => e.date >= from && e.date <= to), problems: [] };
}

export async function liveIndex(db: pg.Pool, from: string, to: string): Promise<LiveResult> {
  const res = await db.query(
    `select id, headline, summary, published_at, symbols, url from public.news_items where headline ~* 'S&P (500|MidCap|SmallCap)' and (headline || ' ' || summary) ~* '(join|replace|added to)' order by published_at limit 2000`,
  );
  const changes = mergeIndexChanges(
    res.rows.flatMap((r) => parseIndexNews({ id: r.id, headline: String(r.headline), summary: String(r.summary ?? ""), publishedAt: new Date(r.published_at).toISOString(), symbols: r.symbols ?? [], url: String(r.url) })),
  );
  return { events: changes.map(indexEvent).filter((e) => e.date >= from && e.date <= to), problems: [] };
}

/* ------------------------------------------------------------------ lock-ups for asked tickers */

/** Lock-up events of a few tickers' IPO prospectuses (their first 424B4/424B1 of the last 400 days). */
export async function liveLockups(tickers: readonly string[], today: string, signal: AbortSignal): Promise<LiveResult> {
  const problems: string[] = [];
  const events: MarketEvent[] = [];
  const since = addDays(today, -400);
  await Promise.all(
    tickers.map((t) =>
      remember(`lockup:${t}`, 6 * 3600_000, async () => {
        const co = await companyForTicker(t, signal);
        if (!co) return [] as MarketEvent[];
        const sub = await submissions(co.cik, signal);
        const r = sub.filings.recent;
        let first = -1;
        for (let i = 0; i < r.form.length; i++) if ((r.form[i] === "424B4" || r.form[i] === "424B1") && (first < 0 || r.filingDate[i]! < r.filingDate[first]!)) first = i;
        if (first < 0 || r.filingDate[first]! < since || !r.primaryDocument?.[first]) return [] as MarketEvent[];
        const url = `${archiveBase(co.cik, r.accessionNumber[first]!)}/${r.primaryDocument[first]}`;
        const text = await documentText(url, signal);
        return lockupEvents(parseLockup(text), { ticker: t, company: sub.name, cik: co.cik, form: r.form[first]!, filed: r.filingDate[first]!, accession: r.accessionNumber[first]!, url });
      }).then(
        (ev) => events.push(...ev),
        (err) => problems.push(`${t}: the prospectus could not be read (${msg(err)})`),
      ),
    ),
  );
  return { events, problems };
}

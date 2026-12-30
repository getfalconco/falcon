import { buildCikMap, buildHeadline, filingFolder, filingId, filingIndexUrl, genericLead, htmlBlocks, is13D, itemLead, nyTime, nyToday, parseHeader, pickDocuments, plain, pressRelease, readCapped, schedule13d, taggedCiks, decodeEntities, type CikMap, type StoredDoc } from "../../shared/edgar.ts";
import { secUserAgent } from "../../shared/http.ts";

/**
 * SEC EDGAR filings as news.
 *
 * Forms: 8-K, 8-K/A, 6-K, 6-K/A (material events and press releases),
 * Schedule 13D and amendments (activist and large stakes), S-1, S-3, F-1, F-3
 * and amendments (registrations, including PIPE resale shelves), 424B1, 424B3,
 * 424B4, 424B5, 424B7 prospectuses (priced offerings, takedowns, resales; not
 * 424B2, which is banks' structured notes), 425 (merger communications),
 * SC TO-T and SC 14D9 (tender offers and the target's answer).
 *
 * Each batch:
 * 1. reads the CIK -> ticker map (SEC company_tickers_exchange.json, cut to
 *    `universe`) unless the caller passes one,
 * 2. polls EDGAR's latest-filings Atom feed (8-K, 6-K, Schedule 13D and 424B5
 *    every batch, the rarer forms in rotation) and takes every filing not in
 *    `seen` whose filer maps to a ticker,
 * 3. reads EDGAR daily form indexes not in the cursor yet (back to `since`,
 *    newest first), which backfills and heals gaps,
 * 4. completes the filings found, newest first: the filing header (acceptance
 *    time, 8-K items, parties, documents), then the press release (EX-99.x)
 *    or main document for the headline and summary.
 *
 * Nothing is stored. The cursor (feed rotation, index days read) comes back
 * as `next`; filings the batch had no time to complete come back as
 * `pending`, to pass in again.
 *
 * EDGAR fair access: every request carries the User-Agent of http.ts
 * secUserAgent and requests start at least `gapMs` apart (the feeds and a few
 * filings may be in flight at once; 150 ms is under 7 a second, SEC's ceiling
 * is 10). A 403 or 429 ends the batch.
 */

export const KEEP_FILING_DAYS = 90;
const MAX_TRIES = 5;
/** Bytes read from a document for its headline and summary (the front of a long prospectus is enough). */
const SUMMARY_DOC_BYTES = 1_500_000;
export const FILING_FORMS = new Set([
  "8-K", "8-K/A", "6-K", "6-K/A",
  "SCHEDULE 13D", "SCHEDULE 13D/A", "SC 13D", "SC 13D/A",
  "S-1", "S-1/A", "S-3", "S-3/A", "S-3ASR", "F-1", "F-1/A", "F-3", "F-3/A", "F-3ASR",
  "424B1", "424B3", "424B4", "424B5", "424B7",
  "425", "SC TO-T", "SC TO-T/A", "SC 14D9", "SC 14D9/A",
]);

/** Feeds polled every batch, then the rarer ones in rotation (EDGAR's `type` is a prefix match; rows are cut to FILING_FORMS). */
const FEEDS_ALWAYS = ["8-K", "6-K", "SCHEDULE 13D", "424B5"];
const FEEDS_ROTATING = ["424B1", "424B3", "424B4", "424B7", "S-1", "S-3", "F-1", "F-3", "425", "SC TO-T", "SC 14D9"];
/**
 * A feed request gives up after FEED_TIMEOUT_MS; one still unanswered after
 * FEED_HEDGE_MS gets a second copy (EdgarClient.getHedged). With 8 feeds a
 * batch that is at most 16 requests, still gapMs apart, and
 * the feeds take at most about 6.5 seconds (typically 1 to 3). A plain 5 s
 * timeout lost one to five feeds on most batches (SEC answers some requests
 * in 5 to 13 s at random).
 */
const FEED_TIMEOUT_MS = 4_500;
const FEED_HEDGE_MS = 2_000;

/* ------------------------------------------------------------------ EDGAR parsing */

export type FeedEntry = { accession: string; form: string; cik: string; company: string; role: string; acceptedAt: Date | null; items: string[] };

/** EDGAR getcurrent Atom feed entries. Pure. */
export function parseAtom(xml: string): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1]!;
    const title = decodeEntities(/<title>([\s\S]*?)<\/title>/.exec(e)?.[1] ?? "").trim();
    const t = /^(.+?) - (.+) \((\d{10})\) \(([^)]+)\)$/.exec(title);
    const accession = /accession-number=(\d{10}-\d{2}-\d{6})/.exec(e)?.[1];
    const form = decodeEntities(/<category[^>]*term="([^"]+)"/.exec(e)?.[1] ?? t?.[1] ?? "").trim();
    if (!t || !accession || !form) continue;
    const summary = decodeEntities(/<summary[^>]*>([\s\S]*?)<\/summary>/.exec(e)?.[1] ?? "");
    const items = [...summary.matchAll(/Item (\d\.\d{2})/g)].map((x) => x[1]!);
    const updated = /<updated>([^<]+)<\/updated>/.exec(e)?.[1];
    const at = updated ? new Date(updated) : null;
    out.push({ accession, form, cik: String(Number(t[3])), company: t[2]!.trim(), role: t[4]!.trim(), acceptedAt: at && !Number.isNaN(at.getTime()) ? at : null, items: [...new Set(items)] });
  }
  return out;
}

export type IndexEntry = { accession: string; form: string; cik: string; company: string; date: string };

/** EDGAR daily form index (form.YYYYMMDD.idx) lines for FILING_FORMS. Pure. */
export function parseFormIndex(text: string): IndexEntry[] {
  const out: IndexEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\S+(?: \S+)*?)\s{2,}(.*?)\s{2,}(\d{1,10})\s+(\d{8})\s+edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt\s*$/.exec(line);
    if (!m || !FILING_FORMS.has(m[1]!)) continue;
    const d = m[4]!;
    out.push({ form: m[1]!, company: m[2]!.trim(), cik: String(Number(m[3])), date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`, accession: m[5]! });
  }
  return out;
}

/* ------------------------------------------------------------------ EDGAR client */

export class EdgarLimited extends Error {}

export type EdgarResponse = { status: number; text: string };

/** Requests start at least `gapMs` apart (callers may overlap), with secUserAgent(). A rate-limit 403 or a 429 throws EdgarLimited. */
export class EdgarClient {
  gapMs: number;
  signal: AbortSignal | undefined;
  calls = 0;
  private next = 0;

  constructor(gapMs: number, signal?: AbortSignal) {
    this.gapMs = gapMs;
    this.signal = signal;
  }

  async get(url: string, maxBytes = 4_000_000, timeoutMs = 15_000, cancel?: AbortSignal): Promise<EdgarResponse> {
    // Each request reserves the next start slot, so concurrent callers still start gapMs apart.
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.gapMs;
    if (at > now) await sleep(at - now, this.signal);
    if (this.signal?.aborted || cancel?.aborted) throw new Error("aborted");
    this.calls++;
    const signals = [AbortSignal.timeout(timeoutMs), ...(this.signal ? [this.signal] : []), ...(cancel ? [cancel] : [])];
    const res = await fetch(url, { headers: { "User-Agent": secUserAgent(), Accept: "*/*" }, redirect: "follow", signal: AbortSignal.any(signals) });
    if (res.status === 403 || res.status === 429) {
      // A missing archive file (a holiday's daily index) is an S3 AccessDenied 403, not SEC's rate-limit page.
      const body = new TextDecoder().decode(await readCapped(res, 4096));
      if (res.status === 403 && /<Code>(AccessDenied|NoSuchKey)<\/Code>/.test(body)) return { status: 404, text: "" };
      throw new EdgarLimited(`EDGAR HTTP ${res.status} on ${url}`);
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => undefined);
      return { status: res.status, text: "" };
    }
    const bytes = await readCapped(res, maxBytes);
    return { status: res.status, text: new TextDecoder(/charset=["']?iso-8859-1|latin1|windows-1252/i.test(res.headers.get("content-type") ?? "") ? "latin1" : "utf-8").decode(bytes) };
  }

  /**
   * get() with a hedge: when the first request has not answered after
   * `hedgeMs` (or failed sooner), one more request for the same URL starts
   * (still `gapMs` after the last). EDGAR's slow answers are random per
   * request (most feeds answer in about a second, a few take 5 to 13), so the
   * copy usually wins. The first answer is used and the other request is
   * aborted; a rate limit rejects at once. At most two requests per call.
   */
  getHedged(url: string, maxBytes: number, timeoutMs: number, hedgeMs: number): Promise<EdgarResponse> {
    const ctl = new AbortController();
    return new Promise((resolve, reject) => {
      let started = 0;
      let running = 0;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (fn: () => void) => {
        settled = true;
        clearTimeout(timer);
        ctl.abort();
        fn();
      };
      const start = () => {
        if (settled || started >= 2) return;
        started++;
        running++;
        this.get(url, maxBytes, timeoutMs, ctl.signal).then(
          (res) => {
            if (!settled) finish(() => resolve(res));
          },
          (err: unknown) => {
            running--;
            if (settled) return;
            if (err instanceof EdgarLimited || this.signal?.aborted || (started >= 2 && running === 0)) finish(() => reject(err));
            else if (started < 2) {
              clearTimeout(timer);
              start();
            }
          },
        );
      };
      start();
      timer = setTimeout(start, hedgeMs);
    });
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });

/* ------------------------------------------------------------------ rows */

export type FilingRow = {
  id: number;
  accession: string;
  /** Tickers in Finnhub's dotted form (BRK.B). */
  symbols: string[];
  company: string;
  form: string;
  items: string[];
  headline: string;
  summary: string;
  url: string;
  documents: StoredDoc[];
  publishedAt: string;
};

/** A filing found but not completed: its headline comes from the form and items alone. */
export type PendingFiling = FilingRow & { cik: string; tries: number };

/** Where the next batch goes on. */
export type FilingsCursor = {
  /** The first rotating feed of the next batch. */
  feed: number;
  /** Daily form indexes already read, YYYY-MM-DD. */
  indexDays: string[];
};

/* ------------------------------------------------------------------ sweeping */

export type FilingSweepOptions = {
  /** From an earlier batch's `next`. */
  cursor?: Partial<FilingsCursor>;
  /** Accession numbers already collected: left out. */
  seen?: Iterable<string>;
  /** An earlier batch's `pending`: completed along with the new ones. */
  pending?: readonly PendingFiling[];
  /** Tickers to keep, in Finnhub's dotted form (default: every NYSE, Nasdaq, Cboe and Texas Stock Exchange listing SEC knows). */
  universe?: Iterable<string>;
  /** A CIK map read before, to save the request. */
  ciks?: CikMap;
  /** Stop starting requests once this much time has passed (default: no limit). */
  budgetMs?: number;
  /** Least time between two EDGAR requests (default 150). */
  gapMs?: number;
  /** Poll the latest-filings feeds (default true). */
  live?: boolean;
  /** Poll every rotating feed, not just this batch's share. */
  allFeeds?: boolean;
  /** Most daily form indexes read (default 0). */
  indexDays?: number;
  /** Oldest daily index read, YYYY-MM-DD (default KEEP_FILING_DAYS back). */
  since?: string;
  /** Most filings completed; the rest come back as `pending`. */
  limit?: number;
  /** Filings completed at once (default 3). */
  workers?: number;
  /** Each filing as it is completed. */
  onRow?: (row: FilingRow) => void;
  signal?: AbortSignal;
  log?: (line: string) => void;
};

export type FilingSweepResult = {
  filings: FilingRow[];
  pending: PendingFiling[];
  next: FilingsCursor;
  ciks: CikMap;
  counts: { calls: number; feeds: number; found: number; completed: number; dropped: number; failed: number; indexDays: number; ciks: number };
  stoppedBy: "done" | "budget" | "limit" | "signal" | "count";
};

type Candidate = { accession: string; form: string; ciks: string[]; acceptedAt: Date; items: string[] };

/** Adds the filings not in `seen` to `pending` (headline from the form and items). Returns how many were new. */
function addPending(pending: Map<string, PendingFiling>, seen: Set<string>, map: CikMap, list: Candidate[]): number {
  let added = 0;
  for (const c of list) {
    if (seen.has(c.accession)) continue;
    const id = filingId(c.accession);
    const mapped = c.ciks.filter((k) => map[k]);
    if (!id || !mapped.length) continue;
    seen.add(c.accession);
    const cik = mapped[0]!;
    const [company, tickers] = map[cik]!;
    const symbols = [...new Set(mapped.flatMap((k) => map[k]![1]))];
    added++;
    pending.set(c.accession, {
      id,
      accession: c.accession,
      cik,
      company,
      symbols,
      form: c.form,
      items: c.items,
      headline: buildHeadline({ ticker: tickers[0]!, company, form: c.form, items: c.items }),
      url: filingIndexUrl(cik, c.accession),
      summary: "",
      documents: [],
      publishedAt: c.acceptedAt.toISOString(),
      tries: 0,
    });
  }
  return added;
}

/** Reads one filing's header and summary document. The completed row, or what happened instead. */
async function complete(edgar: EdgarClient, map: CikMap, row: PendingFiling): Promise<FilingRow | "dropped" | "failed"> {
  row.tries++;
  const folder = filingFolder(row.cik, row.accession);
  const headerRes = await edgar.get(`${folder}${row.accession}-index-headers.html`, 2_000_000);
  if (headerRes.status !== 200) return "failed";
  const header = parseHeader(headerRes.text);
  const form = header.form && FILING_FORMS.has(header.form) ? header.form : row.form;
  const ciks = header.parties.length ? taggedCiks(form, header.parties).filter((k) => map[k]) : [row.cik];
  if (!ciks.length) {
    // Only the investor behind a 13D maps to a ticker, or the filer left the universe.
    return "dropped";
  }
  const symbols = [...new Set(ciks.flatMap((k) => map[k]?.[1] ?? []))];
  const cik = ciks[0]!;
  const company = map[cik]?.[0] ?? row.company;
  const items = header.items.length ? header.items : row.items;
  const documents = pickDocuments(form, folder, header.documents);

  let title: string | null = null;
  let summary: string | null = null;
  let holder: string | null = null;
  let percent: number | null = null;
  const primary = documents[0];
  const exhibit = documents.slice(1).find((d) => /^EX-99\.?0?1\b/i.test(d.type)) ?? documents[1];
  const wantsRelease = /^(8-K|6-K|425)/.test(form);
  const source = wantsRelease && exhibit && !is13D(form) ? exhibit : primary;
  if (source) {
    const doc = await edgar.get(source.url, SUMMARY_DOC_BYTES);
    if (doc.status === 200 && doc.text) {
      if (is13D(form) && /\.xml$/i.test(source.url)) {
        const d = schedule13d(doc.text);
        holder = d.holders[0] ?? null;
        percent = d.percent;
        summary = d.purpose;
      } else {
        const blocks = htmlBlocks(doc.text);
        if (wantsRelease && source !== primary) {
          const pr = pressRelease(blocks);
          title = pr.title;
          summary = pr.lead;
        } else if (/^8-K/.test(form)) summary = itemLead(blocks) ?? genericLead(blocks);
        else if (/^(6-K|425)/.test(form)) {
          const pr = pressRelease(blocks);
          title = pr.title;
          summary = pr.lead ?? genericLead(blocks);
        } else summary = genericLead(blocks);
      }
    }
    // An 8-K whose press release had no usable paragraph: take the item text from the main document.
    if (!summary && /^8-K/.test(form) && primary && source !== primary) {
      const doc2 = await edgar.get(primary.url, SUMMARY_DOC_BYTES);
      if (doc2.status === 200) summary = itemLead(htmlBlocks(doc2.text));
    }
  }
  const tickers = map[cik]?.[1] ?? symbols;
  const headline = buildHeadline({ ticker: tickers[0] ?? symbols[0] ?? "", company, form, items, title, holder, percent });
  return {
    id: row.id,
    accession: row.accession,
    symbols,
    company,
    form,
    items,
    headline,
    summary: summary ? plain(summary) : "",
    url: row.url,
    documents,
    publishedAt: header.acceptedAt ? header.acceptedAt.toISOString() : row.publishedAt,
  };
}

function quarter(day: string): string {
  return `QTR${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
}

/** Weekdays from yesterday back `days` days (New York dates), newest first. */
export function indexDaysToRead(today: string, days: number, done: Set<string>): string[] {
  const out: string[] = [];
  const base = Date.parse(`${today}T12:00:00Z`);
  for (let i = 1; i <= days; i++) {
    const d = new Date(base - i * 86_400_000);
    const wd = d.getUTCDay();
    const s = d.toISOString().slice(0, 10);
    if (wd !== 0 && wd !== 6 && !done.has(s)) out.push(s);
  }
  return out;
}

/** One batch (see the file comment). */
export async function collectFilings(opts: FilingSweepOptions = {}): Promise<FilingSweepResult> {
  const started = Date.now();
  const log = opts.log ?? (() => undefined);
  const budgetMs = opts.budgetMs ?? Infinity;
  const limit = opts.limit ?? Infinity;
  const pending = new Map((opts.pending ?? []).map((p) => [p.accession, { ...p }]));
  const seen = new Set([...(opts.seen ?? []), ...pending.keys()]);
  const next: FilingsCursor = { feed: opts.cursor?.feed ?? 0, indexDays: [...(opts.cursor?.indexDays ?? [])] };
  const result: FilingSweepResult = { filings: [], pending: [], next, ciks: opts.ciks ?? {}, counts: { calls: 0, feeds: 0, found: 0, completed: 0, dropped: 0, failed: 0, indexDays: 0, ciks: 0 }, stoppedBy: "done" };
  const { counts } = result;
  const edgar = new EdgarClient(opts.gapMs ?? 150, opts.signal);
  const stop = (): boolean => {
    if (opts.signal?.aborted) result.stoppedBy = "signal";
    else if (Date.now() - started >= budgetMs) result.stoppedBy = "budget";
    else return false;
    return true;
  };

  try {
    // CIK -> ticker map, cut to the universe.
    if (!Object.keys(result.ciks).length) {
      const res = await edgar.get("https://www.sec.gov/files/company_tickers_exchange.json", 8_000_000, 20_000);
      if (res.status !== 200) throw new Error(`EDGAR company_tickers_exchange.json: HTTP ${res.status}`);
      result.ciks = buildCikMap(JSON.parse(res.text) as { fields?: string[]; data?: unknown[][] }, new Set(opts.universe ?? []));
      log(`CIK map: ${Object.keys(result.ciks).length} companies`);
    }
    const map = result.ciks;
    counts.ciks = Object.keys(map).length;
    if (!counts.ciks) return result;

    // Latest-filings feeds.
    if (opts.live !== false && !stop()) {
      const per = 4;
      const rotating = opts.allFeeds ? FEEDS_ROTATING : Array.from({ length: per }, (_, i) => FEEDS_ROTATING[(next.feed + i) % FEEDS_ROTATING.length]!);
      // All feeds at once: EdgarClient still starts the requests gapMs apart.
      const perFeed = await Promise.all(
        [...FEEDS_ALWAYS, ...rotating].map(async (type): Promise<Candidate[]> => {
          if (stop()) return [];
          let res: EdgarResponse;
          try {
            res = await edgar.getHedged(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=${encodeURIComponent(type)}&company=&dateb=&owner=include&start=0&count=100&output=atom`, 2_000_000, FEED_TIMEOUT_MS, FEED_HEDGE_MS);
          } catch (err) {
            // A slow feed is polled again next batch (and the daily index heals any gap); only a rate limit ends the batch.
            if (err instanceof EdgarLimited || opts.signal?.aborted) throw err;
            log(`Feed ${type}: ${err instanceof Error ? err.message : String(err)}`);
            return [];
          }
          counts.feeds++;
          if (res.status !== 200) return [];
          const byAcc = new Map<string, Candidate>();
          for (const e of parseAtom(res.text)) {
            if (!FILING_FORMS.has(e.form) || !e.acceptedAt) continue;
            if (is13D(e.form) && !/subject/i.test(e.role)) continue;
            const c = byAcc.get(e.accession) ?? { accession: e.accession, form: e.form, ciks: [], acceptedAt: e.acceptedAt, items: e.items };
            c.ciks.push(e.cik);
            byAcc.set(e.accession, c);
          }
          return [...byAcc.values()];
        }),
      );
      if (!opts.allFeeds) next.feed = (next.feed + per) % FEEDS_ROTATING.length;
      counts.found += addPending(pending, seen, map, perFeed.flat());
    }

    // Daily form indexes: backfill and gap healing.
    const done = new Set(next.indexDays);
    const today = nyToday();
    const oldest = opts.since ?? indexDaysToRead(today, KEEP_FILING_DAYS, new Set()).at(-1)!;
    const span = Math.max(1, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${oldest}T12:00:00Z`)) / 86_400_000));
    for (const day of indexDaysToRead(today, span, done).slice(0, opts.indexDays ?? 0)) {
      if (stop()) break;
      const ymd = day.replace(/-/g, "");
      const res = await edgar.get(`https://www.sec.gov/Archives/edgar/daily-index/${day.slice(0, 4)}/${quarter(day)}/form.${ymd}.idx`, 8_000_000, 30_000);
      const age = (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000;
      if (res.status === 200) {
        const entries = parseFormIndex(res.text);
        const byAcc = new Map<string, Candidate>();
        for (const e of entries) {
          // Late or re-disseminated filings carry an old filing date: skip those past retention.
          if (e.date < oldest) continue;
          const [y, m, d] = e.date.split("-").map(Number);
          const c = byAcc.get(e.accession) ?? { accession: e.accession, form: e.form, ciks: [], acceptedAt: nyTime(y!, m!, d!, 12), items: [] };
          c.ciks.push(e.cik);
          byAcc.set(e.accession, c);
        }
        const n = addPending(pending, seen, map, [...byAcc.values()]);
        counts.found += n;
        log(`Daily index ${day}: ${byAcc.size} filings of the covered forms, ${n} new`);
      } else if (!(res.status === 404 && age >= 3)) {
        // Not published yet (yesterday's index can come late): try again next batch.
        continue;
      }
      done.add(day);
      counts.indexDays++;
      next.indexDays = [...done].sort();
    }

    // Complete what was found, newest first.
    const queue = () => [...pending.values()].filter((p) => p.tries < MAX_TRIES).sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
    for (let rows = queue().slice(0, 40); rows.length && !stop(); rows = queue().slice(0, 40)) {
      // A few filings at once: EdgarClient still starts requests gapMs apart.
      let at = 0;
      let taken = 0;
      let limited: EdgarLimited | null = null;
      const room = limit - result.filings.length;
      if (room <= 0) {
        result.stoppedBy = "count";
        break;
      }
      const worker = async () => {
        while (at < rows.length && taken < room && !limited && !stop()) {
          const row = rows[at++]!;
          taken++;
          try {
            const r = await complete(edgar, map, row);
            if (r === "failed") {
              counts.failed++;
              continue;
            }
            pending.delete(row.accession);
            if (r === "dropped") counts.dropped++;
            else {
              counts.completed++;
              result.filings.push(r);
              opts.onRow?.(r);
            }
          } catch (err) {
            if (err instanceof EdgarLimited) {
              limited = err;
              return;
            }
            counts.failed++;
            log(`${row.accession}: ${err instanceof Error ? err.message : String(err)}`);
          }
          const handled = counts.completed + counts.dropped + counts.failed;
          if (handled % 200 === 0) log(`${handled} filings handled (${counts.completed} completed, ${counts.dropped} dropped, ${counts.failed} failed), now at ${row.publishedAt.slice(0, 10)}`);
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, opts.workers ?? 3) }, worker));
      if (limited) throw limited;
    }
  } catch (err) {
    if (err instanceof EdgarLimited) {
      result.stoppedBy = "limit";
      log(err.message);
    } else if (opts.signal?.aborted) result.stoppedBy = "signal";
    else throw err;
  }
  counts.calls = edgar.calls;
  // Filings that failed MAX_TRIES times are given up: they stay out of `pending`.
  result.pending = [...pending.values()].filter((p) => p.tries < MAX_TRIES);
  return result;
}

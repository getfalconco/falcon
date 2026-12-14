import pg from "pg";
import { isFilingId, tickerNames, type CikMap, type StoredDoc } from "./filings.ts";
import { feedIndex, feedSymbols, type FeedIndex } from "./market.ts";
import { attachNewsLabels, labelFilterSql, type NewsLabel, type NewsLabelFilter } from "./labels.ts";
import { dropMisnamed, headlineKey, isClickbait, relevantSymbols } from "./relevance.ts";
import { DEFAULT_SPLIT, NO_INPUTS, normTicker, planRun, priorityTiers, sp500, type PriorityInputs, type Split } from "./schedule.ts";

/**
 * Company news for every US-listed company, kept in Postgres
 * (public.news_items, migration supabase/migrations/20261126_news_items.sql).
 *
 * Each sweeper run splits its Finnhub calls into tiers (lib/news/schedule.ts):
 * the market-wide feeds, a hot tier (members' tickers, earnings, recent IPOs,
 * the busiest names) checked every few minutes, a warm tier (the S&P 500)
 * checked about every 40 minutes, and the tail, which walks the whole US
 * universe alphabetically from a stored cursor. Priority calls ask
 * /company-news for yesterday and today, the tail for the last few days, and
 * the articles are upserted. The cursor and a lease live in
 * public.news_sweep_state, so the tail resumes where it left off and only one
 * sweeper (the Netlify scheduled function or a local run) calls Finnhub at a
 * time.
 *
 * Articles are tagged only with the tickers they are mainly about (named in
 * the headline or the summary's first sentence). Listicle and clickbait
 * headlines (lib/news/relevance.ts) are stored too, so the news
 * classification (packages/engine/src/news) can label them, and readers
 * hide them.
 *
 * Readers get the articles merged with SEC EDGAR filings
 * (public.news_filings, lib/news/filings.ts), newest first; `kind` tells
 * them apart.
 *
 * Used by netlify/functions/news-sweep.mts, scripts/news-sweep.ts (run by
 * Node directly, so this file sticks to type-only TypeScript syntax and
 * imports nothing but pg and its sibling modules) and GET /api/news.
 */

const FINNHUB = "https://finnhub.io/api/v1";
/** Exchanges kept from Finnhub's US list: NYSE, Nasdaq, NYSE American, NYSE Arca, Cboe BZX. OTC is left out. */
const EXCHANGES = new Set(["XNYS", "XNAS", "XASE", "ARCX", "BATS"]);
const TYPES = new Set(["Common Stock", "ADR", "REIT"]);
const UNIVERSE_MAX_AGE_MS = 24 * 3600_000;
const WINDOW_DAYS = 3;
/** Hot and warm symbols come up at least every hour or so: yesterday and today keep their answers small. */
const PRIORITY_WINDOW_DAYS = 1;
const KEEP_DAYS = 14;
/** Calls left for everything else that shares the key: below this many remaining in Finnhub's minute, the sweeper pauses. */
const RESERVE = 10;
/** A batch that may not wait on the limit still waits this long for Finnhub's minute to reset. */
const SHORT_WAIT_MS = 2_500;

/** `idleMs`: how long an unused connection stays open (a new one costs a TLS handshake and login, ~0.5-0.8 s to the pooler). */
export function createNewsPool(url: string, max = 2, idleMs = 10_000): pg.Pool {
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
  const pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max, idleTimeoutMillis: idleMs, connectionTimeoutMillis: 8_000 });
  pool.on("error", () => undefined);
  return pool;
}

// ---------------------------------------------------------------- reading

export type NewsKind = "news" | "filing";

export type NewsRow = {
  id: number;
  /** "news" for a Finnhub article, "filing" for an SEC EDGAR filing. */
  kind: NewsKind;
  symbols: string[];
  headline: string;
  summary: string;
  /** The publisher ("Yahoo", "Benzinga"), or "SEC EDGAR" for a filing. */
  source: string;
  url: string;
  image: string;
  category: string;
  publishedAt: string;
  /** Filings: the form ("8-K"), its 8-K item numbers, and its main document and EX-99 exhibits. Empty for articles. */
  form: string;
  items: string[];
  documents: StoredDoc[];
  /** The news classification (lib/news/labels.ts), when read with `labels: true`: the label, or null when the row has none. */
  classification?: NewsLabel | null;
};

const NEWS_COLUMNS = `id, 'news'::text as kind, symbols, headline, summary, source, url, image, category, published_at, ''::text as form, '{}'::text[] as items, '[]'::jsonb as documents`;
const FILING_COLUMNS = `id, 'filing'::text as kind, symbols, headline, summary, 'SEC EDGAR'::text as source, url, ''::text as image, 'filing'::text as category, published_at, form, items, documents`;

/** Where a page starts: after this row in the page's order. `id` breaks ties between rows published in the same second. */
export type NewsCursor = { at: string; id?: number };
export type NewsOrder = "asc" | "desc";

/** "2026-11-28T16:05:00.000Z_123456": a row's time and id, as GET /api/news hands it out. */
export function encodeNewsCursor(row: Pick<NewsRow, "publishedAt" | "id">): string {
  return `${row.publishedAt}_${row.id}`;
}

/** A cursor from GET /api/news, or a plain ISO time (older callers and Falcon AI's list_news). Null when unreadable. */
export function parseNewsCursor(raw: string): NewsCursor | null {
  const m = /^(.+)_(\d{1,19})$/.exec(raw);
  const at = Date.parse(m ? m[1] : raw);
  if (Number.isNaN(at)) return null;
  return m ? { at: new Date(at).toISOString(), id: Number(m[2]) } : { at: new Date(at).toISOString() };
}

type ReadOpts = {
  symbol?: string;
  /** Keep rows tagged with any of these tickers (the Today page's holdings). */
  symbols?: string[];
  limit: number;
  kind?: NewsKind;
  order?: NewsOrder;
  cursor?: NewsCursor;
  /** Attach each returned row's news classification (one more batched query for the page). */
  labels?: boolean;
  /** Keep only rows whose newest classification matches (impact, event type), across the whole table (lib/news/labels.ts labelFilterSql). */
  labelFilter?: NewsLabelFilter;
};

/**
 * Articles and filings merged, newest first. `before` (ISO time) pages back,
 * `symbol` keeps rows tagged with that ticker, `kind` keeps one of the two.
 * Falcon AI's list_news reads through this; GET /api/news uses readNewsPage.
 */
export async function readNews(pool: pg.Pool, opts: { symbol?: string; limit: number; before?: string; kind?: NewsKind; labels?: boolean }): Promise<NewsRow[]> {
  const cursor = opts.before ? (parseNewsCursor(opts.before) ?? undefined) : undefined;
  return (await readNewsPage(pool, { symbol: opts.symbol, limit: opts.limit, kind: opts.kind, cursor, labels: opts.labels })).rows;
}

/**
 * One page of articles and filings in time order (`desc`, the default, newest
 * first; `asc` oldest first), starting after `cursor`, with ties on the same
 * time broken by id. `next` is the cursor for the following page, null at the
 * end.
 *
 * Ingest stores clickbait (the news classification labels it), so articles
 * are checked here: the clickbait rules hide them, and so does a headline
 * already seen earlier on the page. Rows are
 * read in batches until `limit` rows pass, so a filtered page is still full
 * and `next` continues right after the last row returned.
 *
 * `labels: true` attaches each returned row's classification afterwards
 * (lib/news/labels.ts), so paging is the same with or without it.
 * `labelFilter` filters in the query itself (impact, event type), so every
 * page is full and the cursor walks the whole table under the filter.
 *
 * Article tickers the text writes only as another company's listing
 * ("Roche Holding (SWX:ROP)" stored under ROP before the sweeper learned
 * better, relevance.ts misnamedTicker) are left off the rows returned.
 */
export async function readNewsPage(pool: pg.Pool, opts: ReadOpts): Promise<{ rows: NewsRow[]; next: string | null }> {
  const page = await readCleanPage(pool, opts);
  if (page.rows.some((r) => r.kind === "news" && r.symbols.length)) {
    const names = await readTickerNames(pool);
    if (names.size) for (const r of page.rows) if (r.kind === "news") r.symbols = dropMisnamed(r.symbols, `${r.headline}\n${r.summary}`, names);
  }
  if (opts.labels) await attachNewsLabels(pool, page.rows);
  return page;
}

async function readCleanPage(pool: pg.Pool, opts: ReadOpts): Promise<{ rows: NewsRow[]; next: string | null }> {
  const out: NewsRow[] = [];
  const seen = new Set<string>();
  let cursor = opts.cursor;
  for (let round = 0; round < 4; round++) {
    const want = opts.limit - out.length;
    const batch = want + Math.min(100, Math.ceil(want / 4) + 10);
    const rows = await readNewsRows(pool, { ...opts, limit: batch, cursor });
    for (const r of rows) {
      if (!keepRow(r, seen)) continue;
      out.push(r);
      if (out.length === opts.limit) return { rows: out, next: encodeNewsCursor(r) };
    }
    if (rows.length < batch) return { rows: out, next: null };
    const last = rows[rows.length - 1];
    cursor = { at: last.publishedAt, id: last.id };
  }
  // Almost every row filtered out: a short page, and the next one starts after the last row read.
  return { rows: out, next: cursor?.id !== undefined ? encodeNewsCursor({ publishedAt: cursor.at, id: cursor.id }) : null };
}

/** Rows stored for a filter (before the read-time clickbait and repeat checks). */
export async function countNews(pool: pg.Pool, opts: { symbol?: string; kind?: NewsKind; labelFilter?: NewsLabelFilter }): Promise<number> {
  const args: unknown[] = opts.symbol ? [[opts.symbol]] : [];
  const filter = (table: "news_items" | "news_filings") => {
    const where = [...(opts.symbol ? ["t.symbols @> $1::text[]"] : []), labelFilterSql(table, "t", opts.labelFilter, args)].filter(Boolean);
    return where.length ? `where ${where.join(" and ")}` : "";
  };
  const parts = [
    ...(opts.kind !== "filing" ? [`(select count(*) from public.news_items t ${filter("news_items")})`] : []),
    ...(opts.kind !== "news" ? [`(select count(*) from public.news_filings t ${filter("news_filings")})`] : []),
  ];
  const { rows } = await pool.query<{ n: string }>(`select ${parts.join(" + ")} as n`, args);
  return Number(rows[0]?.n ?? 0);
}

/** Drops clickbait articles and articles repeating an earlier article's headline. Filings pass untouched. Pure. */
export function cleanNewsRows(rows: NewsRow[]): NewsRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => keepRow(r, seen));
}

function keepRow(r: NewsRow, seen: Set<string>): boolean {
  if (r.kind === "filing") return true;
  if (isClickbait(r.headline)) return false;
  const key = headlineKey(r.headline);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

async function readNewsRows(pool: pg.Pool, opts: ReadOpts): Promise<NewsRow[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  const asc = opts.order === "asc";
  if (opts.symbol) {
    args.push([opts.symbol]);
    where.push(`symbols @> $${args.length}::text[]`);
  }
  if (opts.symbols?.length) {
    args.push(opts.symbols);
    where.push(`symbols && $${args.length}::text[]`);
  }
  if (opts.cursor) {
    const op = asc ? ">" : "<";
    args.push(opts.cursor.at);
    const at = `$${args.length}::timestamptz`;
    if (opts.cursor.id === undefined) where.push(`published_at ${op} ${at}`);
    else {
      args.push(opts.cursor.id);
      // Spelled out rather than a row comparison, so the published_at index still applies.
      where.push(`published_at ${op}= ${at} and (published_at ${op} ${at} or id ${op} $${args.length}::bigint)`);
    }
  }
  args.push(opts.limit);
  const limit = `$${args.length}`;
  const dir = asc ? "asc" : "desc";
  const part = (columns: string, table: "news_items" | "news_filings") => {
    const all = [...where, labelFilterSql(table, "t", opts.labelFilter, args)].filter(Boolean);
    const filter = all.length ? `where ${all.join(" and ")}` : "";
    return `(select ${columns} from public.${table} t ${filter} order by published_at ${dir}, id ${dir} limit ${limit})`;
  };
  const parts = [
    ...(opts.kind !== "filing" ? [part(NEWS_COLUMNS, "news_items")] : []),
    ...(opts.kind !== "news" ? [part(FILING_COLUMNS, "news_filings")] : []),
  ];
  const { rows } = await pool.query<DbNewsRow>(`select * from (${parts.join(" union all ")}) t order by published_at ${dir}, id ${dir} limit ${limit}`, args);
  return rows.map(toNewsRow);
}

type DbNewsRow = {
  id: string;
  kind: string;
  symbols: string[];
  headline: string;
  summary: string;
  source: string;
  url: string;
  image: string;
  category: string;
  published_at: Date;
  form: string;
  items: string[];
  documents: StoredDoc[] | null;
};

function toNewsRow(r: DbNewsRow): NewsRow {
  return {
    id: Number(r.id),
    kind: r.kind === "filing" ? "filing" : "news",
    symbols: r.symbols,
    headline: r.headline,
    summary: r.summary,
    source: r.source,
    url: r.url,
    image: r.image,
    category: r.category,
    publishedAt: r.published_at.toISOString(),
    form: r.form ?? "",
    items: r.items ?? [],
    documents: Array.isArray(r.documents) ? r.documents : [],
  };
}

/** One article (by its Finnhub id) or filing (ids from 1e15 up), or null. */
export async function readNewsItem(pool: pg.Pool, id: number): Promise<NewsRow | null> {
  const { rows } = await pool.query<DbNewsRow>(
    isFilingId(id) ? `select ${FILING_COLUMNS} from public.news_filings where id = $1` : `select ${NEWS_COLUMNS} from public.news_items where id = $1`,
    [id],
  );
  return rows[0] ? toNewsRow(rows[0]) : null;
}

// ---------------------------------------------------------------- relevance

const NAMES_MAX_AGE_MS = 3600_000;
let namesCache: { at: number; names: Map<string, string> } | null = null;

/** ticker -> company name, from the filings sweeper's SEC map (empty before it has run). Cached an hour. */
export async function readTickerNames(pool: pg.Pool): Promise<Map<string, string>> {
  if (namesCache && Date.now() - namesCache.at < NAMES_MAX_AGE_MS) return namesCache.names;
  let names = new Map<string, string>();
  try {
    const { rows } = await pool.query<{ ciks: CikMap }>(`select ciks from public.filing_sweep_state where id = 1`);
    names = tickerNames(rows[0]?.ciks ?? {});
  } catch {
    // No filings table yet: keep every symbol Finnhub lists.
  }
  namesCache = { at: Date.now(), names };
  return names;
}

/**
 * The tickers to store an article under: the swept symbol and Finnhub's
 * `related`, cut to those the article is mainly about. Empty for an article
 * that only mentions the companies in passing. Clickbait is tagged like any
 * other article: it is stored, and readers hide it. Pure.
 */
export function articleSymbols(symbol: string, a: { headline?: string; summary?: string; related?: string }, names: Map<string, string>): string[] {
  const headline = a.headline ?? "";
  const all = [...new Set([symbol, ...(a.related ?? "").split(",").map((s) => s.trim().toUpperCase())].filter(Boolean))];
  return relevantSymbols(all, headline, a.summary ?? "", names);
}

// ---------------------------------------------------------------- Finnhub

type FinnhubSymbol = { symbol?: string; type?: string; mic?: string };
type FinnhubArticle = {
  id?: number;
  category?: string;
  datetime?: number;
  headline?: string;
  image?: string;
  related?: string;
  source?: string;
  summary?: string;
  url?: string;
};

type Limit = { remaining: number | null; resetAt: number | null };

function readLimit(res: Response): Limit {
  const remaining = Number(res.headers.get("x-ratelimit-remaining"));
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  return {
    remaining: res.headers.has("x-ratelimit-remaining") && Number.isFinite(remaining) ? remaining : null,
    resetAt: res.headers.has("x-ratelimit-reset") && Number.isFinite(reset) ? reset * 1000 : null,
  };
}

class FinnhubError extends Error {
  status: number;
  limit: Limit;
  constructor(status: number, limit: Limit, message: string) {
    super(message);
    this.status = status;
    this.limit = limit;
  }
}

async function finnhub<T>(path: string, key: string, timeoutMs = 7_000): Promise<{ body: T; limit: Limit }> {
  const res = await fetch(`${FINNHUB}${path}`, { headers: { "X-Finnhub-Token": key }, signal: AbortSignal.timeout(timeoutMs) });
  const limit = readLimit(res);
  if (!res.ok) throw new FinnhubError(res.status, limit, `Finnhub ${path.split("?")[0]}: HTTP ${res.status}`);
  return { body: (await res.json()) as T, limit };
}

/** Finnhub's US list cut to common stocks, ADRs and REITs on the main exchanges, sorted. One API call. */
export async function fetchUniverse(key: string): Promise<{ symbols: string[]; limit: Limit }> {
  const { body, limit } = await finnhub<FinnhubSymbol[]>("/stock/symbol?exchange=US", key, 20_000);
  const set = new Set<string>();
  for (const s of Array.isArray(body) ? body : []) {
    if (s.symbol && s.type && s.mic && TYPES.has(s.type) && EXCHANGES.has(s.mic)) set.add(s.symbol.toUpperCase());
  }
  return { symbols: [...set].sort(), limit };
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- sweeping

export type SweepOptions = {
  /** Who holds the lease while this runs, e.g. "netlify:ab12" or "local:host:123". */
  owner: string;
  /** How long the lease lasts; renewed during a long batch. A crashed sweeper frees it after this. */
  leaseMs: number;
  /** Most Finnhub calls this batch makes (the universe refresh counts as one). */
  maxCalls: number;
  /** Stop starting calls once this much time has passed. */
  budgetMs: number;
  /** Least time between the starts of two Finnhub calls (60000 / calls per minute when pacing, ~50 ms for a burst). */
  intervalMs: number;
  /** Finnhub calls in flight at once (default 1). */
  concurrency?: number;
  /** On a 429 or a nearly spent minute: true waits for Finnhub's reset and goes on, false ends the batch. */
  waitOnLimit: boolean;
  /** How the calls split between the tiers (lib/news/schedule.ts); default DEFAULT_SPLIT. */
  split?: Split;
  /** Which slice of the hot and warm tiers this run checks; default the current minute. */
  tick?: number;
  /**
   * Reads only: no lease, no prune, no universe refresh, no upsert, no cursor
   * move. `articles` counts the articles not stored yet. For measuring
   * against production without disturbing it; keep maxCalls small, since the
   * production sweeper shares the Finnhub minute.
   */
  dryRun?: boolean;
  signal?: AbortSignal;
  log?: (line: string) => void;
};

export type SweepResult = {
  /** Set when another sweeper holds the lease; nothing was called. */
  heldBy?: { owner: string; until: string };
  calls: number;
  /** Tail symbols the cursor moved past. */
  symbols: number;
  /** Hot and warm symbols checked. */
  priority: number;
  /** Market-feed articles that named a company. */
  market: number;
  /** Articles inserted or changed (dry run: not stored yet). */
  articles: number;
  rateLimited: number;
  errors: number;
  lastSymbol: string | null;
  universe: number;
  pruned: number;
  /** Tier sizes, minutes per lap and the market feed read this run. */
  tiers?: { hot: number; warm: number; hotLap: number; warmLap: number; feed: string | null };
  ms: number;
  stoppedBy: "calls" | "budget" | "limit" | "signal" | "lease" | "auth" | "held";
};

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

type State = { universe: string[]; universe_at: Date | null; last_symbol: string | null; lease_owner: string | null; lease_until: Date | null };

async function acquire(pool: pg.Pool, owner: string, leaseMs: number): Promise<{ ok: true; state: State } | { ok: false; owner: string; until: Date }> {
  const take = () =>
    pool.query<State>(
      `update public.news_sweep_state
          set lease_owner = $1, lease_until = now() + make_interval(secs => $2::double precision / 1000), updated_at = now()
        where id = 1 and (lease_until is null or lease_until < now() or lease_owner = $1)
        returning universe, universe_at, last_symbol, lease_owner, lease_until`,
      [owner, leaseMs],
    );
  let { rows } = await take();
  if (rows[0]) return { ok: true, state: rows[0] };
  const held = await pool.query<{ lease_owner: string; lease_until: Date }>(`select lease_owner, lease_until from public.news_sweep_state where id = 1`);
  if (!held.rows[0]) {
    // First run ever: create the state row, then take it.
    await pool.query(`insert into public.news_sweep_state (id) values (1) on conflict (id) do nothing`);
    ({ rows } = await take());
    if (rows[0]) return { ok: true, state: rows[0] };
  }
  return { ok: false, owner: held.rows[0]?.lease_owner ?? "unknown", until: held.rows[0]?.lease_until ?? new Date() };
}

/** Frees the lease if `owner` still holds it. */
export async function releaseLease(pool: pg.Pool, owner: string): Promise<void> {
  await pool.query(`update public.news_sweep_state set lease_until = now(), updated_at = now() where id = 1 and lease_owner = $1`, [owner]);
}

type Tagged = { a: FinnhubArticle; symbols: string[] };

/**
 * Finnhub's `datetime` for Benzinga articles is exactly 4 hours (14,400 s)
 * before the real publish time, in summer and winter alike (measured
 * 2026-12-10 against the companies' own 8-K acceptance times: Benzinga's
 * "EPS beats" headlines sat 3.9 to 4.1 hours before the filing for 21
 * results from 2026-09-22 to 2026-12-09, under daylight time and standard
 * time, while Yahoo's same-minute items match the filing; no stored Benzinga
 * row was fetched sooner than 4.1 hours after its time). A fixed offset that
 * does not follow daylight saving rules out a New York time read without its
 * zone (that would be 4 hours in summer, 5 in winter): Finnhub subtracts a
 * constant 4 hours from Benzinga's own UTC time. So 4 hours are added back
 * here, before anything is stored.
 */
export const BENZINGA_DATETIME_LAG_S = 4 * 3600;

/**
 * An article's real publish time in Unix seconds: Finnhub's `datetime`, plus
 * BENZINGA_DATETIME_LAG_S for Benzinga. Never later than `nowMs` (the fetch):
 * should Finnhub fix its times, new Benzinga articles are stored at the
 * fetch time instead of in the future. Pure.
 */
export function publishedSeconds(a: Pick<FinnhubArticle, "source" | "datetime">, nowMs: number): number {
  const t = a.datetime ?? 0;
  if (a.source !== "Benzinga") return t;
  return Math.min(t + BENZINGA_DATETIME_LAG_S, Math.floor(nowMs / 1000));
}

/** The article with its corrected publish time (publishedSeconds). Pure. */
const withPublished = (a: FinnhubArticle, nowMs: number): FinnhubArticle => {
  const t = publishedSeconds(a, nowMs);
  return t === a.datetime ? a : { ...a, datetime: t };
};

/**
 * Keeps the articles worth storing from one symbol's /company-news answer and
 * merges them into `into` by article id (an article found under two swept
 * symbols keeps both symbols' tickers). Times are corrected first
 * (publishedSeconds). Pure given `nowMs`.
 */
export function collectArticles(into: Map<number, Tagged>, symbol: string, articles: FinnhubArticle[], keepAfterMs: number, names: Map<string, string>, nowMs: number = Date.now()): void {
  for (const raw of articles) {
    if (typeof raw.id !== "number" || !raw.headline || !raw.url || typeof raw.datetime !== "number") continue;
    const a = withPublished(raw, nowMs);
    if (a.datetime! * 1000 < keepAfterMs) continue;
    const symbols = articleSymbols(symbol, a, names);
    if (!symbols.length) continue;
    const seen = into.get(raw.id);
    if (seen) seen.symbols = [...new Set([...seen.symbols, ...symbols])];
    else into.set(raw.id, { a, symbols });
  }
}

/**
 * Like collectArticles for a market-wide feed answer (no tickers): keeps the
 * articles whose headline names a company (lib/news/market.ts) and returns
 * how many. Times are corrected first (publishedSeconds). Pure given `nowMs`.
 */
export function collectFeed(into: Map<number, Tagged>, articles: FinnhubArticle[], keepAfterMs: number, index: FeedIndex, universe: ReadonlySet<string>, names: Map<string, string>, nowMs: number = Date.now()): number {
  let kept = 0;
  for (const raw of articles) {
    if (typeof raw.id !== "number" || !raw.headline || !raw.url || typeof raw.datetime !== "number") continue;
    const a = withPublished(raw, nowMs);
    if (a.datetime! * 1000 < keepAfterMs) continue;
    const symbols = feedSymbols(index, universe, raw.headline, names);
    if (!symbols.length) continue;
    kept++;
    const seen = into.get(raw.id);
    if (seen) seen.symbols = [...new Set([...seen.symbols, ...symbols])];
    else into.set(raw.id, { a, symbols });
  }
  return kept;
}

/**
 * One multi-row upsert for a whole batch (ids must be unique, which
 * collectArticles ensures). A stored row is rewritten only when the answer
 * adds a ticker or changes its text, so hot names checked every few minutes
 * do not rewrite their unchanged articles, and fetched_at stays the time the
 * row was stored or last changed (the news classification's live job reads
 * rows by it). Returns the rows inserted or changed.
 */
async function upsertArticles(pool: pg.Pool, byId: Map<number, Tagged>): Promise<number> {
  if (!byId.size) return 0;
  const tagged = [...byId.values()];
  const list = tagged.map((t) => t.a);
  const res = await pool.query(
    `insert into public.news_items as n (id, symbols, headline, summary, source, url, image, category, published_at, fetched_at)
     select t.id, string_to_array(t.rel, ','), t.headline, t.summary, t.source, t.url, t.image, t.category, to_timestamp(t.ts), now()
       from unnest($1::bigint[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::double precision[])
         as t(id, rel, headline, summary, source, url, image, category, ts)
     on conflict (id) do update set
       symbols = (select array_agg(distinct s order by s) from unnest(n.symbols || excluded.symbols) as s),
       headline = excluded.headline,
       summary = excluded.summary,
       image = excluded.image,
       fetched_at = now()
     where not (n.symbols @> excluded.symbols)
        or n.headline is distinct from excluded.headline
        or n.summary is distinct from excluded.summary
        or n.image is distinct from excluded.image`,
    [
      list.map((a) => a.id),
      tagged.map((t) => [...t.symbols].sort().join(",")),
      list.map((a) => a.headline ?? ""),
      list.map((a) => a.summary ?? ""),
      list.map((a) => a.source ?? ""),
      list.map((a) => a.url ?? ""),
      list.map((a) => a.image ?? ""),
      list.map((a) => a.category ?? ""),
      list.map((a) => a.datetime ?? 0),
    ],
  );
  return res.rowCount ?? 0;
}

/** Dry runs: how many collected articles are not stored yet (a read), each logged with how long ago it was published. */
async function countUnstored(pool: pg.Pool, byId: Map<number, Tagged>, log: (line: string) => void): Promise<number> {
  if (!byId.size) return 0;
  const { rows } = await pool.query<{ id: string }>(`select id from public.news_items where id = any($1::bigint[])`, [[...byId.keys()]]);
  const stored = new Set(rows.map((r) => Number(r.id)));
  const fresh = [...byId.values()].filter((t) => !stored.has(t.a.id!));
  for (const t of fresh.sort((x, y) => (y.a.datetime ?? 0) - (x.a.datetime ?? 0)).slice(0, 20)) {
    log(`not stored yet: ${t.symbols.join(",")} ${Math.round((Date.now() / 1000 - (t.a.datetime ?? 0)) / 60)} min old  ${(t.a.headline ?? "").slice(0, 90)}`);
  }
  return fresh.length;
}

/**
 * What the hot and warm tiers are built from (lib/news/schedule.ts), in one
 * query: every member's tickers (onboarding_responses.watchlist, which holds
 * imported positions' tickers too, so the portfolio tables are not read),
 * earnings dates from yesterday to four days out (New York), IPO prospectuses
 * of the last 30 days (calendar_events lock-ups) and the 150 tickers with the
 * most stories in the last 3 days. Empty on any error: the S&P 500 alone
 * still makes the warm tier.
 */
export async function readPriorityInputs(pool: pg.Pool, log: (line: string) => void = () => undefined): Promise<PriorityInputs> {
  try {
    const { rows } = await pool.query<{ members: string[]; earnings: string[]; ipos: string[]; busiest: string[] }>(
      `with today as (select (now() at time zone 'America/New_York')::date as d)
       select
         coalesce((select array_agg(distinct t) from public.onboarding_responses o,
                     jsonb_array_elements_text(case when jsonb_typeof(o.watchlist) = 'array' then o.watchlist else '[]'::jsonb end) t), '{}') as members,
         coalesce((select array_agg(e.ticker || ' ' || (e.report_date - today.d)) from public.earnings_calendar e, today
                    where e.report_date between today.d - 1 and today.d + 4 and e.fetched_at > now() - interval '4 days'), '{}') as earnings,
         coalesce((select array_agg(distinct c.ticker) from public.calendar_events c, today
                    where c.type = 'lockup' and c.ticker is not null
                      and case when c.details->>'prospectusDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                               then (c.details->>'prospectusDate')::date >= today.d - 30 else false end), '{}') as ipos,
         coalesce((select array_agg(s order by n desc, s) from (
                    select s, count(*) as n from public.news_items, unnest(symbols) s
                     where published_at > now() - interval '3 days' group by s order by n desc, s limit 150) b), '{}') as busiest`,
    );
    const r = rows[0];
    if (!r) return NO_INPUTS;
    return {
      members: r.members.map(normTicker),
      earnings: r.earnings.map((x) => {
        const [ticker = "", day = ""] = x.split(" ");
        return { ticker: normTicker(ticker), day: Number(day) };
      }),
      ipos: r.ipos.map(normTicker),
      busiest: r.busiest,
    };
  } catch (err) {
    log(`Priority inputs unavailable: ${err instanceof Error ? err.message : String(err)}`);
    return NO_INPUTS;
  }
}

/**
 * One batch: takes the lease, prunes old rows, refreshes the universe when it
 * is a day old, then makes this run's calls (lib/news/schedule.ts planRun:
 * a market feed, hot and warm symbols, then tail symbols from the cursor on),
 * `concurrency` at a time with call starts `intervalMs` apart, never past
 * Finnhub's minute (it keeps RESERVE calls free past the calls still in
 * flight). The articles go in with one upsert and the cursor moves once, at
 * the end, past the tail symbols done. Leaves the lease held; call
 * releaseLease when done.
 */
export async function sweepBatch(pool: pg.Pool, key: string, opts: SweepOptions): Promise<SweepResult> {
  const started = Date.now();
  const result = await runBatch(pool, key, opts, started);
  result.ms = Date.now() - started;
  return result;
}

async function runBatch(pool: pg.Pool, key: string, opts: SweepOptions, started: number): Promise<SweepResult> {
  const log = opts.log ?? (() => undefined);
  const dry = opts.dryRun === true;
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? 1));
  const result: SweepResult = { calls: 0, symbols: 0, priority: 0, market: 0, articles: 0, rateLimited: 0, errors: 0, lastSymbol: null, universe: 0, pruned: 0, ms: 0, stoppedBy: "calls" };

  let state: State;
  if (dry) {
    const { rows } = await pool.query<State>(`select universe, universe_at, last_symbol, lease_owner, lease_until from public.news_sweep_state where id = 1`);
    if (!rows[0]) return result;
    state = rows[0];
  } else {
    const lease = await acquire(pool, opts.owner, opts.leaseMs);
    if (!lease.ok) return { ...result, heldBy: { owner: lease.owner, until: lease.until.toISOString() }, stoppedBy: "held" };
    state = lease.state;
  }
  result.lastSymbol = state.last_symbol;

  const [pruned, names, inputs] = await Promise.all([
    dry ? null : pool.query(`delete from public.news_items where published_at < now() - make_interval(days => $1)`, [KEEP_DAYS]),
    readTickerNames(pool),
    readPriorityInputs(pool, log),
  ]);
  result.pruned = pruned?.rowCount ?? 0;

  let stopped = false;
  const end = (why: SweepResult["stoppedBy"]) => {
    if (!stopped) result.stoppedBy = why;
    stopped = true;
  };
  let nextCallAt = 0;
  let pauseUntil = 0;
  let renewedAt = Date.now();
  /** Calls started and not answered yet: Finnhub may not have counted them in the latest reading. */
  let inFlight = 0;
  /** Latest rate-limit reading; below RESERVE plus the calls in flight, the batch waits for the reset or ends. */
  let lastLimit: Limit | null = null;
  const keepLease = async (): Promise<boolean> => {
    // Only a long, paced batch (the local sweeper) gets here; a burst finishes well inside its lease.
    if (dry || Date.now() - renewedAt < opts.leaseMs / 3) return true;
    renewedAt = Date.now();
    const r = await pool.query(
      `update public.news_sweep_state set lease_until = now() + make_interval(secs => $1::double precision / 1000), updated_at = now() where id = 1 and lease_owner = $2`,
      [opts.leaseMs, opts.owner],
    );
    if (r.rowCount) return true;
    log("Lease lost to another sweeper");
    end("lease");
    return false;
  };
  /** Waits for the pace and for room in Finnhub's minute, then reserves a call (the caller makes it and counts it out of inFlight). False when the batch should end instead. */
  const ready = async (): Promise<boolean> => {
    for (;;) {
      if (stopped || !(await keepLease())) return false;
      // No awaits from here to the reservation, so concurrent workers never overshoot maxCalls or the pace.
      if (stopped) return false;
      if (lastLimit && lastLimit.remaining !== null && lastLimit.remaining - inFlight < RESERVE) {
        const until = (lastLimit.resetAt ?? Date.now() + 60_000) + 1000;
        // A burst that straddles Finnhub's minute waits out a reset a few seconds off rather than ending.
        if (!opts.waitOnLimit && until - Date.now() > SHORT_WAIT_MS) {
          end("limit");
          return false;
        }
        if (until > pauseUntil) {
          pauseUntil = until;
          log(`Finnhub minute nearly spent (${lastLimit.remaining} left), waiting ${Math.round(Math.max(1000, until - Date.now()) / 1000)}s`);
        }
        lastLimit = null;
      }
      const now = Date.now();
      const at = Math.max(nextCallAt, pauseUntil);
      if (at > now) {
        await sleep(at - now, opts.signal);
        if (!opts.signal?.aborted) continue;
      }
      if (opts.signal?.aborted) {
        end("signal");
        return false;
      }
      if (result.calls >= opts.maxCalls) {
        end("calls");
        return false;
      }
      if (now - started >= opts.budgetMs) {
        end("budget");
        return false;
      }
      nextCallAt = now + opts.intervalMs;
      result.calls++;
      inFlight++;
      return true;
    }
  };

  let universe = state.universe;
  if (!dry && (!universe.length || !state.universe_at || Date.now() - state.universe_at.getTime() > UNIVERSE_MAX_AGE_MS)) {
    if (!(await ready())) return result;
    try {
      const fresh = await fetchUniverse(key).finally(() => inFlight--);
      lastLimit = fresh.limit;
      if (fresh.symbols.length > 1000) {
        universe = fresh.symbols;
        await pool.query(`update public.news_sweep_state set universe = $1, universe_at = now(), updated_at = now() where id = 1`, [universe]);
        log(`Universe refreshed: ${universe.length} symbols`);
      }
    } catch (err) {
      result.errors++;
      log(`Universe refresh failed: ${err instanceof Error ? err.message : String(err)}`);
      if (err instanceof FinnhubError && (err.status === 401 || err.status === 403)) {
        result.stoppedBy = "auth";
        return result;
      }
    }
  }
  result.universe = universe.length;
  if (!universe.length) return result;

  // First symbol after the cursor (the list is sorted), wrapping to the start.
  let start = 0;
  if (state.last_symbol) {
    const after = universe.findIndex((s) => s > state.last_symbol!);
    start = after === -1 ? 0 : after;
  }

  // This run's calls: the market feed, then hot, warm and tail symbols (lib/news/schedule.ts).
  const split = opts.split ?? DEFAULT_SPLIT;
  const tiers = priorityTiers(universe, sp500(), inputs, split);
  const plan = planRun(tiers, split, opts.tick ?? Math.floor(Date.now() / 60_000), opts.maxCalls);
  result.tiers = { hot: plan.sizes.hot, warm: plan.sizes.warm, hotLap: plan.sizes.hotLap, warmLap: plan.sizes.warmLap, feed: plan.market };
  type Job = { feed: string } | { symbol: string; tier: "hot" | "warm" | "tail"; slot: number };
  // Tail slot i is the i-th symbol from the cursor. The cursor later moves past
  // the done slots before the first one a 429 left undone.
  const tailCount = Math.min(plan.tail, universe.length);
  const jobs: Job[] = [
    ...(plan.market ? [{ feed: plan.market }] : []),
    ...plan.hot.map((symbol) => ({ symbol, tier: "hot" as const, slot: -1 })),
    ...plan.warm.map((symbol) => ({ symbol, tier: "warm" as const, slot: -1 })),
    ...Array.from({ length: tailCount }, (_, i) => ({ symbol: universe[(start + i) % universe.length]!, tier: "tail" as const, slot: i })),
  ];
  let feed: { index: FeedIndex; universe: Set<string> } | null = null;
  const feedLookup = () => (feed ??= { index: feedIndex(universe, names, new Set([...tiers.hot, ...tiers.warm])), universe: new Set(universe) });

  const done: boolean[] = [];
  const byId = new Map<number, Tagged>();
  const keepAfter = Date.now() - KEEP_DAYS * 86_400_000;
  let taken = 0;
  const worker = async () => {
    while (taken < jobs.length && (await ready())) {
      const job = jobs[taken++]!;
      const label = "feed" in job ? `news:${job.feed}` : job.symbol;
      for (;;) {
        const now = Date.now();
        const path =
          "feed" in job
            ? `/news?category=${job.feed}`
            : `/company-news?symbol=${encodeURIComponent(job.symbol)}&from=${isoDay(now - (job.tier === "tail" ? WINDOW_DAYS : PRIORITY_WINDOW_DAYS) * 86_400_000)}&to=${isoDay(now)}`;
        try {
          const { body, limit } = await finnhub<FinnhubArticle[]>(path, key).finally(() => inFlight--);
          // Responses arrive out of order: keep the lowest reading of the newest minute.
          if (!lastLimit || limit.remaining === null || lastLimit.remaining === null || (limit.resetAt ?? 0) > (lastLimit.resetAt ?? 0) || limit.remaining < lastLimit.remaining) lastLimit = limit;
          const list = Array.isArray(body) ? body : [];
          if ("feed" in job) {
            const f = feedLookup();
            result.market += collectFeed(byId, list, keepAfter, f.index, f.universe, names);
          } else {
            collectArticles(byId, job.symbol, list, keepAfter, names);
            if (job.tier === "tail") done[job.slot] = true;
            else result.priority++;
          }
          if (dry) log(`${"feed" in job ? "market" : job.tier} ${label}: ${list.length} articles in ${Date.now() - now} ms`);
        } catch (err) {
          const slot = "feed" in job ? -1 : job.slot;
          if (err instanceof FinnhubError && err.status === 429) {
            result.rateLimited++;
            lastLimit = { remaining: 0, resetAt: err.limit.resetAt ?? Date.now() + 60_000 };
            log(`429 on ${label}`);
            // Retry the same call after Finnhub's reset (or end the batch, leaving this slot undone).
            if (opts.waitOnLimit && (await ready())) continue;
            if (slot >= 0) done[slot] = false;
            end("limit");
            break;
          }
          if (err instanceof FinnhubError && err.status === 401) {
            result.errors++;
            log(`Finnhub refused the key (HTTP 401)`);
            if (slot >= 0) done[slot] = false;
            result.stoppedBy = "auth";
            stopped = true;
            break;
          }
          // Anything else (a bad symbol, a timeout, a 5xx): note it and move on.
          result.errors++;
          if (slot >= 0) done[slot] = true;
          log(`${label}: ${err instanceof Error ? err.message : String(err)}`);
        }
        break;
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  result.articles = dry ? await countUnstored(pool, byId, log) : await upsertArticles(pool, byId);

  let moved = 0;
  while (moved < tailCount && done[moved]) moved++;
  if (!moved) return result;
  const last = start + moved - 1;
  const wrapped = last >= universe.length - 1;
  const symbol = universe[last % universe.length]!;
  if (dry) {
    result.symbols = moved;
    result.lastSymbol = symbol;
    return result;
  }
  const updated = await pool.query(
    `update public.news_sweep_state
        set last_symbol = $1, passes = passes + $2::int, lease_until = now() + make_interval(secs => $3::double precision / 1000), updated_at = now()
      where id = 1 and lease_owner = $4`,
    [symbol, wrapped ? 1 : 0, opts.leaseMs, opts.owner],
  );
  if (!updated.rowCount) {
    result.stoppedBy = "lease";
    log("Lease lost to another sweeper");
    return result;
  }
  result.symbols = moved;
  result.lastSymbol = symbol;
  if (wrapped) log(`Finished a pass over ${universe.length} symbols`);
  return result;
}

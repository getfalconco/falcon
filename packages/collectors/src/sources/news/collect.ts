import { buildCikMap, tickerNames } from "../../shared/edgar.ts";
import { secGet } from "../../shared/http.ts";
import { dropMisnamed, headlineKey, isClickbait, relevantSymbols } from "../../shared/relevance.ts";
import { feedIndex, feedSymbols, type FeedIndex } from "./market.ts";
import { NO_INPUTS, planRun, priorityTiers, sp500, splitFor, type PriorityInputs, type Split } from "./schedule.ts";

/**
 * Company news for every US-listed company, from Finnhub.
 *
 * Each batch splits its Finnhub calls into tiers (schedule.ts): the
 * market-wide feeds, a hot tier (watched tickers, earnings, recent IPOs, the
 * busiest names: whatever the caller passes as `inputs`), a warm tier (the
 * S&P 500), and the tail, which walks the whole US universe alphabetically
 * from the cursor. Priority calls ask /company-news for yesterday and today,
 * the tail for the last few days. With `symbols`, the batch asks for those
 * alone.
 *
 * Nothing is stored: the articles come back, and `next` holds the cursor (the
 * last tail symbol, the tick and the universe list) for the batch after.
 *
 * Articles are tagged only with the tickers they are mainly about (named in
 * the headline or the summary's first sentence). Listicle and clickbait
 * headlines (shared/relevance.ts) come back too, so the news classification
 * can label them; `withoutClickbait` drops them.
 */

const FINNHUB = "https://finnhub.io/api/v1";
/** Exchanges kept from Finnhub's US list: NYSE, Nasdaq, NYSE American, NYSE Arca, Cboe BZX, Texas Stock Exchange. OTC is left out. */
const EXCHANGES = new Set(["XNYS", "XNAS", "XASE", "ARCX", "BATS", "TXSE"]);
const TYPES = new Set(["Common Stock", "ADR", "REIT"]);
const WINDOW_DAYS = 3;
/** Hot and warm symbols come up at least every hour or so: yesterday and today keep their answers small. */
const PRIORITY_WINDOW_DAYS = 1;
const KEEP_DAYS = 14;
/** Calls left for everything else that shares the key: below this many remaining in Finnhub's minute, the sweeper pauses. */
const RESERVE = 10;
/** A batch that may not wait on the limit still waits this long for Finnhub's minute to reset. */
const SHORT_WAIT_MS = 2_500;

/** A Finnhub article as collected. */
export type NewsRow = {
  id: number;
  /** Tickers the article is about, in Finnhub's dotted form (BRK.B). */
  symbols: string[];
  headline: string;
  summary: string;
  /** The publisher ("Yahoo", "Benzinga"). */
  source: string;
  url: string;
  image: string;
  category: string;
  publishedAt: string;
};

/** Drops clickbait articles and articles repeating an earlier article's headline. Pure. */
export function withoutClickbait<T extends { headline: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (isClickbait(r.headline)) return false;
    const key = headlineKey(r.headline);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Company names by ticker (SEC's list), which the tagging needs. */
export async function fetchTickerNames(): Promise<Map<string, string>> {
  const raw = JSON.parse(await secGet("https://www.sec.gov/files/company_tickers_exchange.json")) as { fields?: string[]; data?: unknown[][] };
  return tickerNames(buildCikMap(raw, new Set()));
}

/**
 * The tickers an article is about: the swept symbol and Finnhub's
 * `related`, cut to those the article is mainly about. Empty for an article
 * that only mentions the companies in passing. Clickbait is tagged like any
 * other article. Pure.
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

/** Where the next batch goes on. */
export type NewsCursor = {
  /** The last tail symbol done; the next batch starts after it. */
  lastSymbol: string | null;
  /** Which slice of the hot and warm tiers the next batch checks. */
  tick: number;
  /** Finnhub's US list, so the next batch saves that call. Refresh it daily by leaving it out. */
  universe: string[];
};

export type SweepOptions = {
  /** FINNHUB_API_KEY. */
  key: string;
  /** Ask for these tickers alone (Finnhub spelling), all over `days`. */
  symbols?: readonly string[];
  /** From an earlier batch's `next`. */
  cursor?: Partial<NewsCursor>;
  /** Article ids already collected: left out. */
  seen?: Iterable<number>;
  /** What to check often (schedule.ts); the default is none, so the S&P 500 (warm) and the tail share the calls. */
  inputs?: PriorityInputs;
  /** Company names by ticker (default: SEC's list, one free request). */
  names?: Map<string, string>;
  /** Most Finnhub calls this batch makes, the universe read included (default 40, or enough for `symbols`). */
  maxCalls?: number;
  /** Stop starting calls once this much time has passed (default: no limit). */
  budgetMs?: number;
  /** Least time between the starts of two Finnhub calls (default 1200, 50 a minute; 40 or so for a burst). */
  intervalMs?: number;
  /** Finnhub calls in flight at once (default 1). */
  concurrency?: number;
  /** On a 429 or a nearly spent minute: true waits for Finnhub's reset and goes on (default), false ends the batch. */
  waitOnLimit?: boolean;
  /** How the calls split between the tiers (schedule.ts); default splitFor(maxCalls). */
  split?: Split;
  /** Days a tail or `symbols` call looks back (default 3). */
  days?: number;
  signal?: AbortSignal;
  log?: (line: string) => void;
};

export type SweepResult = {
  articles: NewsRow[];
  next: NewsCursor;
  counts: {
    calls: number;
    /** Tail symbols (or `symbols`) the batch got through. */
    symbols: number;
    /** Hot and warm symbols checked. */
    priority: number;
    /** Market-feed articles that named a company. */
    market: number;
    rateLimited: number;
    errors: number;
    ms: number;
  };
  /** Tier sizes, runs per lap and the market feed read. */
  tiers?: { hot: number; warm: number; hotLap: number; warmLap: number; feed: string | null };
  stoppedBy: "calls" | "budget" | "limit" | "signal" | "auth";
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

type Tagged = { a: FinnhubArticle; symbols: string[] };

/** The row for an article; tickers its text gives to another company's listing are left off. */
const toRow = (a: FinnhubArticle, symbols: string[], names: Map<string, string>): NewsRow => ({
  id: a.id!,
  symbols: dropMisnamed([...symbols].sort(), `${a.headline}\n${a.summary ?? ""}`, names),
  headline: a.headline ?? "",
  summary: a.summary ?? "",
  source: a.source ?? "",
  url: a.url ?? "",
  image: a.image ?? "",
  category: a.category ?? "",
  publishedAt: new Date(a.datetime! * 1000).toISOString(),
});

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
 * articles whose headline names a company (market.ts) and returns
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
 * One batch: reads the universe unless the cursor holds it, then makes this
 * run's calls (schedule.ts planRun: a market feed, hot and warm symbols, then
 * tail symbols from the cursor on), `concurrency` at a time with call starts
 * `intervalMs` apart, never past Finnhub's minute (it keeps RESERVE calls free
 * past the calls still in flight). The cursor moves once, at the end, past the
 * tail symbols done.
 */
export async function collectNews(opts: SweepOptions): Promise<SweepResult> {
  const started = Date.now();
  const log = opts.log ?? (() => undefined);
  const { key } = opts;
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? 1));
  const intervalMs = opts.intervalMs ?? 1200;
  const budgetMs = opts.budgetMs ?? Infinity;
  const waitOnLimit = opts.waitOnLimit ?? true;
  const maxCalls = opts.maxCalls ?? opts.symbols?.length ?? 40;
  const tick = opts.cursor?.tick ?? Math.floor(started / 60_000);
  const next: NewsCursor = { lastSymbol: opts.cursor?.lastSymbol ?? null, tick, universe: opts.cursor?.universe ?? [] };
  const counts: SweepResult["counts"] = { calls: 0, symbols: 0, priority: 0, market: 0, rateLimited: 0, errors: 0, ms: 0 };
  const result: SweepResult = { articles: [], next, counts, stoppedBy: "calls" };
  const finish = () => {
    counts.ms = Date.now() - started;
    return result;
  };
  const names = opts.names ?? (await fetchTickerNames());

  let stopped = false;
  const end = (why: SweepResult["stoppedBy"]) => {
    if (!stopped) result.stoppedBy = why;
    stopped = true;
  };
  let nextCallAt = 0;
  let pauseUntil = 0;
  /** Calls started and not answered yet: Finnhub may not have counted them in the latest reading. */
  let inFlight = 0;
  /** Latest rate-limit reading; below RESERVE plus the calls in flight, the batch waits for the reset or ends. */
  let lastLimit: Limit | null = null;
  /** Waits for the pace and for room in Finnhub's minute, then reserves a call (the caller makes it and counts it out of inFlight). False when the batch should end instead. */
  const ready = async (): Promise<boolean> => {
    for (;;) {
      // No awaits from here to the reservation, so concurrent workers never overshoot maxCalls or the pace.
      if (stopped) return false;
      if (lastLimit && lastLimit.remaining !== null && lastLimit.remaining - inFlight < RESERVE) {
        const until = (lastLimit.resetAt ?? Date.now() + 60_000) + 1000;
        // A burst that straddles Finnhub's minute waits out a reset a few seconds off rather than ending.
        if (!waitOnLimit && until - Date.now() > SHORT_WAIT_MS) {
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
      if (counts.calls >= maxCalls) {
        end("calls");
        return false;
      }
      if (now - started >= budgetMs) {
        end("budget");
        return false;
      }
      nextCallAt = now + intervalMs;
      counts.calls++;
      inFlight++;
      return true;
    }
  };

  let universe = next.universe;
  if (!opts.symbols && !universe.length) {
    if (!(await ready())) return finish();
    const fresh = await fetchUniverse(key).finally(() => inFlight--);
    lastLimit = fresh.limit;
    if (fresh.symbols.length <= 1000) throw new Error(`Finnhub's US list has only ${fresh.symbols.length} symbols`);
    universe = next.universe = fresh.symbols;
    log(`Universe: ${universe.length} symbols`);
  }

  // First symbol after the cursor (the list is sorted), wrapping to the start.
  let start = 0;
  if (next.lastSymbol) {
    const after = universe.findIndex((s) => s > next.lastSymbol!);
    start = after === -1 ? 0 : after;
  }

  // This run's calls: the market feed, then hot, warm and tail symbols (schedule.ts).
  const split = opts.split ?? splitFor(maxCalls);
  const tiers = opts.symbols ? { hot: [], warm: [] } : priorityTiers(universe, sp500(), opts.inputs ?? NO_INPUTS, split);
  const plan = opts.symbols ? { market: null, hot: [], warm: [], tail: opts.symbols.length, sizes: { hot: 0, warm: 0, hotLap: 0, warmLap: 0 } } : planRun(tiers, split, tick, maxCalls);
  const walk = opts.symbols ?? universe;
  if (!opts.symbols) next.tick = tick + 1;
  result.tiers = { hot: plan.sizes.hot, warm: plan.sizes.warm, hotLap: plan.sizes.hotLap, warmLap: plan.sizes.warmLap, feed: plan.market };
  type Job = { feed: string } | { symbol: string; tier: "hot" | "warm" | "tail"; slot: number };
  // Tail slot i is the i-th symbol from the cursor. The cursor later moves past
  // the done slots before the first one a 429 left undone.
  const tailCount = Math.min(plan.tail, walk.length);
  const jobs: Job[] = [
    ...(plan.market ? [{ feed: plan.market }] : []),
    ...plan.hot.map((symbol) => ({ symbol, tier: "hot" as const, slot: -1 })),
    ...plan.warm.map((symbol) => ({ symbol, tier: "warm" as const, slot: -1 })),
    ...Array.from({ length: tailCount }, (_, i) => ({ symbol: walk[(start + i) % walk.length]!, tier: "tail" as const, slot: i })),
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
            : `/company-news?symbol=${encodeURIComponent(job.symbol)}&from=${isoDay(now - (job.tier === "tail" ? (opts.days ?? WINDOW_DAYS) : PRIORITY_WINDOW_DAYS) * 86_400_000)}&to=${isoDay(now)}`;
        try {
          const { body, limit } = await finnhub<FinnhubArticle[]>(path, key).finally(() => inFlight--);
          // Responses arrive out of order: keep the lowest reading of the newest minute.
          if (!lastLimit || limit.remaining === null || lastLimit.remaining === null || (limit.resetAt ?? 0) > (lastLimit.resetAt ?? 0) || limit.remaining < lastLimit.remaining) lastLimit = limit;
          const list = Array.isArray(body) ? body : [];
          if ("feed" in job) {
            const f = feedLookup();
            counts.market += collectFeed(byId, list, keepAfter, f.index, f.universe, names);
          } else {
            collectArticles(byId, job.symbol, list, keepAfter, names);
            if (job.tier === "tail") done[job.slot] = true;
            else counts.priority++;
          }
        } catch (err) {
          const slot = "feed" in job ? -1 : job.slot;
          if (err instanceof FinnhubError && err.status === 429) {
            counts.rateLimited++;
            lastLimit = { remaining: 0, resetAt: err.limit.resetAt ?? Date.now() + 60_000 };
            log(`429 on ${label}`);
            // Retry the same call after Finnhub's reset (or end the batch, leaving this slot undone).
            if (waitOnLimit && (await ready())) continue;
            if (slot >= 0) done[slot] = false;
            end("limit");
            break;
          }
          if (err instanceof FinnhubError && err.status === 401) {
            counts.errors++;
            log(`Finnhub refused the key (HTTP 401)`);
            if (slot >= 0) done[slot] = false;
            result.stoppedBy = "auth";
            stopped = true;
            break;
          }
          // Anything else (a bad symbol, a timeout, a 5xx): note it and move on.
          counts.errors++;
          if (slot >= 0) done[slot] = true;
          log(`${label}: ${err instanceof Error ? err.message : String(err)}`);
        }
        break;
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const seen = new Set(opts.seen ?? []);
  result.articles = [...byId.values()]
    .filter(({ a }) => !seen.has(a.id!))
    .map(({ a, symbols }) => toRow(a, symbols, names))
    .filter((r) => r.symbols.length)
    .sort((x, y) => (x.publishedAt < y.publishedAt ? 1 : -1));

  let moved = 0;
  while (moved < tailCount && done[moved]) moved++;
  counts.symbols = moved;
  if (!opts.symbols && moved) {
    const last = start + moved - 1;
    if (last >= universe.length - 1) log(`Finished a pass over ${universe.length} symbols`);
    next.lastSymbol = universe[last % universe.length]!;
  }
  return finish();
}

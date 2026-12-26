/**
 * Databento historical HTTP client. Every paid pull goes through
 * `DatabentoClient.getRange`, which prices it with the free
 * `metadata.get_cost` and reserves that price in the run's budget (spend.ts)
 * before it asks for data. Metadata and symbology calls are free.
 *
 * Nothing is stored: the client does not know what an earlier run bought, so
 * the same request made in two runs is paid twice.
 *
 * get_cost rounds up to 10-minute boundaries (UTC midnight for
 * `definition`), so the budget overstates the real bill slightly.
 *
 * Auth is HTTP Basic with the key as the user name and an empty password.
 * The key is never logged, printed or put in an error message.
 *
 * Responses are requested as JSON lines (`encoding=json`, `pretty_px`,
 * `pretty_ts`, `map_symbols`) compressed with zstd. Typed parsers for the
 * records the options and price collectors read are below.
 */

import zlib from "node:zlib";
import { nyInstantMs } from "./abnormal.ts";
import { requireEnv, type Env } from "./env.ts";
import { backoffMs, retryableStatus } from "./http.ts";
import { SpendGuard } from "./spend.ts";

/** One get_range request, as sent (form params). */
export type RangeRequest = {
  dataset: string;
  schema: string;
  symbols: string[];
  /** ISO 8601 date or datetime (UTC unless an offset is given). Inclusive. */
  start: string;
  /** Exclusive. */
  end: string;
  stype_in?: "raw_symbol" | "parent" | "instrument_id" | "continuous";
  limit?: number;
};

export const DATABENTO_BASE = "https://hist.databento.com/v0";

export type HttpResponseLike = {
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
};
export type HttpFn = (url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }) => Promise<HttpResponseLike>;

const defaultHttp: HttpFn = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(300_000) });

type ZstdZlib = { zstdDecompressSync?: (b: Buffer) => Buffer };
const zstdDecompress = (zlib as unknown as ZstdZlib).zstdDecompressSync;

export class DatabentoError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter: string | null = null,
  ) {
    super(message);
    this.name = "DatabentoError";
  }
}

export type PullOptions = {
  /** Refuse a single pull priced above this (on top of the run's budget). */
  maxCallUsd?: number;
  /** Only price the request: nothing reserved, no data. */
  dryRun?: boolean;
  /** Tries for the get_range call and its body (default PULL_ATTEMPTS). */
  attempts?: number;
  /** The caller's own get_cost answer for this exact request (it priced it already): not asked again. */
  pricedUsd?: number;
};

export type RangeResult<T = Record<string, unknown>> = {
  records: T[];
  /** What this call reserved from the budget (0 for a dry run). */
  costUsd: number;
  /** The get_cost estimate (also for a dry run). */
  pricedUsd: number;
  dryRun: boolean;
  /**
   * True when Databento answered 206 Partial Content: the body is valid but
   * some symbols did not resolve for the range (`warning` says which, when
   * Databento sent its X-Warning header).
   */
  partial?: boolean;
  warning?: string;
};

/** Tries at a paid pull: status codes worth a retry, dropped connections and bodies that do not decode. */
export const PULL_ATTEMPTS = 4;

export type ClientOptions = {
  apiKey: string;
  /** The run's budget. Without one nothing paid can be pulled (dry runs still price). */
  guard?: SpendGuard;
  http?: HttpFn;
  sleep?: (ms: number) => Promise<void>;
};

export class DatabentoClient {
  readonly guard: SpendGuard;
  private http: HttpFn;
  private apiKey: string;
  private sleep: (ms: number) => Promise<void>;

  constructor(opts: ClientOptions) {
    if (!opts.apiKey) throw new Error("DATABENTO_API_KEY is not set");
    this.guard = opts.guard ?? new SpendGuard(0);
    this.http = opts.http ?? defaultHttp;
    this.apiKey = opts.apiKey;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private auth(): string {
    return "Basic " + Buffer.from(`${this.apiKey}:`).toString("base64");
  }

  /**
   * One HTTP call with retries on 429 / 5xx / network errors. Any 2xx is a
   * success: Databento answers 206 Partial Content, with a valid body, when
   * some symbols do not resolve for the range. Never echoes the key.
   */
  private async call(method: "GET" | "POST", endpoint: string, params: Record<string, string>, attempts = 4): Promise<HttpResponseLike> {
    const qs = new URLSearchParams(params).toString();
    const url = method === "GET" ? `${DATABENTO_BASE}/${endpoint}?${qs}` : `${DATABENTO_BASE}/${endpoint}`;
    const headers: Record<string, string> = { Authorization: this.auth(), Accept: "application/json" };
    if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
    let last: unknown = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await this.sleep(backoffMs(attempt - 1, last instanceof RetryAfter ? last.retryAfter : null));
      try {
        const res = await this.http(url, { method, headers, body: method === "POST" ? qs : undefined });
        if (res.status >= 200 && res.status < 300) return res;
        const body = (await res.text()).slice(0, 600);
        if (retryableStatus(res.status) && attempt < attempts - 1) {
          last = new RetryAfter(res.headers.get("retry-after"), res.status, body);
          continue;
        }
        throw new DatabentoError(res.status, `Databento ${endpoint} HTTP ${res.status}: ${body}`, res.headers.get("retry-after"));
      } catch (err) {
        if (err instanceof DatabentoError) throw err;
        last = err;
      }
    }
    const why = last instanceof RetryAfter ? `HTTP ${last.status}: ${last.body}` : last instanceof Error ? last.message : String(last);
    throw new DatabentoError(0, `Databento ${endpoint} failed after ${attempts} tr${attempts === 1 ? "y" : "ies"}: ${why}`);
  }

  private async metadata<T>(endpoint: string, params: Record<string, string>, method?: "GET" | "POST"): Promise<T> {
    // Long symbol lists (OSI symbols by the hundred, a universe of tickers) pass the gateway's URL limit (HTTP 414): POST them.
    const res = await this.call(method ?? ((params.symbols?.length ?? 0) > 1_500 ? "POST" : "GET"), endpoint, params);
    return JSON.parse(await res.text()) as T;
  }

  /** Free: Databento's price estimate in USD for a get_range request (POSTed: a universe of symbols overflows a GET URL). */
  async getCost(req: RangeRequest): Promise<number> {
    const v = await this.metadata<number>("metadata.get_cost", costParams(req), "POST");
    if (typeof v !== "number" || !Number.isFinite(v)) throw new DatabentoError(0, "get_cost: unexpected answer");
    return v;
  }

  /** Free: {start, end, schema: {name: {start, end}}}. */
  getDatasetRange(dataset: string): Promise<{ start: string; end: string; schema: Record<string, { start: string; end: string }> }> {
    return this.metadata("metadata.get_dataset_range", { dataset });
  }

  /**
   * The only way to pull paid data: price it (a dry run stops here), reserve
   * the price, pull, decode.
   *
   * Every try holds its own reservation. A try Databento answered with an
   * error status was not billed, so its reservation is released. A dropped
   * connection or a body that does not decode may have been billed, so its
   * reservation stays and the next try needs room for another one.
   */
  async getRange<T = Record<string, unknown>>(req: RangeRequest, opts: PullOptions = {}): Promise<RangeResult<T>> {
    if (req.symbols.length === 0) throw new Error("getRange: no symbols");
    if (req.symbols.length > 2000) throw new Error("getRange: at most 2000 symbols a request");
    const priced = typeof opts.pricedUsd === "number" && Number.isFinite(opts.pricedUsd) && opts.pricedUsd >= 0 ? opts.pricedUsd : await this.getCost(req);
    if (opts.dryRun) return { records: [], costUsd: 0, pricedUsd: priced, dryRun: true };

    const attempts = Math.max(1, opts.attempts ?? PULL_ATTEMPTS);
    let reserved = 0;
    let last: unknown = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await this.sleep(backoffMs(attempt - 1, last instanceof DatabentoError ? last.retryAfter : null));
      this.guard.reserve(priced, `${req.dataset} ${req.schema}`, opts.maxCallUsd);
      reserved += priced;
      try {
        const res = await this.call("POST", "timeseries.get_range", rangeParams(req, zstdDecompress ? "zstd" : "none"), 1);
        const records = decodeRecords<T>(Buffer.from(await res.arrayBuffer()), !!zstdDecompress);
        const out: RangeResult<T> = { records, costUsd: reserved, pricedUsd: priced, dryRun: false };
        if (res.status === 206) {
          out.partial = true;
          const warning = res.headers.get("x-warning");
          if (warning) out.warning = warning.slice(0, 300);
        }
        return out;
      } catch (err) {
        last = err;
        if (err instanceof DatabentoError && err.status > 0) {
          this.guard.release(priced);
          reserved -= priced;
          if (!retryableStatus(err.status)) break;
        }
      }
    }
    throw last instanceof Error ? last : new DatabentoError(0, String(last));
  }
}

class RetryAfter {
  constructor(
    readonly retryAfter: string | null,
    readonly status: number,
    readonly body: string,
  ) {}
}

/** A client with DATABENTO_API_KEY that can spend at most `maxUsd` dollars; 0 allows only the free price checks. */
export function databentoClient(env: Env, maxUsd: number): DatabentoClient {
  return new DatabentoClient({ apiKey: requireEnv(env, "DATABENTO_API_KEY"), guard: new SpendGuard(maxUsd) });
}

/**
 * Why Databento refused for account reasons (billing, credit, payment,
 * authentication), or null for any other error. Pure.
 */
export function accountProblem(err: unknown): string | null {
  if (!(err instanceof DatabentoError)) return null;
  const msg = err.message;
  const billing = /payment|billing|credit|insufficient|balance|subscription|past due|plan/i.test(msg);
  if (err.status === 401 || err.status === 402 || err.status === 403 || (billing && err.status >= 400)) {
    const what = err.status === 401 ? "the API key was refused" : billing || err.status === 402 ? "billing (free credit used up or no payment method?)" : "access refused";
    return `Databento refused the request: ${what} (HTTP ${err.status})`;
  }
  return null;
}

function costParams(req: RangeRequest): Record<string, string> {
  const p: Record<string, string> = {
    dataset: req.dataset,
    schema: req.schema,
    symbols: req.symbols.join(","),
    start: req.start,
    end: req.end,
    stype_in: req.stype_in ?? "raw_symbol",
  };
  if (req.limit) p.limit = String(req.limit);
  return p;
}

function rangeParams(req: RangeRequest, compression: "zstd" | "none"): Record<string, string> {
  return {
    ...costParams(req),
    stype_out: "instrument_id",
    encoding: "json",
    compression,
    pretty_px: "true",
    pretty_ts: "true",
    map_symbols: "true",
  };
}

/** JSON lines, zstd compressed or plain, to records. */
export function decodeRecords<T>(body: Buffer, zstd: boolean): T[] {
  return parseJsonLines<T>((zstd && body.length ? zstdDecompress!(body) : body).toString("utf8"));
}

/** Pure. */
export function parseJsonLines<T>(text: string): T[] {
  const out: T[] = [];
  for (const line of text.split("\n")) {
    const s = line.trim();
    if (s) out.push(JSON.parse(s) as T);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Typed records (pretty_px / pretty_ts JSON). Parsers are pure and lenient:
// prices may arrive as decimal strings or numbers, times as ISO strings or
// nanosecond integers (strings).

type Raw = Record<string, unknown> & { hd?: Record<string, unknown> };

/** Number from a JSON value (decimal string or number); null for null / empty / NaN (pretty_px sends undefined prices as null). */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Milliseconds since epoch from an ISO string or a nanosecond integer. */
export function tsMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && /^\d{10,}$/.test(v)) {
    if (v === "18446744073709551615") return null; // UNDEF_TIMESTAMP
    return Number(BigInt(v) / 1_000_000n);
  }
  if (typeof v === "number") return v > 1e15 ? Math.floor(v / 1e6) : v;
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? ms : null;
}

function hd(r: Raw): Record<string, unknown> {
  return (r.hd as Record<string, unknown> | undefined) ?? r;
}

export function instrumentIdOf(r: Raw): number {
  return Number(hd(r).instrument_id);
}

export type OptionDefinition = {
  instrumentId: number;
  rawSymbol: string;
  underlying: string;
  right: "C" | "P";
  strike: number;
  /** Expiration instant (ms). */
  expirationMs: number;
  /** Expiration date (UTC calendar date of the instant; OPRA uses the expiry date's close). */
  expiration: string;
  multiplier: number;
};

export type Bar = { instrumentId: number; symbol: string; tsMs: number; open: number; high: number; low: number; close: number; volume: number };

export function parseOhlcv(records: readonly Raw[]): Bar[] {
  const out: Bar[] = [];
  for (const r of records) {
    const o = num(r.open), h = num(r.high), l = num(r.low), c = num(r.close), v = num(r.volume);
    const t = tsMs(hd(r).ts_event);
    if (o === null || h === null || l === null || c === null || v === null || t === null) continue;
    out.push({ instrumentId: instrumentIdOf(r), symbol: String(r.symbol ?? ""), tsMs: t, open: o, high: h, low: l, close: c, volume: v });
  }
  return out;
}

export type Quote = { instrumentId: number; tsMs: number; bid: number | null; ask: number | null; bidSize: number; askSize: number };

/** One quote from a cbbo-1m / bbo-1m / mbp-1 record (`levels[0]`); null if unreadable. */
export function quoteOf(r: Raw): Quote | null {
  const lv = (Array.isArray(r.levels) ? r.levels[0] : r) as Record<string, unknown> | undefined;
  if (!lv) return null;
  const t = tsMs(r.ts_recv) ?? tsMs(hd(r).ts_event);
  if (t === null) return null;
  return {
    instrumentId: instrumentIdOf(r),
    tsMs: t,
    bid: num(lv.bid_px),
    ask: num(lv.ask_px),
    bidSize: num(lv.bid_sz) ?? 0,
    askSize: num(lv.ask_sz) ?? 0,
  };
}

/**
 * The quote in force at `atMs` per instrument: the latest record at or
 * before it; when an instrument has none before, the earliest after it (its
 * `tsMs` shows that; the surface flags quotes away from the snapshot time).
 */
export function quotesAt(records: readonly Raw[], atMs: number): Map<number, Quote> {
  const before = new Map<number, Quote>();
  const after = new Map<number, Quote>();
  for (const r of records) {
    const q = quoteOf(r);
    if (!q) continue;
    if (q.tsMs <= atMs) {
      const p = before.get(q.instrumentId);
      if (!p || q.tsMs >= p.tsMs) before.set(q.instrumentId, q);
    } else {
      const p = after.get(q.instrumentId);
      if (!p || q.tsMs < p.tsMs) after.set(q.instrumentId, q);
    }
  }
  for (const [id, q] of after) if (!before.has(id)) before.set(id, q);
  return before;
}

// ---------------------------------------------------------------------------
// Day-level fetchers (each pull goes through getRange and the run's budget)

function nyIso(date: string, minutes: number): string {
  return new Date(nyInstantMs(date, minutes)).toISOString();
}

/** Consolidated daily bars (EQUS.SUMMARY ohlcv-1d, from 2024-07; XNAS.ITCH before that is Nasdaq-only volume). Keyed by symbol, then date. */
export async function fetchStockDaily(
  client: DatabentoClient,
  args: { symbols: string[]; start: string; end: string; dataset?: string; pull: PullOptions },
): Promise<Map<string, Map<string, Bar>>> {
  const res = await client.getRange<Raw>({ dataset: args.dataset ?? "EQUS.SUMMARY", schema: "ohlcv-1d", symbols: args.symbols, start: args.start, end: args.end }, args.pull);
  const out = new Map<string, Map<string, Bar>>();
  for (const b of parseOhlcv(res.records)) {
    const date = new Date(b.tsMs).toISOString().slice(0, 10);
    if (!out.has(b.symbol)) out.set(b.symbol, new Map());
    out.get(b.symbol)!.set(date, b);
  }
  return out;
}

/** The XNAS.ITCH ohlcv-1m bars of the ten minutes before the snapshot: the request fetchStockSpot pays for. Pure. */
export function stockSpotRequest(args: { symbols: string[]; date: string; snapshotMin?: number }): RangeRequest {
  const snap = args.snapshotMin ?? 15 * 60 + 45;
  return { dataset: "XNAS.ITCH", schema: "ohlcv-1m", symbols: args.symbols, start: nyIso(args.date, snap - 10), end: nyIso(args.date, snap) };
}

/** Last trade price before the snapshot: close of the bar for the minute ending at the snapshot. Keyed by symbol. */
export async function fetchStockSpot(client: DatabentoClient, args: { symbols: string[]; date: string; snapshotMin?: number; pull: PullOptions }): Promise<Map<string, number>> {
  const res = await client.getRange<Raw>(stockSpotRequest(args), args.pull);
  const last = new Map<string, Bar>();
  for (const b of parseOhlcv(res.records)) {
    const p = last.get(b.symbol);
    if (!p || b.tsMs > p.tsMs) last.set(b.symbol, b);
  }
  return new Map([...last].map(([s, b]) => [s, b.close]));
}

/**
 * `lookup` (/lookup): a company name, part of one or a ticker -> its current US
 * listings (ticker, name, exchange, security type, the lists that carry it).
 * It keeps Falcon AI from calling a listed company private or unlisted.
 *
 * Local lists first, each cached in memory per server instance:
 * - SEC company_tickers_exchange.json (every SEC filer with a ticker and its
 *   exchange, OTC included), 24 h. When SEC does not answer, Falcon's own daily
 *   copy in public.filing_sweep_state.ciks (lib/news/filings.ts) stands in.
 * - Nasdaq Trader's symbol directory, nasdaqlisted.txt and otherlisted.txt
 *   (every Nasdaq, NYSE, NYSE American, NYSE Arca, Cboe and IEX listing,
 *   ETFs and new listings included, rebuilt each night), 12 h.
 * - Finnhub's IPO calendar for the last 90 days (lib/desk/ipos.ts), once a day.
 * Finnhub's symbol search runs live only when those find nothing. A source that
 * fails is retried after 5 minutes and the result says it was unavailable.
 *
 * Names are compared after stripping legal suffixes and filler (Inc, Corp,
 * Holdings, Class A, "hisseleri" ...), with a few well-known aliases (Google ->
 * Alphabet); ranking is ticker, exact name, alias, prefix, words, contains,
 * then a close spelling. Server-only apart from the pure parsers and search.
 */

import type { Pool } from "pg";
import { recentIpos, type IpoRow } from "../ipos";
import { SEC_USER_AGENT, secText } from "./sec";
import { ToolError, displayName, nyParts, nyStamp, type DeskToolContext } from "./util";

export const LOOKUP_TOOL_NAME = "lookup";
export const LOOKUP_DEFAULT = 6;
export const LOOKUP_MAX = 15;

const SEC_URL = "https://www.sec.gov/files/company_tickers_exchange.json";
const NASDAQ_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt";
const OTHER_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt";
const FINNHUB = "https://finnhub.io/api/v1";
const HOUR = 3_600_000;
const RETRY_MS = 5 * 60_000;
const LOAD_MS = 8_000;

export const SOURCE = {
  sec: "SEC company_tickers_exchange.json",
  secCopy: "SEC company tickers (Falcon's daily copy)",
  nasdaq: "Nasdaq Trader nasdaqlisted.txt",
  other: "Nasdaq Trader otherlisted.txt",
  ipos: "Finnhub IPO calendar (last 90 days)",
  finnhub: "Finnhub symbol search",
} as const;

/* ------------------------------------------------------------------ listings */

/** One row of one source. */
export type RawListing = { ticker: string; name: string; exchange?: string; type?: string; ipoDate?: string; source: string };

/** One ticker after the sources are merged; `keys` are its normalized names, `listedName` Nasdaq Trader's issuer name when it has one. */
export type Listing = { ticker: string; name: string; exchange: string; type: string; ipoDate?: string; sources: string[]; keys: string[]; listedName?: string };

/** Tickers in the dotted form Nasdaq Trader and Finnhub use ("BRK-B", "brk/b" -> "BRK.B"). */
export const dotTicker = (t: string) => t.trim().toUpperCase().replace(/^\$/, "").replace(/[-/]/g, ".");

const NASDAQ_TIER: Record<string, string> = { Q: "Nasdaq Global Select", G: "Nasdaq Global Market", S: "Nasdaq Capital Market" };
const OTHER_EXCHANGE: Record<string, string> = { N: "NYSE", A: "NYSE American", P: "NYSE Arca", Z: "Cboe BZX", V: "IEX" };

/** Where a security description starts in a Nasdaq Trader name ("Agilent Technologies, Inc. Common Stock"). */
const DESCRIPTOR =
  /\s(?:class [a-z]\b|(?:new )?common (?:stock|shares|units)|ordinary shares?|american deposit[ao]ry|deposit[ao]ry (?:shares|receipts)|sponsored adr|units?\b|warrants?\b|rights?\b|subunits?\b|\d+(?:\.\d+)?%|series [a-z0-9]+\b|preferred|senior notes|notes due|subordinated|shares of beneficial interest|beneficial interest|limited partnership|capital stock)/i;

/** The issuer part of a Nasdaq Trader security name. Pure. */
export function issuerName(security: string, etf: boolean): string {
  const s = security.replace(/\s+/g, " ").trim();
  const dash = s.indexOf(" - ");
  if (dash > 0) return s.slice(0, dash).trim();
  if (etf) return s;
  const m = DESCRIPTOR.exec(s);
  return m && m.index > 2 ? s.slice(0, m.index).replace(/[,\s]+$/, "") : s;
}

/** The kind of security from its Nasdaq Trader description and ETF flag. Pure. */
export function securityType(desc: string, etf: boolean): string {
  const d = desc.toLowerCase();
  if (etf) return /\betns?\b|exchange[- ]traded notes?/.test(d) ? "ETN" : "ETF";
  if (/warrant/.test(d)) return "warrant";
  if (/\brights?\b/.test(d)) return "right";
  if (/\bnotes? due|senior notes|debentures|subordinated notes|\bbonds? due/.test(d)) return "note";
  if (/preferred|\d(?:\.\d+)?%/.test(d)) return "preferred";
  if (/american deposit[ao]ry|\bads\b|\badrs?\b|deposit[ao]ry shares/.test(d)) return "ADR";
  if (/limited partner|common units|units representing/.test(d)) return "LP units";
  if (/\bunits?\b/.test(d)) return "unit";
  // A bare issuer name ("AT&T Inc.") is the main listing: common stock, ordinary shares or the ADR.
  return "common";
}

/** SEC lists every class in one form ("JPM-PC", "XYZ-WT"): the kind its ticker suffix gives, else plain equity. Pure. */
export function secTickerType(ticker: string): string {
  if (/\.P[A-Z]?$/.test(ticker)) return "preferred";
  if (/\.(WS|WT)[A-Z]?$/.test(ticker)) return "warrant";
  if (/\.(U|UN)$/.test(ticker)) return "unit";
  if (/\.(R|RT)$/.test(ticker)) return "right";
  return "equity";
}

/** An otherlisted ACT symbol in the dotted form: "JPM$C" -> "JPM.PC", "XYZ+" -> "XYZ.WS", "XYZ=" -> "XYZ.U", "XYZ^" -> "XYZ.RT". Pure. */
export function actTicker(sym: string): string {
  return dotTicker(sym).replace(/\$/, ".P").replace(/\+/, ".WS").replace(/=/, ".U").replace(/\^/, ".RT").replace(/#/, ".WI");
}

/** company_tickers_exchange.json ({ fields, data }). Pure. */
export function parseSecExchange(raw: unknown): RawListing[] {
  const r = (raw && typeof raw === "object" ? raw : {}) as { fields?: string[]; data?: unknown[][] };
  const f = r.fields ?? ["cik", "name", "ticker", "exchange"];
  const at = (k: string) => f.indexOf(k);
  const out: RawListing[] = [];
  for (const row of Array.isArray(r.data) ? r.data : []) {
    const ticker = dotTicker(String(row[at("ticker")] ?? ""));
    const name = String(row[at("name")] ?? "").trim();
    if (!ticker || !name) continue;
    const ex = String(row[at("exchange")] ?? "").trim();
    out.push({ ticker, name: displayName(name), exchange: /^cboe$/i.test(ex) ? "Cboe" : ex || undefined, type: secTickerType(ticker), source: SOURCE.sec });
  }
  return out;
}

/** Falcon's CIK map (cik -> [name, tickers]) from filing_sweep_state. Pure. */
export function parseCikMap(map: unknown): RawListing[] {
  const out: RawListing[] = [];
  for (const v of Object.values((map && typeof map === "object" ? map : {}) as Record<string, unknown>)) {
    if (!Array.isArray(v) || typeof v[0] !== "string" || !Array.isArray(v[1])) continue;
    for (const t of v[1]) if (typeof t === "string" && t) out.push({ ticker: dotTicker(t), name: displayName(v[0]), type: secTickerType(dotTicker(t)), source: SOURCE.secCopy });
  }
  return out;
}

/** "File Creation Time: 1127202621:33" -> "2026-11-27 21:33". */
function traderStamp(text: string): string | undefined {
  const m = /File Creation Time:\s*(\d{2})(\d{2})(\d{4})(\d{2}):(\d{2})/.exec(text);
  return m ? `${m[3]}-${m[1]}-${m[2]} ${m[4]}:${m[5]}` : undefined;
}

/** nasdaqlisted.txt or otherlisted.txt (pipe-separated, header row, a creation-time footer). Test issues are left out. Pure. */
export function parseTraderFile(text: string, file: "nasdaq" | "other"): { rows: RawListing[]; asOf?: string } {
  const lines = text.split(/\r?\n/);
  const head = (lines[0] ?? "").split("|");
  const col = (k: string) => head.indexOf(k);
  const sym = col(file === "nasdaq" ? "Symbol" : "ACT Symbol");
  const name = col("Security Name");
  const etf = col("ETF");
  const test = col("Test Issue");
  const market = col(file === "nasdaq" ? "Market Category" : "Exchange");
  const rows: RawListing[] = [];
  if (sym < 0 || name < 0) return { rows };
  for (const line of lines.slice(1)) {
    if (!line || line.startsWith("File Creation Time")) continue;
    const c = line.split("|");
    if (test >= 0 && c[test] === "Y") continue;
    const ticker = file === "nasdaq" ? dotTicker(c[sym] ?? "") : actTicker(c[sym] ?? "");
    const security = (c[name] ?? "").trim();
    if (!ticker || !security || !/^[A-Z0-9.]{1,10}$/.test(ticker)) continue;
    const isEtf = c[etf] === "Y";
    const code = (c[market] ?? "").trim();
    rows.push({
      ticker,
      name: issuerName(security, isEtf),
      exchange: file === "nasdaq" ? (NASDAQ_TIER[code] ?? "Nasdaq") : (OTHER_EXCHANGE[code] ?? code) || undefined,
      type: securityType(security, isEtf),
      source: file === "nasdaq" ? SOURCE.nasdaq : SOURCE.other,
    });
  }
  return { rows, asOf: traderStamp(text) };
}

/** Recent IPOs as listings. Pure. */
export function ipoListings(rows: IpoRow[]): RawListing[] {
  return rows.map((r) => ({ ticker: dotTicker(r.symbol), name: r.name, exchange: r.exchange === "US" ? undefined : r.exchange, type: "recent IPO", ipoDate: r.date, source: SOURCE.ipos }));
}

/* ------------------------------------------------------------------ names */

const STOP = new Set(
  "the and of inc incorporated corp corporation co cos company companies holding holdings hldgs group grp ltd limited plc llc lp llp sa nv ag se ab asa oyj spa bv pbc de md common stock stocks share shares ordinary new hisse hisseleri hissesi hisses sirket sirketi as".split(" "),
);

/** A name for matching: lower case ASCII, no punctuation, single letters joined ("J M Smucker" -> "jm smucker"), legal suffixes and filler dropped. Pure. */
export function normalizeName(s: string): string {
  const t = s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/([a-z0-9])&([a-z0-9])/g, "$1$2")
    .replace(/&/g, " ")
    .replace(/['’`]/g, "")
    .replace(/\bclass [a-z]\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const words: string[] = [];
  let lastSingle = false;
  for (const w of t.split(" ").filter(Boolean)) {
    const isSingle = w.length === 1 && /[a-z]/.test(w);
    if (isSingle && lastSingle) words[words.length - 1] += w;
    else words.push(w);
    lastSingle = isSingle;
  }
  const kept = words.filter((w) => !STOP.has(w));
  return (kept.length ? kept : words).join(" ");
}

/** Well-known names that differ from the registrant's (normalized query -> normalized registrant name). */
const ALIASES: Record<string, string> = {
  google: "alphabet",
  youtube: "alphabet",
  facebook: "meta platforms",
  instagram: "meta platforms",
  whatsapp: "meta platforms",
  tsmc: "taiwan semiconductor manufacturing",
  jpmorgan: "jpmorgan chase",
  "jp morgan": "jpmorgan chase",
  pg: "procter gamble",
  jj: "johnson johnson",
  bofa: "bank america",
  coke: "coca cola",
  snapchat: "snap",
  square: "block",
  disney: "walt disney",
  lilly: "eli lilly",
  exxon: "exxon mobil",
  "sp 500": "spdr sp 500 etf trust",
  spacex: "space exploration technologies",
  "space x": "space exploration technologies",
};

/* ------------------------------------------------------------------ index and search */

const SOURCE_ORDER: string[] = [SOURCE.sec, SOURCE.secCopy, SOURCE.nasdaq, SOURCE.other, SOURCE.ipos, SOURCE.finnhub];

/** Merges the sources by ticker: the SEC name, Nasdaq Trader's exchange and type, the IPO date. Pure. */
export function buildIndex(parts: RawListing[][]): Listing[] {
  const rank = (src: string, field: "name" | "exchange" | "type") => {
    const order: Record<typeof field, string[]> = {
      name: [SOURCE.sec, SOURCE.secCopy, SOURCE.nasdaq, SOURCE.other, SOURCE.ipos],
      exchange: [SOURCE.nasdaq, SOURCE.other, SOURCE.sec, SOURCE.secCopy, SOURCE.ipos],
      type: [SOURCE.nasdaq, SOURCE.other, SOURCE.sec, SOURCE.secCopy, SOURCE.ipos],
    };
    const i = order[field].indexOf(src);
    return i < 0 ? 99 : i;
  };
  type Acc = Listing & { from: Record<"name" | "exchange" | "type", number> };
  const by = new Map<string, Acc>();
  for (const rows of parts) {
    for (const r of rows) {
      let l = by.get(r.ticker);
      if (!l) {
        l = { ticker: r.ticker, name: "", exchange: "", type: "", sources: [], keys: [], from: { name: 99, exchange: 99, type: 99 } };
        by.set(r.ticker, l);
      }
      if (!l.sources.includes(r.source)) l.sources.push(r.source);
      const set = (field: "name" | "exchange" | "type", v: string | undefined) => {
        if (v && rank(r.source, field) < l!.from[field]) {
          l![field] = v;
          l!.from[field] = rank(r.source, field);
        }
      };
      set("name", r.name);
      set("exchange", r.exchange);
      set("type", r.type);
      if (r.ipoDate && !l.ipoDate) l.ipoDate = r.ipoDate;
      if (!l.listedName && (r.source === SOURCE.nasdaq || r.source === SOURCE.other) && r.name) l.listedName = r.name;
      const k = normalizeName(r.name);
      if (k && !l.keys.includes(k)) l.keys.push(k);
    }
  }
  return [...by.values()].map(({ from: _from, ...l }) => ({ ...l, type: l.type || "other", sources: l.sources.sort((a, b) => SOURCE_ORDER.indexOf(a) - SOURCE_ORDER.indexOf(b)) }));
}

export type Query = { raw: string; ticker?: string; norm: string; tokens: string[]; alias?: string };

export function prepareQuery(raw: string): Query {
  const q = raw.trim().replace(/\s+/g, " ");
  const tickerish = /^\$?[A-Za-z]{1,5}(?:[.\-/][A-Za-z]{1,2})?$/.test(q);
  const norm = normalizeName(q);
  return { raw: q, ticker: tickerish ? dotTicker(q) : undefined, norm, tokens: norm.split(" ").filter(Boolean), alias: ALIASES[norm] };
}

/** Edit distance, or max + 1 once it is past `max`. */
function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j]! < best) best = cur[j]!;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** How well one normalized name matches the query (0 = no match). */
function scoreKey(k: string, q: Query): { score: number; match: string } {
  const n = q.norm;
  if (!n) return { score: 0, match: "" };
  if (k === n) return { score: 90, match: "exact name" };
  if (q.alias && (k === q.alias || k.startsWith(`${q.alias} `))) return { score: k === q.alias ? 88 : 86, match: "alias" };
  if (n.length >= 4 && k.replace(/ /g, "") === n.replace(/ /g, "")) return { score: 85, match: "exact name" };
  if (k.startsWith(`${n} `)) return { score: 75, match: "name starts with" };
  if (n.length >= 3 && k.startsWith(n)) return { score: 70, match: "name starts with" };
  const words = k.split(" ");
  let wi = 0;
  const inOrder = q.tokens.every((t) => {
    while (wi < words.length && !words[wi]!.startsWith(t)) wi++;
    return wi++ < words.length;
  });
  if (q.tokens.length > 1 && inOrder) return { score: 60, match: "words match" };
  if (` ${k} `.includes(` ${n} `)) return { score: 50, match: "name contains" };
  if (n.length >= 4 && k.includes(n)) return { score: 40, match: "name contains" };
  if (n.length >= 4) {
    const tol = n.length >= 8 ? 2 : 1;
    const head = words.slice(0, Math.max(1, q.tokens.length)).join(" ");
    if (lev(n, head, tol) <= tol || lev(n, k, tol) <= tol) return { score: 25, match: "close spelling" };
  }
  return { score: 0, match: "" };
}

const TYPE_RANK: Record<string, number> = { common: 0, ADR: 0, equity: 1, "LP units": 1, "recent IPO": 1, ETF: 2, ETN: 3, preferred: 4, unit: 5, warrant: 6, right: 6, note: 6, other: 7 };
const typeRank = (t: string) => TYPE_RANK[t] ?? 7;
const exchangeRank = (e: string) => (/^(nasdaq|nyse|cboe|iex)/i.test(e) ? 0 : /otc/i.test(e) ? 2 : e ? 1 : 3);

export type Hit = { listing: Listing; score: number; match: string };

/** The listings matching the query, best first (ticker, exact name, alias, prefix, words, contains, close spelling). Pure. */
export function searchListings(index: Listing[], q: Query): Hit[] {
  const hits: Hit[] = [];
  for (const l of index) {
    let best = q.ticker && l.ticker === q.ticker ? { score: 100, match: "ticker" } : { score: 0, match: "" };
    if (best.score < 100) for (const k of l.keys) {
      const s = scoreKey(k, q);
      if (s.score > best.score) best = s;
    }
    if (best.score > 0) hits.push({ listing: l, ...best });
  }
  return sortHits(hits);
}

/** A match strong enough to name the company: a word-boundary contains or better. */
export const CLEAR_SCORE = 50;
const isClear = (hits: Hit[]) => (hits[0]?.score ?? 0) >= CLEAR_SCORE;

function sortHits(hits: Hit[]): Hit[] {
  return hits.sort(
    (a, b) =>
      b.score - a.score ||
      typeRank(a.listing.type) - typeRank(b.listing.type) ||
      exchangeRank(a.listing.exchange) - exchangeRank(b.listing.exchange) ||
      b.listing.sources.length - a.listing.sources.length ||
      a.listing.name.length - b.listing.name.length ||
      a.listing.ticker.localeCompare(b.listing.ticker),
  );
}

/* ------------------------------------------------------------------ sources */

type Loaded = { rows: RawListing[]; source: string; asOf?: string };
type Status = { source: string; status: "ok" | "unavailable" | "not configured" | "not needed"; asOf?: string; entries?: number };

/** A source loaded at most once per `ttlMs` per instance; a failure is remembered for RETRY_MS. */
function memoSource(ttlMs: number, load: () => Promise<Loaded>) {
  let hit: { at: number; p: Promise<Loaded | null>; failed: boolean } | null = null;
  const get = (now = Date.now()): Promise<Loaded | null> => {
    if (hit && now - hit.at < (hit.failed ? RETRY_MS : ttlMs)) return hit.p;
    const entry = { at: now, failed: false, p: Promise.resolve<Loaded | null>(null) };
    entry.p = load().catch((err: unknown) => {
      entry.failed = true;
      console.warn("[desk/lookup]", JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      return null;
    });
    hit = entry;
    return entry.p;
  };
  return Object.assign(get, { reset: () => (hit = null) });
}

let pool: Pool | null = null;

/** Falcon's daily copy of SEC's tickers (filing_sweep_state.ciks), when SEC itself does not answer. */
async function secCopy(): Promise<Loaded> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("no DATABASE_URL for the SEC copy");
  const store = await import("../../news/store");
  pool ??= store.createNewsPool(url, 1);
  const { rows } = await pool.query<{ ciks: unknown; ciks_at: Date | null }>(`select ciks, ciks_at from public.filing_sweep_state where id = 1`);
  const parsed = parseCikMap(rows[0]?.ciks);
  if (!parsed.length) throw new Error("the SEC copy is empty");
  return { rows: parsed, source: SOURCE.secCopy, asOf: rows[0]?.ciks_at ? nyStamp(rows[0].ciks_at.getTime()) : undefined };
}

const secSource = memoSource(24 * HOUR, async () => {
  try {
    const rows = parseSecExchange(JSON.parse(await secText(SEC_URL, AbortSignal.timeout(LOAD_MS))));
    if (rows.length < 1000) throw new Error(`SEC list too short (${rows.length})`);
    return { rows, source: SOURCE.sec, asOf: nyStamp(Date.now()) };
  } catch (err) {
    console.warn("[desk/lookup]", JSON.stringify({ sec: err instanceof Error ? err.message : String(err), fallback: "filing_sweep_state" }));
    return secCopy();
  }
});

async function traderFile(url: string, file: "nasdaq" | "other"): Promise<Loaded> {
  const res = await fetch(url, { headers: { "User-Agent": SEC_USER_AGENT, Accept: "text/plain" }, signal: AbortSignal.timeout(LOAD_MS) });
  if (!res.ok) throw new Error(`Nasdaq Trader ${file}: HTTP ${res.status}`);
  const { rows, asOf } = parseTraderFile(await res.text(), file);
  if (rows.length < 500) throw new Error(`Nasdaq Trader ${file}: only ${rows.length} rows`);
  return { rows, source: file === "nasdaq" ? SOURCE.nasdaq : SOURCE.other, asOf };
}

const nasdaqSource = memoSource(12 * HOUR, () => traderFile(NASDAQ_URL, "nasdaq"));
const otherSource = memoSource(12 * HOUR, () => traderFile(OTHER_URL, "other"));

async function ipoSource(now: number): Promise<Loaded | null> {
  const rows = await recentIpos(now);
  return rows ? { rows: ipoListings(rows), source: SOURCE.ipos, asOf: nyParts(now).date } : null;
}

/** The last index built, kept while its sources stay the same objects. */
let built: { parts: (Loaded | null)[]; index: Listing[] } | null = null;

function indexOf(parts: (Loaded | null)[]): Listing[] {
  if (built && built.parts.length === parts.length && built.parts.every((p, i) => p === parts[i] || (p?.source === SOURCE.ipos && parts[i]?.source === SOURCE.ipos && p.asOf === parts[i]?.asOf))) return built.index;
  const index = buildIndex(parts.filter((p): p is Loaded => !!p).map((p) => p.rows));
  built = { parts, index };
  return index;
}

const FINNHUB_TYPE: Record<string, string> = { "common stock": "common", adr: "ADR", etp: "ETF", reit: "common", "preferred stock": "preferred", unit: "unit", right: "right", warrant: "warrant" };

/** Finnhub's /search for US symbols, as listings. */
async function finnhubSearch(q: string, key: string, signal: AbortSignal): Promise<Listing[]> {
  const res = await fetch(`${FINNHUB}/search?q=${encodeURIComponent(q)}&exchange=US`, { headers: { "X-Finnhub-Token": key }, signal });
  if (!res.ok) throw new Error(`Finnhub /search: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: { description?: string; displaySymbol?: string; symbol?: string; type?: string }[] };
  const out: Listing[] = [];
  for (const r of Array.isArray(body.result) ? body.result : []) {
    const ticker = dotTicker(r.displaySymbol ?? r.symbol ?? "");
    const name = displayName((r.description ?? "").trim());
    if (!ticker || !name || out.some((o) => o.ticker === ticker)) continue;
    out.push({ ticker, name, exchange: "US (Finnhub)", type: FINNHUB_TYPE[(r.type ?? "").toLowerCase()] ?? (r.type || "other"), sources: [SOURCE.finnhub], keys: [normalizeName(name)] });
  }
  return out;
}

/** Waits for `p` unless the call is cancelled or out of time (then null). */
function within<T>(p: Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const stop = () => resolve(null);
    signal.addEventListener("abort", stop, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", stop);
        resolve(v);
      },
      () => resolve(null),
    );
  });
}

/* ------------------------------------------------------------------ the tool */

export type LookupMatch = { ticker: string; name: string; exchange: string; type: string; ipoDate?: string; sources: string[]; match: string };
export type LookupResult = { query: string; found: boolean; matches: LookupMatch[]; more?: number; checked: Status[]; note: string; source: string };

const asMatch = (h: Hit): LookupMatch => ({
  ticker: h.listing.ticker,
  name: h.listing.name,
  exchange: h.listing.exchange || "not given",
  type: h.listing.type,
  ...(h.listing.ipoDate ? { ipoDate: h.listing.ipoDate } : {}),
  sources: h.listing.sources,
  match: h.match,
});

export async function lookupTool(input: { query?: unknown; limit?: number }, ctx: DeskToolContext, signal: AbortSignal): Promise<LookupResult> {
  const raw = typeof input.query === "string" ? input.query.trim() : "";
  if (!raw) throw new ToolError("query is required: a company name, part of one, or a ticker.");
  if (raw.length > 80) throw new ToolError("query is too long: give the company name only (at most 80 characters).");
  const limit = Math.min(LOOKUP_MAX, Math.max(1, input.limit ?? LOOKUP_DEFAULT));
  const q = prepareQuery(raw);
  const now = ctx.now?.() ?? Date.now();

  const [sec, nasdaq, other, ipos] = await Promise.all([within(secSource(now), signal), within(nasdaqSource(now), signal), within(otherSource(now), signal), within(ipoSource(now), signal)]);
  const status = (l: Loaded | null | undefined, name: string): Status => (l ? { source: l.source, status: "ok", ...(l.asOf ? { asOf: l.asOf } : {}), entries: l.rows.length } : { source: name, status: "unavailable" });
  const checked: Status[] = [status(sec, SOURCE.sec), status(nasdaq, SOURCE.nasdaq), status(other, SOURCE.other), status(ipos, SOURCE.ipos)];
  const local = searchListings(indexOf([sec, nasdaq, other, ipos]), q);
  let hits = local;

  // Finnhub's live search only when the daily lists have no clear match.
  const key = process.env.FINNHUB_API_KEY?.trim();
  if (isClear(local)) checked.push({ source: SOURCE.finnhub, status: "not needed" });
  else if (!key) checked.push({ source: SOURCE.finnhub, status: "not configured" });
  else {
    try {
      const found = await finnhubSearch(q.raw, key, AbortSignal.any([signal, AbortSignal.timeout(5_000)]));
      checked.push({ source: SOURCE.finnhub, status: "ok", entries: found.length });
      const known = new Set(local.map((h) => h.listing.ticker));
      const remote = searchListings(found, q).filter((h) => !known.has(h.listing.ticker));
      hits = sortHits([...local, ...remote]);
      if (!hits.length) hits = found.slice(0, 3).map((listing) => ({ listing, score: 1, match: "loose (Finnhub matched something other than the name)" }));
    } catch (err) {
      console.warn("[desk/lookup]", JSON.stringify({ finnhub: err instanceof Error ? err.message : String(err) }));
      checked.push({ source: SOURCE.finnhub, status: "unavailable" });
    }
  }

  const names = checked.filter((c) => c.status === "ok").map((c) => c.source);
  const down = checked.filter((c) => c.status === "unavailable" || c.status === "not configured").map((c) => c.source);
  const where = `${names.join(", ") || "any source (none answered)"}.${down.length ? ` Not checked (unavailable): ${down.join(", ")}.` : ""}`;
  const unlisted = "It may be private, listed only outside the US, delisted, or listed so recently that these lists do not have it yet.";
  const matches = hits.slice(0, limit).map(asMatch);
  const found = isClear(hits);
  return {
    query: q.raw,
    found,
    matches,
    ...(hits.length > limit ? { more: hits.length - limit } : {}),
    checked,
    note: found
      ? "Current US listings, best match first. Use the ticker with the other tools; a listing here means the security trades in the US."
      : matches.length
        ? `No listing clearly matches "${q.raw}" in ${where} The closest names are below; treat one as the company asked about only if its name clearly is it. ${unlisted}`
        : `No US listing matches "${q.raw}" in ${where} ${unlisted}`,
    source: (found ? [...new Set(matches.flatMap((m) => m.sources))] : names).join(", ") || "none",
  };
}

/* ------------------------------------------------------------------ the search box */

/** A search box row: the ticker and the name to show (Nasdaq Trader's cased issuer name, else SEC's). */
export type SymbolMatch = { ticker: string; name: string; exchange: string; type: string };

/** Classes a stock search leaves out unless the ticker itself is typed. */
const MINOR_TYPES = new Set(["warrant", "right", "unit", "note"]);

const shownName = (l: Listing) => l.listedName || l.name;

/**
 * Search-as-you-type over the index: `searchListings`, plus tickers that start
 * with the query ("ECH" finds ECHO), warrants, rights, units and notes left out
 * unless the exact ticker is typed. Pure.
 */
export function searchSymbolIndex(index: Listing[], raw: string, limit = 8): SymbolMatch[] {
  const q = prepareQuery(raw);
  if (!q.norm && !q.ticker) return [];
  const hits = searchListings(index, q);
  if (q.ticker) {
    const seen = new Set(hits.map((h) => h.listing.ticker));
    for (const l of index) if (!seen.has(l.ticker) && l.ticker.startsWith(q.ticker)) hits.push({ listing: l, score: 65, match: "ticker starts with" });
  }
  return sortHits(hits)
    .filter((h) => h.score === 100 || !MINOR_TYPES.has(h.listing.type))
    .slice(0, limit)
    .map(({ listing: l }) => ({ ticker: l.ticker, name: shownName(l), exchange: l.exchange, type: l.type }));
}

/** The daily lists as one index (no live Finnhub search, so typing costs no API calls); empty when no list answered. */
async function localIndex(signal: AbortSignal): Promise<Listing[]> {
  const now = Date.now();
  return indexOf(await Promise.all([within(secSource(now), signal), within(nasdaqSource(now), signal), within(otherSource(now), signal), within(ipoSource(now), signal)]));
}

/** The workspace search box (GET /api/tickers?q=). Throws when no list could be loaded. */
export async function searchSymbols(query: string, limit = 8, signal: AbortSignal = AbortSignal.timeout(LOAD_MS + 1_000)): Promise<SymbolMatch[]> {
  const index = await localIndex(signal);
  if (!index.length) throw new Error("no symbol list is available");
  return searchSymbolIndex(index, query, limit);
}

const byTicker = new WeakMap<Listing[], Map<string, Listing>>();

/** Names to show for tickers (GET /api/tickers?symbols=); tickers no list carries are left out. Throws when no list could be loaded. */
export async function symbolNames(tickers: readonly string[], signal: AbortSignal = AbortSignal.timeout(LOAD_MS + 1_000)): Promise<Map<string, string>> {
  const index = await localIndex(signal);
  if (!index.length) throw new Error("no symbol list is available");
  let by = byTicker.get(index);
  if (!by) byTicker.set(index, (by = new Map(index.map((l) => [l.ticker, l] as const))));
  const names = new Map<string, string>();
  for (const t of tickers) {
    const l = by.get(dotTicker(t));
    if (l) names.set(t, shownName(l));
  }
  return names;
}

/** For tests. */
export function resetLookup(): void {
  secSource.reset();
  nasdaqSource.reset();
  otherSource.reset();
  built = null;
}

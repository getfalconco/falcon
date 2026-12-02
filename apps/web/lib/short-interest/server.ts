/**
 * GET /api/short-interest: FINRA consolidated short interest for the latest
 * settlement date, ranked by shares short, days to cover, percent of shares
 * outstanding or change against the prior cycle (the maths in
 * packages/engine/src/short-interest/math.ts).
 *
 * Where the rows come from, first that has them:
 *
 *   stored  public.short_interest (GitHub Actions after FINRA's publication
 *           days, packages/engine/src/cli/short-interest-refresh.ts).
 *   cache   packages/engine/.cache/short-interest/latest.json, written by the
 *           same refresh with --json: local development without the table.
 *   live    FINRA's API and SEC's frames read now (about 15 s), kept in
 *           memory for six hours.
 *
 * Prices for the price floor: the latest prices_daily close (listing cutoffs
 * applied), else Nasdaq's screener last sale; kept an hour. A row with no
 * price is left out while the floor is above 0. "all" means stocks: Nasdaq's
 * stock screener or SEC's company list, so ETFs, funds, warrants, rights and
 * units drop out. Server only.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { sp500 } from "../../../../packages/engine/src/calendar/scope.ts";
import { loadReference, settlementRecords } from "../../../../packages/engine/src/short-interest/build.ts";
import { changeVsPrior, listedMarket, parseFinraRow, sharesAgree, type FinraRow, type ShortRecord } from "../../../../packages/engine/src/short-interest/math.ts";
import { DEFAULT_SEC_USER_AGENT, finraSettlementDates, finraSymbolHistory, nasdaqLastSales, secTickers, type NasdaqQuote } from "../../../../packages/engine/src/short-interest/sources.ts";
import { readLastCloses, readSettlement, readTickerHistory } from "../../../../packages/engine/src/short-interest/store.ts";
import type { ShortHistory, ShortHistoryRow, ShortOrder, ShortResponse, ShortRow, ShortSort, ShortUniverse } from "./types";

const STORED_TTL_MS = 10 * 60_000;
const LIVE_TTL_MS = 6 * 3_600_000;
const PRICES_TTL_MS = 3_600_000;
const LOCAL_CACHE = path.resolve(process.cwd(), "..", "..", "packages", "engine", ".cache", "short-interest", "latest.json");
/** Fund, warrant and unit names in FINRA's issue names. */
const NOT_STOCK = /\b(ETF|ETN|Fund|iShares|SPDR|ProShares|Direxion|Warrants?|Rights?|Units?)\b/i;

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160);

type Dataset = { at: number; ttl: number; source: ShortResponse["source"]; date: string; fetchedAt: string; records: ShortRecord[]; notes: string[] };
let dataset: Dataset | null = null;
let datasetLoad: Promise<Dataset> | null = null;

async function fromTable(): Promise<Dataset | null> {
  const p = db();
  if (!p) return null;
  const res = await readSettlement(p, null);
  if (!res) {
    console.info("[short-interest] public.short_interest is missing (migration 20261205 not applied): local cache or live");
    return null;
  }
  if (!res.rows.length) return null;
  return { at: Date.now(), ttl: STORED_TTL_MS, source: "stored", date: res.date, fetchedAt: res.fetchedAt, records: res.rows, notes: [] };
}

function fromLocalCache(): Dataset | null {
  if (process.env.NODE_ENV === "production") return null;
  try {
    const c = JSON.parse(fs.readFileSync(LOCAL_CACHE, "utf8")) as { generatedAt: string; date: string; rows: ShortRecord[] };
    if (!c.rows?.length) return null;
    // A newer settlement than the cache's may be out: the cache is kept only a day.
    if (Date.now() - Date.parse(c.generatedAt) > 24 * 3_600_000) return null;
    return { at: Date.now(), ttl: STORED_TTL_MS, source: "cache", date: c.date, fetchedAt: c.generatedAt, records: c.rows, notes: [`Local cache from ${c.generatedAt.slice(0, 10)} (development)`] };
  } catch {
    return null;
  }
}

async function fromLive(signal: AbortSignal): Promise<Dataset> {
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10);
  const dates = await finraSettlementDates(from, today, signal);
  const date = dates.at(-1);
  if (!date) throw new Error("FINRA listed no settlement date in the last 45 days");
  const ref = await loadReference(today, { months: 15, userAgent: process.env.SEC_EDGAR_USER_AGENT?.trim() || DEFAULT_SEC_USER_AGENT, signal });
  const records = await settlementRecords(date, ref, db(), signal);
  const notes = ["Read live from FINRA (the stored table is not available)"];
  if (ref.problems.length) notes.push(`SEC share counts partly missing: ${ref.problems.slice(0, 2).join("; ")}`);
  return { at: Date.now(), ttl: LIVE_TTL_MS, source: "live", date, fetchedAt: new Date().toISOString(), records, notes };
}

async function loadDataset(signal: AbortSignal): Promise<Dataset> {
  if (dataset && Date.now() - dataset.at < dataset.ttl) return dataset;
  datasetLoad ??= (async () => {
    const notes: string[] = [];
    try {
      const t = await fromTable();
      if (t) return t;
    } catch (err) {
      notes.push(`Stored rows not read (${msg(err)})`);
    }
    const c = fromLocalCache();
    if (c) return { ...c, notes: [...notes, ...c.notes] };
    const l = await fromLive(signal);
    return { ...l, notes: [...notes, ...l.notes] };
  })()
    .then((d) => (dataset = d))
    .finally(() => {
      datasetLoad = null;
    });
  return datasetLoad;
}

type Prices = { at: number; closes: Map<string, number>; nasdaq: Map<string, NasdaqQuote>; notes: string[] };
let prices: Prices | null = null;
let pricesLoad: Promise<Prices> | null = null;

async function loadPrices(signal: AbortSignal): Promise<Prices> {
  if (prices && Date.now() - prices.at < PRICES_TTL_MS) return prices;
  pricesLoad ??= (async () => {
    const notes: string[] = [];
    const closes = new Map<string, number>();
    let nasdaq = new Map<string, NasdaqQuote>();
    const p = db();
    await Promise.all([
      p
        ? readLastCloses(p, 10)
            .then((m) => m.forEach((v, k) => closes.set(k, v.close)))
            .catch((err) => notes.push(`prices_daily not read (${msg(err)})`))
        : Promise.resolve(),
      nasdaqLastSales(signal)
        .then((m) => (nasdaq = m))
        .catch((err) => notes.push(`Nasdaq prices not read (${msg(err)}): rows without a prices_daily close are left out`)),
    ]);
    return { at: Date.now(), closes, nasdaq, notes };
  })()
    .then((x) => (prices = x))
    .finally(() => {
      pricesLoad = null;
    });
  return pricesLoad;
}

/* ------------------------------------------------------------------ select */

export type ShortQuery = {
  sort: ShortSort;
  order: ShortOrder;
  universe: ShortUniverse;
  minPrice: number;
  minVolume: number;
  limit: number;
  offset: number;
  /** Ticker prefix or company name words. */
  q: string;
};

export type SelectInputs = {
  records: readonly ShortRecord[];
  closes: ReadonlyMap<string, number>;
  nasdaq: ReadonlyMap<string, NasdaqQuote>;
  sp500: ReadonlySet<string>;
  /** Tickers SEC lists (operating companies; few funds). */
  secTickers?: ReadonlySet<string>;
};

const SORT_KEY: Record<ShortSort, (r: ShortRow) => number | null> = {
  si: (r) => r.sharesShort,
  dtc: (r) => r.dtc,
  pct: (r) => r.pct,
  change: (r) => r.changePct,
};

/** One record as a table row with its price; pct dropped when SEC's count disagrees with Nasdaq's market cap. Pure. */
export function toRow(r: ShortRecord, closes: ReadonlyMap<string, number>, nasdaq: ReadonlyMap<string, NasdaqQuote>): ShortRow {
  const n = nasdaq.get(r.ticker);
  const price = closes.get(r.ticker) ?? n?.price ?? null;
  const implied = n?.marketCap && n.price ? n.marketCap / n.price : null;
  const agree = sharesAgree(r.sharesOutstanding, implied);
  const { change, changePct } = changeVsPrior(r.sharesShort, r.prev);
  return {
    ticker: r.ticker,
    // FINRA cuts issue names at 30 characters; Nasdaq's are whole.
    name: n?.name ?? r.name,
    sharesShort: r.sharesShort,
    prev: r.prev,
    change,
    changePct,
    pct: agree ? r.pct : null,
    sharesOutstanding: agree ? r.sharesOutstanding : null,
    sharesAsOf: agree ? r.sharesAsOf : null,
    dtc: r.dtc,
    adv: r.adv,
    advSource: r.advSource,
    price,
    split: r.split,
    revised: r.revised,
  };
}

/** Filter, sort (rows without the sort value last) and page. Pure. */
export function selectRows(inp: SelectInputs, q: ShortQuery): { total: number; rows: ShortRow[] } {
  const words = q.q.trim().toLowerCase();
  const upper = words.toUpperCase();
  const rows: ShortRow[] = [];
  for (const r of inp.records) {
    if (q.universe === "sp500") {
      if (!inp.sp500.has(r.ticker)) continue;
    } else {
      const stock = inp.nasdaq.has(r.ticker) || inp.sp500.has(r.ticker) || (inp.secTickers?.has(r.ticker) ?? false);
      if (!stock || NOT_STOCK.test(r.name)) continue;
    }
    if (words && !r.ticker.startsWith(upper.replace(/\./g, "-")) && !r.name.toLowerCase().includes(words)) continue;
    const row = toRow(r, inp.closes, inp.nasdaq);
    if (q.minPrice > 0 && (row.price === null || row.price < q.minPrice)) continue;
    if (q.minVolume > 0 && (row.adv === null || row.adv < q.minVolume)) continue;
    rows.push(row);
  }
  const key = SORT_KEY[q.sort];
  const dir = q.order === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === null || y === null) return x === null && y === null ? a.ticker.localeCompare(b.ticker) : x === null ? 1 : -1;
    return x === y ? b.sharesShort - a.sharesShort : (x - y) * dir;
  });
  return { total: rows.length, rows: rows.slice(q.offset, q.offset + q.limit) };
}

let secSet: { at: number; set: Set<string> } | null = null;

export async function loadShortInterest(q: ShortQuery & { signal?: AbortSignal }): Promise<ShortResponse> {
  const signal = AbortSignal.any([...(q.signal ? [q.signal] : []), AbortSignal.timeout(45_000)]);
  const [d, p] = await Promise.all([loadDataset(signal), loadPrices(signal)]);
  // SEC's ticker list marks stocks when Nasdaq's screener is out; the records only carry it implicitly.
  if (!p.nasdaq.size && (!secSet || Date.now() - secSet.at > 24 * 3_600_000)) {
    try {
      const t = await secTickers(process.env.SEC_EDGAR_USER_AGENT?.trim() || DEFAULT_SEC_USER_AGENT, signal);
      secSet = { at: Date.now(), set: new Set(t.cikOf.keys()) };
    } catch {
      // Without both lists, "all" keeps only S&P 500 names.
    }
  }
  const { total, rows } = selectRows({ records: d.records, closes: p.closes, nasdaq: p.nasdaq, sp500: sp500(), secTickers: secSet?.set }, q);
  return {
    settlementDate: d.date,
    source: d.source,
    fetchedAt: d.fetchedAt,
    sort: q.sort,
    order: q.order,
    universe: q.universe,
    minPrice: q.minPrice,
    minVolume: q.minVolume,
    total,
    offset: q.offset,
    limit: q.limit,
    rows,
    notes: [...d.notes, ...p.notes],
  };
}

/* ------------------------------------------------------------------ one ticker */

/**
 * One ticker's row of the latest settlement (Falcon AI's short_interest),
 * from the same dataset and prices as loadShortInterest but with no universe,
 * price or volume filter; row null when the settlement has no such ticker.
 */
export async function loadShortTicker(ticker: string, signal?: AbortSignal): Promise<Pick<ShortResponse, "settlementDate" | "source" | "fetchedAt" | "notes"> & { row: ShortRow | null }> {
  const sig = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(45_000)]);
  const t = ticker.toUpperCase().replace(/[./]/g, "-");
  const [d, p] = await Promise.all([loadDataset(sig), loadPrices(sig)]);
  const rec = d.records.find((r) => r.ticker === t);
  return { settlementDate: d.date, source: d.source, fetchedAt: d.fetchedAt, notes: [...d.notes, ...p.notes], row: rec ? toRow(rec, p.closes, p.nasdaq) : null };
}

/* ------------------------------------------------------------------ one ticker's history */

const HISTORY_TTL_MS = 6 * 3_600_000;
const histories = new Map<string, { at: number; value: ShortHistory }>();

/** FINRA's symbol for a ticker: no class separator (BRK-B -> BRKB). Pure. */
export const finraSymbol = (ticker: string) => ticker.toUpperCase().replace(/[-./]/g, "");

/** FINRA rows of one symbol as history rows, one per settlement date (an exchange row first), newest first, at most `limit`. Pure. */
export function historyFromFinra(rows: readonly FinraRow[], limit: number): { name: string; market: string; rows: ShortHistoryRow[] } {
  const byDate = new Map<string, NonNullable<ReturnType<typeof parseFinraRow>>>();
  for (const r of rows) {
    const p = parseFinraRow(r);
    if (!p) continue;
    const had = byDate.get(p.settlementDate);
    if (!had || (!listedMarket(had.market) && listedMarket(p.market))) byDate.set(p.settlementDate, p);
  }
  const list = [...byDate.values()].sort((a, b) => (a.settlementDate < b.settlementDate ? 1 : -1)).slice(0, limit);
  return {
    name: list[0]?.name ?? "",
    market: list[0]?.market ?? "",
    rows: list.map((p) => ({ settlementDate: p.settlementDate, sharesShort: p.sharesShort, prev: p.prev, ...changeVsPrior(p.sharesShort, p.prev), dtc: p.dtc, adv: p.adv > 0 ? p.adv : null, split: p.split, revised: p.revised })),
  };
}

/**
 * One ticker's last `limit` settlement dates (Falcon AI's short_interest):
 * the stored table, else FINRA's API for that symbol (one request, kept six
 * hours). Rows newest first; none when FINRA has no such symbol.
 */
export async function loadShortHistory(ticker: string, limit = 12, signal?: AbortSignal): Promise<ShortHistory> {
  const t = ticker.toUpperCase().replace(/[./]/g, "-");
  const key = `${t}:${limit}`;
  const hit = histories.get(key);
  if (hit && Date.now() - hit.at < HISTORY_TTL_MS) return hit.value;
  const p = db();
  if (p) {
    try {
      const stored = await readTickerHistory(p, t, limit);
      if (stored?.length) {
        const value: ShortHistory = {
          ticker: t,
          source: "stored",
          name: stored[0]!.name,
          market: stored[0]!.market,
          rows: stored.map((r) => ({ settlementDate: r.settlementDate, sharesShort: r.sharesShort, prev: r.prev, ...changeVsPrior(r.sharesShort, r.prev), dtc: r.dtc, adv: r.adv, split: r.split, revised: r.revised })),
        };
        histories.set(key, { at: Date.now(), value });
        return value;
      }
    } catch (err) {
      console.info(`[short-interest] stored history not read (${msg(err)}): FINRA live`);
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  // Settlement dates fall twice a month: limit dates span about limit / 2 months, plus a margin.
  const from = new Date(Date.now() - (Math.ceil(limit / 2) + 1) * 31 * 86_400_000).toISOString().slice(0, 10);
  const got = historyFromFinra(await finraSymbolHistory(finraSymbol(t), from, today, signal), limit);
  const value: ShortHistory = { ticker: t, source: "live", ...got };
  histories.set(key, { at: Date.now(), value });
  return value;
}

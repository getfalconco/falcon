/**
 * Live market reads for the fund, kept small on purpose:
 *
 *   quotes  Yahoo Finance v7 quote, one batched request per call for the
 *           tickers held or traded plus SPY and a few macro symbols (the
 *           same source the website's portfolio and Desk use; no Finnhub,
 *           whose 60 calls a minute the news sweep shares). Each quote keeps
 *           its own timestamp. Cached 30 s in memory.
 *   fred    FRED's public CSV (no key) for rates, inflation and jobs, cached
 *           on disk for 6 hours per series.
 *
 * Yahoo's terms forbid automated commercial use; like the rest of Falcon's
 * Yahoo reads this is a stand-in until a licensed feed replaces it behind
 * these functions.
 *
 * TODO(before public launch): the live quotes come from Yahoo's unofficial v7
 * endpoint, which is fine for private testing only. getfalcon.co/hedgefund
 * must not go public on it: replace yahooQuotes with a licensed real-time
 * feed first (see research/falcon-fund/README.md).
 */

import fs from "node:fs";
import path from "node:path";
import { BROWSER_USER_AGENT, ENGINE_ROOT, fetchResponse } from "../http.ts";
import type { Quote } from "./paper.ts";

const HOUR_MS = 3_600_000;
let session: { cookie: string; crumb: string; at: number } | null = null;

async function yahooSession(): Promise<{ cookie: string; crumb: string }> {
  if (session && Date.now() - session.at < HOUR_MS) return session;
  const first = await fetchResponse("https://fc.yahoo.com", { headers: { "User-Agent": BROWSER_USER_AGENT }, redirect: "manual" }, false);
  const cookie = (first.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const res = await fetchResponse("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": BROWSER_USER_AGENT, Cookie: cookie } });
  const crumb = (await res.text()).trim();
  if (!res.ok || !crumb || crumb.includes("<") || crumb.length > 64) throw new Error(`Yahoo crumb unavailable (HTTP ${res.status})`);
  session = { cookie, crumb, at: Date.now() };
  return session;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A Yahoo v7 row as a quote (null without a usable price). Pure. */
export function quoteOfYahooRow(row: Record<string, unknown>): Quote | null {
  const price = num(row.regularMarketPrice);
  const t = num(row.regularMarketTime);
  if (price === null || price <= 0 || t === null) return null;
  const bid = num(row.bid);
  const ask = num(row.ask);
  return {
    symbol: String(row.symbol ?? "").toUpperCase(),
    price,
    bid: bid !== null && bid > 0 ? bid : null,
    ask: ask !== null && ask > 0 ? ask : null,
    at: new Date(t * 1000).toISOString(),
    source: "Yahoo Finance quote",
    previousClose: num(row.regularMarketPreviousClose),
    currency: typeof row.currency === "string" ? row.currency : null,
  };
}

/** Yahoo's spelling of a symbol: share classes take a dash (BRK.B is BRK-B); indexes, futures and FX keep theirs. Pure. */
export function yahooSymbol(s: string): string {
  return /^[A-Z]{1,5}\.[A-Z]{1,2}$/.test(s) ? s.replace(".", "-") : s;
}

const cache = new Map<string, { at: number; q: Quote | null }>();
export let quoteRequests = 0;

/** Quotes for up to 50 symbols per request; symbols Yahoo does not answer are absent. */
export async function yahooQuotes(symbols: readonly string[], opts: { fresh?: boolean } = {}): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  const want = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const todo: string[] = [];
  for (const s of want) {
    const c = cache.get(s);
    if (c && !opts.fresh && Date.now() - c.at < 30_000) {
      if (c.q) out.set(s, c.q);
    } else todo.push(s);
  }
  for (let i = 0; i < todo.length; i += 50) {
    const chunk = todo.slice(i, i + 50);
    const { cookie, crumb } = await yahooSession();
    const asked = new Map(chunk.map((s) => [yahooSymbol(s), s]));
    const url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${[...asked.keys()].map(encodeURIComponent).join(",")}&crumb=${encodeURIComponent(crumb)}`;
    quoteRequests++;
    const res = await fetchResponse(url, { headers: { "User-Agent": BROWSER_USER_AGENT, Cookie: cookie } });
    if (!res.ok) throw new Error(`Yahoo quote HTTP ${res.status}`);
    const json = (await res.json()) as { quoteResponse?: { result?: Record<string, unknown>[] } };
    const got = new Map<string, Quote>();
    for (const row of json.quoteResponse?.result ?? []) {
      const q = quoteOfYahooRow(row);
      const orig = q && asked.get(q.symbol);
      if (q && orig) got.set(orig, { ...q, symbol: orig });
    }
    for (const s of chunk) {
      const q = got.get(s) ?? null;
      cache.set(s, { at: Date.now(), q });
      if (q) out.set(s, q);
    }
  }
  return out;
}

export type FredPoint = { date: string; value: number };

/** The FRED series the Macro desk reads. */
export const FRED_SERIES: Record<string, string> = {
  DGS10: "10-year Treasury yield",
  DGS2: "2-year Treasury yield",
  DFF: "Effective federal funds rate",
  CPIAUCSL: "Consumer price index (all urban, seasonally adjusted)",
  CPILFESL: "Core consumer price index (less food and energy)",
  UNRATE: "Unemployment rate",
  PAYEMS: "Nonfarm payrolls (thousands)",
};

const FRED_DIR = path.join(ENGINE_ROOT, ".cache", "fred");

/** FRED's CSV as points (missing values dropped). Pure. */
export function parseFredCsv(csv: string): FredPoint[] {
  const out: FredPoint[] = [];
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const [date, v] = line.split(",");
    const value = Number(v);
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && v !== "." && v !== "" && Number.isFinite(value)) out.push({ date, value });
  }
  return out;
}

/** One series from `from` on, from the disk cache when it is under 6 hours old. Null when FRED cannot be reached and nothing is cached. */
export async function fredSeries(id: string, from: string): Promise<{ points: FredPoint[]; fetchedAt: string } | null> {
  fs.mkdirSync(FRED_DIR, { recursive: true });
  const file = path.join(FRED_DIR, `${id}-${from}.json`);
  let cached: { points: FredPoint[]; fetchedAt: string } | null = null;
  try {
    cached = JSON.parse(fs.readFileSync(file, "utf8")) as { points: FredPoint[]; fetchedAt: string };
    if (Date.now() - Date.parse(cached.fetchedAt) < 6 * HOUR_MS) return cached;
  } catch {
    cached = null;
  }
  try {
    const res = await fetchResponse(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}&cosd=${from}`, { headers: { "User-Agent": BROWSER_USER_AGENT } });
    if (!res.ok) throw new Error(`FRED ${id} HTTP ${res.status}`);
    const fresh = { points: parseFredCsv(await res.text()), fetchedAt: new Date().toISOString() };
    if (fresh.points.length) fs.writeFileSync(file, JSON.stringify(fresh));
    return fresh;
  } catch {
    return cached;
  }
}

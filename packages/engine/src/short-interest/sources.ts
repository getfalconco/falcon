/**
 * The free sources of the Short Interest page. Plain fetch with a few
 * retries and no disk cache, so the website (GET /api/short-interest, live
 * mode) and the refresh CLI share it.
 *
 *   FINRA   api.finra.org Query API, dataset otcMarket/consolidatedShortInterest:
 *           short positions per security, exchange-listed and OTC, twice a
 *           month (settlement mid-month and month end, published about seven
 *           business days later), one rolling year online. Answers without
 *           credentials today; FINRA's terms ask for a free "Public" API
 *           credential, used when FINRA_API_CLIENT_ID and
 *           FINRA_API_CLIENT_SECRET are set. Redistribution: non-commercial
 *           end use, no charge for the data, FINRA named as owner and source.
 *   SEC     company_tickers.json (ticker to CIK) and the XBRL frames API for
 *           dei:EntityCommonStockSharesOutstanding (one request per quarter
 *           for every filer). Public domain; 10 requests a second at most
 *           with a descriptive User-Agent.
 *   Nasdaq  the stock screener's last sale for every listed stock, used only
 *           for the price floor where prices_daily has no bar.
 */

import type { FinraRow, SharesFact } from "./math.ts";

export const FINRA_DATA_URL = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest";
const FINRA_TOKEN_URL = "https://ews.fip.finra.org/fip/rest/ews/oauth2/access_token?grant_type=client_credentials";
const FINRA_PAGE = 5000;
const FINRA_FIELDS = [
  "symbolCode",
  "issueName",
  "marketClassCode",
  "settlementDate",
  "currentShortPositionQuantity",
  "previousShortPositionQuantity",
  "averageDailyVolumeQuantity",
  "daysToCoverQuantity",
  "stockSplitFlag",
  "revisionFlag",
];
/** Large names always in the dataset: their rows list the settlement dates. */
const ANCHORS = ["AAPL", "MSFT"];

export const DEFAULT_SEC_USER_AGENT = "Falcon research@getfalcon.co";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchRetry(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal, tries = 3): Promise<Response> {
  let last: unknown = null;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await sleep(800 * 2 ** (i - 1));
    try {
      const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
      const res = await fetch(url, { ...init, signal: sig });
      if (res.status === 429 || res.status >= 500) {
        last = new Error(`HTTP ${res.status} from ${new URL(url).host}`);
        continue;
      }
      return res;
    } catch (err) {
      if (signal?.aborted) throw err;
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/* -------------------------------------------------------------------- FINRA */

let token: { value: string; until: number } | null = null;

async function finraAuth(signal?: AbortSignal): Promise<Record<string, string>> {
  const id = process.env.FINRA_API_CLIENT_ID?.trim();
  const secret = process.env.FINRA_API_CLIENT_SECRET?.trim();
  if (!id || !secret) return {};
  if (!token || token.until < Date.now() + 60_000) {
    const res = await fetchRetry(FINRA_TOKEN_URL, { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` } }, 20_000, signal);
    if (!res.ok) throw new Error(`FINRA token HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number | string };
    if (!body.access_token) throw new Error("FINRA token answer has no access_token");
    token = { value: body.access_token, until: Date.now() + Number(body.expires_in ?? 1800) * 1000 };
  }
  return { Authorization: `Bearer ${token.value}` };
}

/** One POST to the dataset: its rows and FINRA's record-total. */
export async function finraQuery(body: Record<string, unknown>, signal?: AbortSignal): Promise<{ rows: FinraRow[]; total: number | null }> {
  const res = await fetchRetry(
    FINRA_DATA_URL,
    { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", ...(await finraAuth(signal)) }, body: JSON.stringify(body) },
    60_000,
    signal,
  );
  const text = await res.text();
  if (!res.ok) throw new Error(`FINRA HTTP ${res.status}: ${text.slice(0, 160)}`);
  const rows = text.trim() ? (JSON.parse(text) as FinraRow[]) : [];
  const total = Number(res.headers.get("record-total"));
  return { rows: Array.isArray(rows) ? rows : [], total: Number.isFinite(total) && res.headers.get("record-total") !== "" ? total : null };
}

/** Settlement dates FINRA has between two dates (YYYY-MM-DD), oldest first. */
export async function finraSettlementDates(from: string, to: string, signal?: AbortSignal): Promise<string[]> {
  const dates = new Set<string>();
  for (const symbol of ANCHORS) {
    const { rows } = await finraQuery(
      {
        limit: 500,
        fields: ["settlementDate"],
        compareFilters: [{ compareType: "EQUAL", fieldName: "symbolCode", fieldValue: symbol }],
        dateRangeFilters: [{ fieldName: "settlementDate", startDate: from, endDate: to }],
      },
      signal,
    );
    for (const r of rows) if (typeof r.settlementDate === "string") dates.add(r.settlementDate.slice(0, 10));
  }
  return [...dates].sort();
}

/** Every exchange-listed row of one settlement date (OTC left out at FINRA), 5000 a request. */
export async function finraSettlement(date: string, signal?: AbortSignal): Promise<FinraRow[]> {
  const out: FinraRow[] = [];
  for (let offset = 0; offset < 100_000; offset += FINRA_PAGE) {
    const { rows, total } = await finraQuery(
      {
        limit: FINRA_PAGE,
        offset,
        fields: FINRA_FIELDS,
        compareFilters: [
          { compareType: "EQUAL", fieldName: "settlementDate", fieldValue: date },
          { compareType: "NOT_EQUAL", fieldName: "marketClassCode", fieldValue: "OTC" },
        ],
      },
      signal,
    );
    out.push(...rows);
    if (rows.length < FINRA_PAGE || (total !== null && out.length >= total)) break;
  }
  return out;
}

/**
 * One symbol's rows between two dates (FINRA's spelling: BRKB, not BRK-B),
 * every market class; one request (a year is 24 rows). Falcon AI's
 * short_interest history when the stored table is missing.
 */
export async function finraSymbolHistory(symbol: string, from: string, to: string, signal?: AbortSignal): Promise<FinraRow[]> {
  const { rows } = await finraQuery(
    {
      limit: 100,
      fields: FINRA_FIELDS,
      compareFilters: [{ compareType: "EQUAL", fieldName: "symbolCode", fieldValue: symbol }],
      dateRangeFilters: [{ fieldName: "settlementDate", startDate: from, endDate: to }],
    },
    signal,
  );
  return rows;
}

/* ---------------------------------------------------------------------- SEC */

export type SecTickers = {
  /** Ticker (BRK-B spelling) to CIK (no leading zeros). */
  cikOf: Map<string, string>;
  tickersOfCik: Map<string, string[]>;
};

async function secJson<T>(url: string, userAgent: string, signal?: AbortSignal): Promise<T> {
  const res = await fetchRetry(url, { headers: { "User-Agent": userAgent, Accept: "application/json", "Accept-Encoding": "gzip, deflate" } }, 30_000, signal);
  if (!res.ok) throw new Error(`SEC HTTP ${res.status} for ${new URL(url).pathname}`);
  return (await res.json()) as T;
}

/** SEC's company_tickers.json both ways. */
export async function secTickers(userAgent = DEFAULT_SEC_USER_AGENT, signal?: AbortSignal): Promise<SecTickers> {
  const raw = await secJson<Record<string, { cik_str: number; ticker: string }>>("https://www.sec.gov/files/company_tickers.json", userAgent, signal);
  const cikOf = new Map<string, string>();
  const tickersOfCik = new Map<string, string[]>();
  for (const row of Object.values(raw)) {
    const ticker = String(row.ticker).toUpperCase().replace(/[./]/g, "-");
    const cik = String(row.cik_str);
    if (cikOf.has(ticker)) continue;
    cikOf.set(ticker, cik);
    tickersOfCik.set(cik, [...(tickersOfCik.get(cik) ?? []), ticker]);
  }
  return { cikOf, tickersOfCik };
}

/**
 * dei:EntityCommonStockSharesOutstanding per CIK from SEC's frames API, one
 * request per period (framePeriods in math.ts). Only filers with a single
 * class report it without a class dimension, so multi-class issuers are
 * absent. Periods that fail are skipped (listed in `problems`).
 */
export async function secShares(periods: readonly string[], userAgent = DEFAULT_SEC_USER_AGENT, signal?: AbortSignal): Promise<{ shares: Map<string, SharesFact[]>; problems: string[] }> {
  const shares = new Map<string, SharesFact[]>();
  const problems: string[] = [];
  for (const period of periods) {
    try {
      const body = await secJson<{ data?: { cik: number; end: string; val: number; loc?: string }[] }>(
        `https://data.sec.gov/api/xbrl/frames/dei/EntityCommonStockSharesOutstanding/shares/${period}.json`,
        userAgent,
        signal,
      );
      for (const d of body.data ?? []) {
        if (!Number.isFinite(d.val) || d.val <= 0 || typeof d.end !== "string") continue;
        const cik = String(d.cik);
        const list = shares.get(cik) ?? [];
        if (!list.some((f) => f.end === d.end)) list.push({ end: d.end, val: d.val, loc: d.loc ?? "" });
        shares.set(cik, list);
      }
    } catch (err) {
      // A period not yet published answers 404.
      problems.push(`${period}: ${err instanceof Error ? err.message : String(err)}`);
    }
    await sleep(150);
  }
  return { shares, problems };
}

/* ------------------------------------------------------------------- Nasdaq */

export type NasdaqQuote = { price: number; marketCap: number | null; name?: string };

/** Last sale and market cap per listed stock (BRK-B spelling) from Nasdaq's stock screener (stocks only, no ETFs). */
export async function nasdaqLastSales(signal?: AbortSignal): Promise<Map<string, NasdaqQuote>> {
  const res = await fetchRetry(
    "https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&download=true",
    { headers: { "User-Agent": BROWSER_UA, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" } },
    30_000,
    signal,
    2,
  );
  if (!res.ok) throw new Error(`Nasdaq screener HTTP ${res.status}`);
  const body = (await res.json()) as { data?: { rows?: { symbol?: string; name?: string; lastsale?: string; marketCap?: string }[] } };
  const out = new Map<string, NasdaqQuote>();
  for (const r of body.data?.rows ?? []) {
    const price = Number(String(r.lastsale ?? "").replace(/[$,]/g, ""));
    const cap = Number(String(r.marketCap ?? "").replace(/[$,]/g, ""));
    if (r.symbol && Number.isFinite(price) && price > 0) out.set(r.symbol.trim().toUpperCase().replace(/[./]/g, "-"), { price, marketCap: Number.isFinite(cap) && cap > 0 ? cap : null, name: r.name?.trim() || undefined });
  }
  return out;
}

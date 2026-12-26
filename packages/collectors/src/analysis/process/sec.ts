/**
 * SEC EDGAR reads for news processing: a company's filing index
 * (submissions), through one polite queue.
 *
 * SEC asks automated clients for a descriptive User-Agent and at most 10
 * requests a second. Every request here carries Falcon's generic app address
 * and goes through one polite queue: 6 at a time, starts at least 110 ms
 * apart (about 9 a second at most), 6 s per request, one retry on 429/5xx.
 * Answers are cached in memory. shared/sec.ts is the slower queue the
 * collectors use, with longer retries.
 */

import { PoliteFetcher } from "../../shared/polite-fetch.ts";
import { secUserAgent } from "../../shared/http.ts";
import { TtlCache, cached } from "../../shared/util.ts";

export const secFetcher = new PoliteFetcher({ concurrency: 6, minGapMs: 110, timeoutMs: 6_000, retries: 1 });

export class SecError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function secText(url: string, signal?: AbortSignal, accept = "application/json"): Promise<string> {
  const res = await secFetcher.fetch(url, { headers: { "User-Agent": secUserAgent(), Accept: accept, "Accept-Encoding": "gzip, deflate" } }, signal);
  if (!res.ok) throw new SecError(res.status, `SEC HTTP ${res.status}`);
  return res.text();
}

async function secJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return JSON.parse(await secText(url, signal)) as T;
}

/* ------------------------------------------------------------------ submissions */

export type Recent = {
  accessionNumber: string[];
  filingDate: string[];
  reportDate?: string[];
  acceptanceDateTime?: string[];
  form: string[];
  items?: string[];
  primaryDocument?: string[];
  primaryDocDescription?: string[];
};

export type Submissions = {
  cik: string;
  name: string;
  tickers?: string[];
  fiscalYearEnd?: string;
  filings: { recent: Recent };
};

const subsCache = new TtlCache<Promise<Submissions>>(10 * 60_000, 300);

/** A filer's submissions index (the last 1,000 filings, newest first). Cached 10 min. */
export function submissions(cik: string, signal?: AbortSignal): Promise<Submissions> {
  const padded = cik.padStart(10, "0");
  return cached(subsCache, padded, () => secJson<Submissions>(`https://data.sec.gov/submissions/CIK${padded}.json`, signal));
}

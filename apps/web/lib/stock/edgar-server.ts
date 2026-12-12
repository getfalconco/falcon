import { EdgarClient } from "@/lib/news/filings";
import { cikForTicker } from "@/lib/sec";

/**
 * EDGAR reads for the stock page (Info facts and the 10-K description):
 * one client per server instance with requests started at least 350 ms
 * apart (under 3 a second, beside the filings poller's 7 in its own
 * function), with the poller's User-Agent (lib/news/filings.ts
 * SEC_USER_AGENT, Falcon's generic address). Submissions records are held in
 * memory for 6 hours and shared by both reads.
 */

export const stockEdgar = new EdgarClient(350);

const SUBMISSIONS_TTL_MS = 6 * 3_600_000;
const cache = new Map<string, { at: number; value: Promise<Submissions | null> }>();

export type Submissions = { cik: string; data: Record<string, unknown> };

/** The ticker's data.sec.gov submissions record; null when SEC doesn't list the ticker. Throws when EDGAR can't be read. */
export function submissions(ticker: string): Promise<Submissions | null> {
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < SUBMISSIONS_TTL_MS) return hit.value;
  const value = (async () => {
    const cik = await cikForTicker(ticker);
    if (!cik) return null;
    const res = await stockEdgar.get(`https://data.sec.gov/submissions/CIK${cik}.json`, 8_000_000, 10_000);
    if (res.status !== 200) throw new Error(`EDGAR ${res.status} for ${ticker} submissions`);
    return { cik, data: JSON.parse(res.text) as Record<string, unknown> };
  })();
  cache.set(ticker, { at: Date.now(), value });
  value.catch(() => cache.delete(ticker));
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return value;
}

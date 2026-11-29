/**
 * Nasdaq's free earnings calendar (the data behind nasdaq.com/market-activity/earnings),
 * the second source of options/earnings-calendar.ts:
 *
 *   by date      api.nasdaq.com/api/calendar/earnings?date=YYYY-MM-DD
 *                every company Nasdaq lists that day, with the time of day
 *                (pre-market / after-hours / not supplied); no status.
 *   per company  api.nasdaq.com/api/analyst/{SYM}/earnings-date
 *                Zacks' text: "expected*" (the company confirmed the date) or
 *                "estimated" (Zacks' algorithm).
 *
 * The API wants a browser-like User-Agent and nasdaq.com as Origin. Requests
 * are spaced NASDAQ_SPACING_MS apart, a few in flight; any failure only
 * leaves that date or company out (`problems`). Never throws.
 */

import { BROWSER_USER_AGENT, fetchResponse } from "./http.ts";
import { nasdaqCalendarReads, nasdaqCompanyRead, type SourceRead } from "./options/earnings-calendar.ts";

const HEADERS = { "User-Agent": BROWSER_USER_AGENT, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" };
export const NASDAQ_SPACING_MS = 150;
const TIMEOUT_MS = 12_000;

let last = 0;
let chain: Promise<unknown> = Promise.resolve();

/** One spaced GET of Nasdaq JSON (the calendar refresh reads the dividend calendar through it too); an error instead of throwing. */
export async function nasdaqGetJson(url: string): Promise<{ json: unknown } | { error: string }> {
  const turn = chain.then(async () => {
    const wait = last + NASDAQ_SPACING_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
  });
  chain = turn.catch(() => undefined);
  await turn;
  try {
    const res = await fetchResponse(url, { headers: HEADERS, timeoutMs: TIMEOUT_MS });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return { json: await res.json() };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** The calendar of each date (every calendar day; weekends answer empty). */
export async function nasdaqCalendar(dates: readonly string[]): Promise<{ reads: Array<SourceRead & { ticker: string }>; problems: string[] }> {
  const reads: Array<SourceRead & { ticker: string }> = [];
  const problems: string[] = [];
  for (const d of dates) {
    const got = await nasdaqGetJson(`https://api.nasdaq.com/api/calendar/earnings?date=${d}`);
    if ("error" in got) problems.push(`nasdaq calendar ${d}: ${got.error}`);
    else reads.push(...nasdaqCalendarReads(d, got.json));
  }
  return { reads, problems };
}

/** Nasdaq's per-company date and status for each ticker (absent when it names none or fails). */
export async function nasdaqCompanies(tickers: readonly string[], concurrency = 3): Promise<{ reads: Map<string, SourceRead>; problems: string[] }> {
  const reads = new Map<string, SourceRead>();
  const problems: string[] = [];
  let failed = 0;
  let i = 0;
  const work = async () => {
    while (i < tickers.length) {
      const t = tickers[i++]!;
      // Many failures in a row: Nasdaq is refusing this client; stop asking.
      if (failed >= 8 && reads.size === 0) return;
      const got = await nasdaqGetJson(`https://api.nasdaq.com/api/analyst/${encodeURIComponent(t.replace(/-/g, "."))}/earnings-date`);
      if ("error" in got) {
        failed++;
        if (problems.length < 5) problems.push(`nasdaq ${t}: ${got.error}`);
        continue;
      }
      const r = nasdaqCompanyRead(got.json);
      if (r) reads.set(t, r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, work));
  if (failed > 5) problems.push(`nasdaq per-company: ${failed} of ${tickers.length} failed`);
  return { reads, problems };
}

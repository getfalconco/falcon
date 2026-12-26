/** Yahoo's upcoming earnings dates, one of the two sources of earnings-calendar.ts. */

import { canonTicker, yahooCalendarReads, yahooQuoteReads, type SourceRead } from "./earnings-calendar.ts";
import { BROWSER_USER_AGENT, fetchResponse } from "./http.ts";
import { yahooSession } from "./yahoo.ts";

/** Symbols per v7 quote request. */
const QUOTE_BATCH = 150;

/**
 * Yahoo's reads of earnings releases per ticker (earnings-calendar.ts
 * yahooQuoteReads: the latest and the next release, the next one with
 * isEarningsDateEstimate), 150 symbols a v7 quote request, plus any US ticker
 * Yahoo's earnings calendar by date (`visualization`) lists between `from` and
 * `to` (New York dates; no estimate flag), so names outside `tickers` that
 * report are found too. Tickers in the repo's spelling (BF-B). Never throws: a
 * failed request leaves its names out (`problems`).
 */
export async function yahooEarningsReads(
  tickers: readonly string[],
  from: string,
  to: string,
): Promise<{ reads: Map<string, SourceRead[]>; problems: string[] }> {
  const reads = new Map<string, SourceRead[]>();
  const add = (t: string, r: SourceRead) => reads.set(t, [...(reads.get(t) ?? []), r]);
  const problems: string[] = [];
  let s: { cookie: string; crumb: string };
  try {
    s = await yahooSession();
  } catch (err) {
    return { reads, problems: [`Yahoo session: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const headers = { "User-Agent": BROWSER_USER_AGENT, Cookie: s.cookie };
  const yahooSym = (t: string) => t.replace(/\./g, "-");
  for (let i = 0; i < tickers.length; i += QUOTE_BATCH) {
    const batch = tickers.slice(i, i + QUOTE_BATCH);
    const back = new Map(batch.map((t) => [yahooSym(t).toUpperCase(), t]));
    try {
      const url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${batch.map((t) => encodeURIComponent(yahooSym(t))).join(",")}&fields=earningsTimestamp,earningsTimestampStart,earningsTimestampEnd,isEarningsDateEstimate&crumb=${encodeURIComponent(s.crumb)}`;
      const res = await fetchResponse(url, { headers });
      if (!res.ok) {
        problems.push(`quote batch ${i / QUOTE_BATCH + 1}: HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as { quoteResponse?: { result?: Array<Record<string, unknown>> } };
      for (const row of json.quoteResponse?.result ?? []) {
        const t = back.get(String(row.symbol ?? "").toUpperCase());
        if (t) for (const r of yahooQuoteReads(row)) add(t, r);
      }
    } catch (err) {
      problems.push(`quote batch ${i / QUOTE_BATCH + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // The calendar by date (names outside the universe), a page of 250 at a time.
  try {
    for (let offset = 0; offset < 2000; offset += 250) {
      const body = {
        sortType: "ASC",
        entityIdType: "earnings",
        sortField: "startdatetime",
        includeFields: ["ticker", "eventname", "startdatetime", "startdatetimetype", "gmtOffsetMilliSeconds"],
        query: { operator: "and", operands: [{ operator: "gte", operands: ["startdatetime", from] }, { operator: "lte", operands: ["startdatetime", to] }] },
        offset,
        size: 250,
      };
      const res = await fetchResponse(`https://query1.finance.yahoo.com/v1/finance/visualization?crumb=${encodeURIComponent(s.crumb)}&lang=en-US&region=US`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        problems.push(`earnings calendar: HTTP ${res.status}`);
        break;
      }
      const doc = ((await res.json()) as { finance?: { result?: Array<{ documents?: Array<{ columns?: { id: string }[]; rows?: unknown[][] }> }> } })?.finance?.result?.[0]?.documents?.[0];
      const rows = doc?.rows ?? [];
      for (const r of yahooCalendarReads(doc?.columns ?? [], rows)) {
        const { ticker, ...read } = r;
        const t = canonTicker(ticker);
        if (!(reads.get(t) ?? []).some((x) => x.date === read.date)) add(t, read);
      }
      if (rows.length < 250) break;
    }
  } catch (err) {
    problems.push(`earnings calendar: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { reads, problems };
}

/**
 * "News found": Finnhub's company news from the event date to the check.
 *
 * An article counts when it is mainly about the company (the package's own
 * relevance rule: the headline or the summary's first sentence names it) and
 * is not a list or clickbait headline. The company's own press release on a
 * news wire counts too: once it is on the wire, the event is public news.
 * Whether the article is about this very event is not checked, so "found" is
 * the cautious answer. Finnhub covers small companies thinly, so the other
 * answer only says that the sources scanned had nothing.
 */

import { dayStartMs } from "./text.ts";
import { nyToday } from "../../shared/edgar.ts";
import { isClickbait, relevantSymbols } from "../../shared/relevance.ts";

export type NewsStatus = "found" | "not found in scanned sources" | "not checked";

export type NewsCheck = {
  status: NewsStatus;
  sources: string;
  /** The window searched. */
  from: string | null;
  to: string | null;
  /** When Finnhub was asked. */
  checkedAt: string | null;
  /** Articles about the company in the window, and the earliest of them. */
  articles: number;
  first: { headline: string; source: string; url: string; publishedAt: string } | null;
  /** Why it was not checked. */
  note?: string;
};

export type RawArticle = { id?: number; datetime?: number; headline?: string; summary?: string; source?: string; url?: string };

export const NEWS_SOURCES = "Finnhub company news";
/** Finnhub gives Benzinga articles a time 4 hours early (sources/news/collect.ts BENZINGA_DATETIME_LAG_S; a test holds the two equal). */
export const BENZINGA_LAG_S = 4 * 3600;

export const notChecked = (note: string): NewsCheck => ({ status: "not checked", sources: NEWS_SOURCES, from: null, to: null, checkedAt: null, articles: 0, first: null, note });

/** The check of one event from Finnhub's answer for its ticker. Pure. */
export function checkNews(articles: readonly RawArticle[], q: { ticker: string; company: string; fromDate: string; toMs: number; checkedAtMs: number }): NewsCheck {
  const names = new Map([[q.ticker, q.company]]);
  const fromMs = dayStartMs(q.fromDate);
  const hits = articles
    .flatMap((a) => {
      if (!a.headline || typeof a.datetime !== "number") return [];
      const at = (a.datetime + (a.source === "Benzinga" ? BENZINGA_LAG_S : 0)) * 1000;
      if (at < fromMs || at > q.toMs || isClickbait(a.headline) || !relevantSymbols([q.ticker], a.headline, a.summary ?? "", names).length) return [];
      return [{ headline: a.headline, source: a.source ?? "", url: a.url ?? "", publishedAt: new Date(at).toISOString() }];
    })
    .sort((x, y) => (x.publishedAt < y.publishedAt ? -1 : 1));
  return {
    status: hits.length ? "found" : "not found in scanned sources",
    sources: NEWS_SOURCES,
    from: new Date(fromMs).toISOString(),
    to: new Date(q.toMs).toISOString(),
    checkedAt: new Date(q.checkedAtMs).toISOString(),
    articles: hits.length,
    first: hits[0] ?? null,
  };
}

/** Least time between two calls: 50 a minute, under Finnhub's 60. */
const GAP_MS = 1_200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One company's news between two New York days, spaced GAP_MS apart. Waits out a 429 once; throws on other errors. */
export function finnhubNews(key: string): (ticker: string, fromDate: string, toMs: number) => Promise<RawArticle[]> {
  let next = 0;
  return async (ticker, fromDate, toMs) => {
    for (let attempt = 0; ; attempt++) {
      const at = Math.max(Date.now(), next);
      next = at + GAP_MS;
      await sleep(Math.max(0, at - Date.now()));
      const res = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(ticker)}&from=${fromDate}&to=${nyToday(toMs + 86_400_000)}`, { headers: { "X-Finnhub-Token": key }, signal: AbortSignal.timeout(15_000) });
      if (res.status === 429 && attempt === 0) {
        const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
        next = Math.min(Date.now() + 61_000, Math.max(Date.now() + 5_000, reset || 0) + 1_000);
        continue;
      }
      if (!res.ok) throw new Error(`Finnhub company-news: HTTP ${res.status}`);
      const body = (await res.json()) as unknown;
      return Array.isArray(body) ? (body as RawArticle[]) : [];
    }
  };
}

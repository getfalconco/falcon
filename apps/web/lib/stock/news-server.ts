import { shortForm } from "@/lib/news/filings";
import { db, readTickerNews, toChartNews } from "./chart-server";
import type { ChartNews } from "./chart";

/**
 * The stock page Overview's News list (GET /api/stock/[symbol]/news): the
 * same stories as the chart's News column (lib/stock/chart-server.ts
 * readTickerNews: corrected story times, no clickbait or repeats), up to
 * NEWS_LIST_MAX, filtered:
 *
 *   all       every recent story (30 days; news_items keeps 14)
 *   high      stories whose newest classification is high impact
 *   filings   the company's SEC filings in public.news_filings (90 days kept)
 */

export const NEWS_FILTERS = ["all", "high", "filings"] as const;
export type NewsFilter = (typeof NEWS_FILTERS)[number];
export const NEWS_LIST_MAX = 40;

export function isNewsFilter(v: string | null): v is NewsFilter {
  return (NEWS_FILTERS as readonly string[]).includes(v ?? "");
}

export async function getTickerNewsList(ticker: string, filter: NewsFilter): Promise<ChartNews[]> {
  const p = db();
  if (!p) return [];
  if (filter === "filings") {
    const { rows } = await p.query<{ id: string; form: string; headline: string; url: string; published_at: Date }>(
      `select id::text, form, headline, url, published_at from public.news_filings
        where symbols @> array[$1]::text[] order by published_at desc limit ${NEWS_LIST_MAX}`,
      [ticker],
    );
    return rows.map((r) => ({
      ...toChartNews({ id: `filing:${r.id}`, headline: r.headline || `${shortForm(r.form)} filing`, source: "SEC", url: r.url, at: r.published_at }),
      source: `SEC ${shortForm(r.form)}`,
    }));
  }
  const { rows } = await readTickerNews(p, ticker, { highImpact: filter === "high" });
  return rows.slice(0, NEWS_LIST_MAX).map(toChartNews);
}

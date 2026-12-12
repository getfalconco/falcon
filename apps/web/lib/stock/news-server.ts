import { shortForm } from "@/lib/news/filings";
import type pg from "pg";
import { headlineKey, isClickbait } from "@/lib/news/relevance";
import { db, readTickerNews, storyTimes, toChartNews } from "./chart-server";
import type { ChartNews } from "./chart";
import { sortNewsList, storyLabels, type NewsListItem } from "./news";

/**
 * The stock page Overview's News list (GET /api/stock/[symbol]/news): the
 * recent stories of lib/stock/chart-server.ts readTickerNews (corrected
 * story times, no clickbait or repeats), plus stories about another company
 * whose newest classification names this ticker as a competitor, supplier,
 * customer or the primary; each with its labels (lib/stock/news.ts: impact,
 * relation, direction, processed), high then mid impact first, newest first
 * within each, up to NEWS_LIST_MAX. Filtered:
 *
 *   all       every recent story (30 days; news_items keeps 14)
 *   high      stories whose newest classification is high impact
 *   filings   the company's SEC filings in public.news_filings (90 days kept)
 *
 * Read only; no model calls.
 */

export const NEWS_FILTERS = ["all", "high", "filings"] as const;
export type NewsFilter = (typeof NEWS_FILTERS)[number];
export const NEWS_LIST_MAX = 150;

export function isNewsFilter(v: string | null): v is NewsFilter {
  return (NEWS_FILTERS as readonly string[]).includes(v ?? "");
}

type Row = { id: string; headline: string; source: string; url: string; at: Date | string };

/**
 * Classified stories of the last 30 days the plain read can miss: this
 * ticker's own high and mid stories (readTickerNews keeps the newest 200),
 * and stories about another company whose newest classification names this
 * ticker as primary, competitor, supplier or customer.
 */
async function classifiedStories(p: pg.Pool, ticker: string, highOnly: boolean): Promise<Row[]> {
  const times = await storyTimes(p);
  const { rows } = await p.query<Row>(
    `with ids as (
       select s.id from public.news_stories s
        where s.kind = 'news' and s.primary_ticker = $1 and s.published_at > now() - interval '30 days'
       union
       select c.story_id from public.news_classifications c
        where c.created_at > now() - interval '31 days' and c.affected @> jsonb_build_array(jsonb_build_object('ticker', $1::text))
     ), c as (
       select distinct on (c.story_id) c.story_id, c.impact, c.affected from public.news_classifications c
        where c.story_id in (select id from ids) and c.status in ('ok', 'prefiltered') and c.impact is not null
        order by c.story_id, c.created_at desc, c.id desc
     )
     select s.id, s.headline, s.source, s.url, t.published_at as at
       from c join public.news_stories s on s.id = c.story_id join ${times} t on t.story_id = s.id
      where s.kind = 'news' and s.published_at > now() - interval '30 days'
        and c.impact in (${highOnly ? "'high'" : "'high', 'mid', 'low', 'none'"})
        and ((s.primary_ticker = $1 and c.impact in ('high', 'mid'))
          or (coalesce(s.primary_ticker, '') <> $1
              and exists (select 1 from jsonb_array_elements(c.affected) a where a->>'ticker' = $1 and a->>'role' in ('primary', 'competitor', 'supplier', 'customer'))))
      order by t.published_at desc limit 100`,
    [ticker],
  );
  return rows;
}

/** Labels for the given story ids: the newest classification and the newest finished processing of each. */
async function labelRows(p: pg.Pool, ids: string[]) {
  if (!ids.length) return { cls: new Map<string, { impact: unknown; affected: unknown }>(), proc: new Map<string, { affected: unknown }>() };
  const [c, r] = await Promise.all([
    p.query<{ story_id: string; impact: string; affected: unknown }>(
      `select distinct on (story_id) story_id, impact, affected from public.news_classifications
        where story_id = any($1::text[]) and status in ('ok', 'prefiltered') and impact is not null
        order by story_id, created_at desc, id desc`,
      [ids],
    ),
    p.query<{ story_id: string; affected: unknown }>(
      `select distinct on (story_id) story_id, result->'affected' as affected from public.news_processing
        where story_id = any($1::text[]) and status = 'done'
        order by story_id, finished_at desc nulls last, id desc`,
      [ids],
    ),
  ]);
  return { cls: new Map(c.rows.map((x) => [x.story_id, x])), proc: new Map(r.rows.map((x) => [x.story_id, x])) };
}

async function withLabels(p: pg.Pool, ticker: string, items: ChartNews[]): Promise<NewsListItem[]> {
  const { cls, proc } = await labelRows(p, items.map((n) => n.id));
  return items.map((n) => ({ ...n, ...storyLabels(ticker, cls.get(n.id) ?? null, proc.get(n.id) ?? null) }));
}

export async function getTickerNewsList(ticker: string, filter: NewsFilter): Promise<NewsListItem[]> {
  const p = db();
  if (!p) return [];
  if (filter === "filings") {
    const { rows } = await p.query<{ id: string; form: string; headline: string; url: string; published_at: Date }>(
      `select id::text, form, headline, url, published_at from public.news_filings
        where symbols @> array[$1]::text[] order by published_at desc limit ${NEWS_LIST_MAX}`,
      [ticker],
    );
    const items = rows.map((r) => ({
      ...toChartNews({ id: `filing:${r.id}`, headline: r.headline || `${shortForm(r.form)} filing`, source: "SEC", url: r.url, at: r.published_at }),
      source: `SEC ${shortForm(r.form)}`,
    }));
    // Filings keep their date order; labels only where a filing was classified.
    return withLabels(p, ticker, items);
  }
  const [own, related] = await Promise.all([readTickerNews(p, ticker, { highImpact: filter === "high" }), classifiedStories(p, ticker, filter === "high")]);
  const seen = new Set(own.rows.flatMap((r) => [r.id, headlineKey(r.headline)]));
  const extra = related.filter((r) => {
    if (isClickbait(r.headline) || seen.has(r.id) || seen.has(headlineKey(r.headline))) return false;
    seen.add(r.id);
    seen.add(headlineKey(r.headline));
    return true;
  });
  const items = await withLabels(p, ticker, [...own.rows, ...extra].map(toChartNews));
  return sortNewsList(items).slice(0, NEWS_LIST_MAX);
}

import type pg from "pg";
import { getHistory } from "@/lib/prices-api";
import { createNewsPool } from "@/lib/news/store";
import { publisherDomain } from "@/lib/news/publishers";
import { headlineKey, isClickbait } from "@/lib/news/relevance";
import {
  NEWS_EVENT_LABELS,
  calendarReactDay,
  earningsEvents,
  emptyChartData,
  filingLabel,
  isEarningsFiling,
  mergeActivity,
  nyDayHour,
  otherEvents,
  pickNews,
  reactionDay,
  sharesToday,
  sourceInitials,
  type ChartNews,
  type ChartPoint,
  type EarningsSighting,
  type RawEvent,
  type StockChartData,
} from "./chart";

/**
 * Reads for the stock page chart (GET /api/stock/[symbol]/chart). Read only;
 * nothing here calls a paid API or a model.
 *
 *   prices     lib/prices-api.ts getHistory(ticker, "max"): public.prices_daily,
 *              split-adjusted with public.prices_splits, cut at a reused
 *              symbol's listing (service role).
 *   shares     public.short_interest.shares_outstanding (SEC XBRL cover page),
 *              newest row with pct_float set (single-class US filers only).
 *   earnings   public.historical_events (8-K item 2.02 since 2016, link-graph
 *              companies), public.news_filings 8-Ks with item 2.02 (last 90
 *              days, every filer), public.earnings_calendar dates already past,
 *              and high impact earnings_result stories.
 *   filings    public.news_filings: notable forms and 8-K items (lib/stock/chart.ts filingLabel).
 *   news       public.news_stories (built from news_items) with the newest
 *              classification in public.news_classifications, at the corrected
 *              times of public.news_story_times; recent articles not linked to
 *              a story yet come straight from public.news_items.
 *
 * Every read but the prices is optional: a missing table or a failed query
 * leaves its part empty and the chart still draws.
 */

let pool: pg.Pool | null = null;
export function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  pool ??= createNewsPool(url, 3);
  return pool;
}

/** The view with corrected story times, or the stored times while it is missing (packages/engine/src/news/store.ts storyTimesSource). */
let timesSource: string | null = null;
async function storyTimes(p: pg.Pool): Promise<string> {
  if (timesSource) return timesSource;
  const { rows } = await p.query<{ ok: boolean }>(`select to_regclass('public.news_story_times') is not null as ok`);
  timesSource = rows[0]?.ok ? "public.news_story_times" : "(select id as story_id, event_at, published_at, measure_at, false as corrected from public.news_stories)";
  return timesSource;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const day = (v: Date | string) => (typeof v === "string" ? v.slice(0, 10) : nyDayHour(v.toISOString())?.day ?? v.toISOString().slice(0, 10));

async function settle<T>(p: Promise<T>, fallback: T, what: string): Promise<T> {
  try {
    return await p;
  } catch (e) {
    console.warn(`[stock chart] ${what} read failed:`, (e as Error).message);
    return fallback;
  }
}

async function readShares(p: pg.Pool, ticker: string): Promise<{ count: number; asOf: string } | null> {
  const { rows } = await p.query<{ shares_outstanding: string; shares_as_of: string | null; settlement_date: string }>(
    `select shares_outstanding::text, shares_as_of::text, settlement_date::text from public.short_interest
      where ticker = $1 and shares_outstanding is not null and pct_float is not null
      order by settlement_date desc limit 1`,
    [ticker],
  );
  const r = rows[0];
  const count = Number(r?.shares_outstanding);
  if (!r || !Number.isFinite(count) || count <= 0) return null;
  return { count, asOf: r.shares_as_of ?? r.settlement_date };
}

async function readHistoricalEarnings(p: pg.Pool, ticker: string, from: string): Promise<EarningsSighting[]> {
  const { rows } = await p.query<{ event_date: string; filed_at: Date }>(
    `select event_date::text, filed_at from public.historical_events
      where ticker = $1 and event_date >= $2 and form = '8-K' order by event_date`,
    [ticker, from],
  );
  return rows.map((r) => ({ reactDay: r.event_date, reportDay: day(r.filed_at), title: "Earnings report (8-K, results of operations)" }));
}

async function readCalendarEarnings(p: pg.Pool, ticker: string, asOf: string): Promise<EarningsSighting[]> {
  const { rows } = await p.query<{ report_date: string; report_time: string }>(
    `select report_date::text, report_time from public.earnings_calendar where ticker = $1 and report_date <= $2`,
    [ticker, asOf],
  );
  return rows.map((r) => ({ reactDay: calendarReactDay(r.report_date, r.report_time), reportDay: r.report_date, title: "Earnings report" }));
}

type FilingRow = { form: string; items: string[]; headline: string; published_at: Date };

async function readFilings(p: pg.Pool, ticker: string, from: string): Promise<FilingRow[]> {
  const { rows } = await p.query<FilingRow>(
    `select form, items, headline, published_at from public.news_filings
      where symbols @> array[$1]::text[] and published_at >= $2::date order by published_at`,
    [ticker, from],
  );
  return rows;
}

type StoryEventRow = { headline: string; event_type: string; at: Date };

/** High impact stories mainly about the ticker, at their corrected times, with the newest usable label (lib/news/labels.ts LABELS_SQL order). */
async function readHighImpact(p: pg.Pool, ticker: string, from: string): Promise<StoryEventRow[]> {
  const times = await storyTimes(p);
  const { rows } = await p.query<StoryEventRow>(
    `select x.headline, x.event_type, x.at from (
       select distinct on (s.id) s.headline, c.impact, c.event_type, t.published_at as at
         from public.news_stories s
         join ${times} t on t.story_id = s.id
         join public.news_classifications c on c.story_id = s.id
        where s.symbols @> array[$1]::text[] and s.primary_ticker = $1 and s.published_at >= $2::date
          and c.status in ('ok', 'prefiltered') and c.impact is not null
        order by s.id, c.created_at desc, c.id desc
     ) x where x.impact = 'high' order by x.at`,
    [ticker, from],
  );
  return rows;
}

type NewsRow = { id: string; headline: string; source: string; url: string; at: Date | string };

/** A story row as the stock page draws it: badge letters, publisher domain for the icon, ISO time. */
export function toChartNews(r: NewsRow): ChartNews {
  return { id: r.id, headline: r.headline, source: r.source, initials: sourceInitials(r.source || "?"), domain: publisherDomain(r.source), url: r.url, at: iso(r.at) };
}

/**
 * Recent stories mainly about the ticker (primary_ticker), newest first at
 * corrected times (news_story_times), plus articles of the last day not
 * linked to a story yet (the classify job runs behind the sweep) when they
 * name at most two tickers; clickbait and repeat headlines hidden, as
 * readers do (lib/news/store.ts cleanNewsRows). `highImpact` keeps only
 * stories whose newest classification is high impact (unlinked articles
 * have none, so they drop out). And the count of the last 7 days.
 */
export async function readTickerNews(p: pg.Pool, ticker: string, opts: { highImpact?: boolean; days?: number } = {}): Promise<{ rows: NewsRow[]; week: number }> {
  const times = await storyTimes(p);
  const days = Math.max(1, Math.min(30, opts.days ?? 30));
  const impact = opts.highImpact
    ? `and (select c.impact from public.news_classifications c where c.story_id = s.id and c.status in ('ok', 'prefiltered') and c.impact is not null
             order by c.created_at desc, c.id desc limit 1) = 'high'`
    : "";
  const [stories, loose] = await Promise.all([
    p.query<NewsRow & { week: string }>(
      `select s.id, s.headline, s.source, s.url, t.published_at as at,
              count(*) filter (where t.published_at > now() - interval '7 days') over () as week
         from public.news_stories s join ${times} t on t.story_id = s.id
        where s.kind = 'news' and s.symbols @> array[$1]::text[] and s.primary_ticker = $1
          and s.published_at > now() - make_interval(days => $2) ${impact}
        order by t.published_at desc limit 200`,
      [ticker, days],
    ),
    opts.highImpact
      ? Promise.resolve({ rows: [] as NewsRow[] })
      : p.query<NewsRow>(
          `select 'news:' || i.id as id, i.headline, i.source, i.url, i.published_at as at from public.news_items i
            where i.symbols @> array[$1]::text[] and cardinality(i.symbols) <= 2 and i.published_at > now() - interval '1 day'
              and not exists (select 1 from public.news_story_sources l where l.source_table = 'news_items' and l.source_id = i.id)
            order by i.published_at desc limit 20`,
          [ticker],
        ),
  ]);
  const seen = new Set<string>();
  const rows = [...loose.rows, ...stories.rows]
    .filter((r) => !isClickbait(r.headline))
    .filter((r) => {
      const key = headlineKey(r.headline);
      if (seen.has(r.id) || seen.has(key)) return false;
      seen.add(r.id);
      seen.add(key);
      return true;
    })
    .sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const weekAgo = Date.now() - 7 * 86_400_000;
  const week = Number((stories.rows[0] as { week?: string } | undefined)?.week ?? 0) + loose.rows.filter((r) => +new Date(r.at) > weekAgo).length;
  return { rows, week };
}

/** The chart's News column: four recent stories, one per publisher of the last week first (pickNews), and the week's count. */
async function readNews(p: pg.Pool, ticker: string): Promise<{ news: ChartNews[]; week: number }> {
  const { rows, week } = await readTickerNews(p, ticker);
  const weekAgo = Date.now() - 7 * 86_400_000;
  const recent = rows.filter((r) => +new Date(r.at) > weekAgo);
  const candidates = recent.length >= 4 ? recent : rows;
  return { news: pickNews(candidates.map((r) => ({ ...r, at: iso(r.at) })), 4).map(toChartNews), week };
}

/** Everything the chart draws for one ticker; the empty shape when it has no prices. Throws only when the price read fails. */
export async function getStockChart(ticker: string): Promise<StockChartData> {
  const history = await getHistory(ticker, "max");
  if (!history.count || !history.asOf || !history.from) return emptyChartData(ticker);
  const points: ChartPoint[] = history.bars.map((b) => [b[0], b[4]]);
  const dates = points.map((pt) => pt[0]);
  const base: StockChartData = {
    ...emptyChartData(history.ticker),
    asOf: history.asOf,
    splits: history.splits,
    source: history.source,
    points,
  };
  const p = db();
  if (!p) return base;

  const t = history.ticker;
  const from = history.from;
  const [shares, historical, calendar, filings, stories, news] = await Promise.all([
    settle(readShares(p, t), null, "shares"),
    settle(readHistoricalEarnings(p, t, from), [], "historical earnings"),
    settle(readCalendarEarnings(p, t, history.asOf), [], "earnings calendar"),
    settle(readFilings(p, t, from), [], "filings"),
    settle(readHighImpact(p, t, from), [], "high impact news"),
    settle(readNews(p, t), { news: [], week: 0 }, "news"),
  ]);

  const sightings: EarningsSighting[] = [...historical, ...calendar];
  const raw: RawEvent[] = [];
  for (const f of filings) {
    const react = reactionDay(iso(f.published_at));
    if (!react) continue;
    if (isEarningsFiling(f.form, f.items)) {
      sightings.push({ reactDay: react, reportDay: day(f.published_at), title: f.headline || "Earnings report (8-K)" });
      continue;
    }
    const label = filingLabel(f.form, f.items);
    if (label) raw.push({ reactDay: react, kind: "filing", label, title: f.headline || `${f.form} filing` });
  }
  for (const s of stories) {
    const react = reactionDay(iso(s.at));
    if (!react) continue;
    if (s.event_type === "earnings_result") {
      sightings.push({ reactDay: react, reportDay: day(s.at), title: s.headline });
      continue;
    }
    const label = NEWS_EVENT_LABELS[s.event_type];
    if (label) raw.push({ reactDay: react, kind: "news", label, title: s.headline });
  }

  return {
    ...base,
    shares: shares ? { count: sharesToday(shares.count, shares.asOf, history.splits), asOf: shares.asOf } : null,
    activity: mergeActivity(earningsEvents(dates, sightings), otherEvents(dates, raw)),
    news: news.news,
    newsWeek: news.week,
  };
}

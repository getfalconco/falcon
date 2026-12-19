/**
 * What the fund's agents may read, every read bounded by the run's time
 * (`asOf`) so no agent sees data that did not exist yet:
 *
 *   stories     public.news_stories + news_classifications (status ok, the
 *               newest label per story), published and classified by asOf
 *   bars        public.prices_daily, split-adjusted with prices_splits; a
 *               session's bar counts from 18:00 New York that day
 *   calendars   public.earnings_calendar, calendar_events (macro)
 *   analogs     public.historical_events (earnings reactions) and
 *               news_outcomes (measured returns of past classified stories)
 *   quotes      market.ts (Yahoo, live only)
 *   fred        market.ts (FRED CSV)
 *
 * Every query is a SELECT; the database is never written here.
 */

import pg from "pg";
import { addDays, nyInstantMs } from "../study/abnormal.ts";
import { nyClock } from "./schedule.ts";
import { FRED_SERIES, fredSeries, yahooQuotes, type FredPoint } from "./market.ts";
import type { Quote } from "./paper.ts";

export type Impact = "high" | "mid" | "low" | "none";

export type AffectedLabel = { ticker: string; role: string; direction: string; channel?: string };

export type StoryRow = {
  id: string;
  kind: "news" | "filing";
  ticker: string | null;
  headline: string;
  summary: string;
  body: string;
  url: string;
  source: string;
  form: string;
  publishedAt: string;
  classifiedAt: string;
  impact: Impact;
  eventType: string;
  confidence: string | null;
  affected: AffectedLabel[];
};

export type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number };

export type EarningsDate = { ticker: string; date: string; time: string; status: string };
export type MacroEvent = { date: string; time: string | null; title: string };

export type EarningsAnalogBar = { ticker: string; eventDate: string; sectorEtf: string };
export type NewsOutcome = { storyId: string; ticker: string; eventType: string; impact: Impact; labelDirection: string; abnormal: number; exitDate: string; publishedAt: string };

export interface FundData {
  stories(q: { from: string; to: string; asOf: string; impacts: Impact[]; limit?: number }): Promise<StoryRow[]>;
  storiesById(ids: readonly string[], asOf: string): Promise<StoryRow[]>;
  /**
   * Stories that wake the desk, classified after `cursor` (exclusive) up to
   * asOf and published in the last 24 hours, newest first: every high impact
   * story, plus mid impact earnings and guidance stories on `watch` tickers
   * (held or with an open idea).
   */
  wakeStories(cursor: string | null, asOf: string, limit: number, watch: readonly string[]): Promise<StoryRow[]>;
  /** Split-adjusted bars in [from, to] that exist at asOf, oldest first. */
  bars(tickers: readonly string[], from: string, to: string, asOf: string): Promise<Map<string, Bar[]>>;
  earnings(from: string, to: string, asOf: string): Promise<EarningsDate[]>;
  macroCalendar(from: string, to: string): Promise<MacroEvent[]>;
  /** Earnings events (historical_events, kind earnings) of a sector ETF in [from, to], newest first. */
  earningsEvents(sectorEtf: string | null, from: string, to: string, limit: number): Promise<EarningsAnalogBar[]>;
  /** Bars around events: each event's ticker from `before` days before to `after` days after its date. */
  eventWindows(events: readonly { ticker: string; date: string }[], before: number, after: number, asOf: string): Promise<Map<string, Bar[]>>;
  newsOutcomes(q: { eventType: string; impact: Impact; window: 1 | 5; asOf: string }): Promise<NewsOutcome[]>;
  /** Live quotes; `fresh` skips the 30 s cache (the one refetch after a bad quote). */
  quotes(symbols: readonly string[], opts?: { fresh?: boolean }): Promise<Map<string, Quote>>;
  fred(ids: readonly string[], from: string): Promise<Map<string, { points: FredPoint[]; fetchedAt: string }>>;
  close(): Promise<void>;
}

/** When a session's daily bar becomes available: 18:00 New York that day (the close plus the prices job). Pure. */
export function barAvailableMs(date: string): number {
  return nyInstantMs(date, 18 * 60);
}

/** The last bar date readable at an instant. Pure. */
export function lastReadableBarDate(asOf: string): string {
  const ms = Date.parse(asOf);
  const { ymd, minutes } = nyClock(ms);
  return minutes >= 18 * 60 ? ymd : addDays(ymd, -1);
}

function splitFactor(splits: readonly { date: string; ratio: number }[], date: string): number {
  let f = 1;
  for (const s of splits) if (s.date > date && s.ratio > 0) f *= s.ratio;
  return f;
}

const STORY_SELECT = `select distinct on (s.id)
    s.id, s.kind, s.primary_ticker, s.headline, left(s.body, 1500) as body, s.url, s.source, s.form,
    s.published_at, c.created_at as classified_at, c.impact, c.event_type, c.confidence, coalesce(c.summary, '') as summary, c.affected
  from public.news_stories s
  join public.news_classifications c on c.story_id = s.id
  where c.status = 'ok'`;

type StoryDb = {
  id: string;
  kind: "news" | "filing";
  primary_ticker: string | null;
  headline: string;
  body: string;
  url: string;
  source: string;
  form: string;
  published_at: Date;
  classified_at: Date;
  impact: Impact;
  event_type: string | null;
  confidence: string | null;
  summary: string;
  affected: AffectedLabel[] | null;
};

function storyOf(r: StoryDb): StoryRow {
  return {
    id: r.id,
    kind: r.kind,
    ticker: r.primary_ticker,
    headline: r.headline,
    summary: r.summary,
    body: r.body,
    url: r.url,
    source: r.source,
    form: r.form,
    publishedAt: r.published_at.toISOString(),
    classifiedAt: r.classified_at.toISOString(),
    impact: r.impact,
    eventType: r.event_type ?? "other",
    confidence: r.confidence,
    affected: Array.isArray(r.affected) ? r.affected : [],
  };
}

const ymd = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/**
 * The stored data on Postgres: a URL opens its own pool of 4 (the fund and
 * the worker), a pg.Pool is shared and never closed here (a serverless
 * function keeps one small pool for everything, see apps/web/lib/office).
 */
export function pgFundData(source: string | pg.Pool): FundData {
  const shared = typeof source !== "string";
  const pool = shared ? source : new pg.Pool({ connectionString: source, ssl: /@(localhost|127\.0\.0\.1)(:|\/)/.test(source) ? false : { rejectUnauthorized: false }, max: 4 });
  // Every read runs in a read-only transaction: the fund never writes to the shared tables from here.
  // (Session settings do not survive the Supabase pooler, so each query opens its own.)
  async function ro<R extends pg.QueryResultRow>(sql: string, params: unknown[]): Promise<pg.QueryResult<R>> {
    const c = await pool.connect();
    try {
      await c.query("begin transaction read only");
      const r = await c.query<R>(sql, params);
      await c.query("commit");
      return r;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  async function splitsOf(tickers: readonly string[]): Promise<Map<string, { date: string; ratio: number }[]>> {
    const out = new Map<string, { date: string; ratio: number }[]>();
    if (!tickers.length) return out;
    const r = await ro<{ ticker: string; date: string; ratio: number }>("select ticker, date::text as date, ratio from public.prices_splits where ticker = any($1)", [tickers]);
    for (const s of r.rows) {
      if (!out.has(s.ticker)) out.set(s.ticker, []);
      out.get(s.ticker)!.push({ date: s.date, ratio: Number(s.ratio) });
    }
    return out;
  }

  async function barsQuery(sql: string, params: unknown[], tickers: readonly string[], asOf: string): Promise<Map<string, Bar[]>> {
    const last = lastReadableBarDate(asOf);
    const r = await ro<{ ticker: string; date: string; open: number; high: number; low: number; close: number; volume: number }>(sql, params);
    const splits = await splitsOf(tickers);
    const out = new Map<string, Bar[]>();
    for (const b of r.rows) {
      if (b.date > last) continue;
      const f = splitFactor(splits.get(b.ticker) ?? [], b.date);
      if (!out.has(b.ticker)) out.set(b.ticker, []);
      out.get(b.ticker)!.push({ date: b.date, open: Number(b.open) / f, high: Number(b.high) / f, low: Number(b.low) / f, close: Number(b.close) / f, volume: Number(b.volume) * f });
    }
    for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? -1 : 1));
    return out;
  }

  return {
    async stories(q) {
      const r = await ro<StoryDb>(
        `${STORY_SELECT} and c.impact = any($1) and s.published_at >= $2 and s.published_at <= $3 and s.published_at <= $4 and c.created_at <= $4
         order by s.id, c.created_at desc`,
        [q.impacts, q.from, q.to, q.asOf],
      );
      const rows = r.rows.map(storyOf).sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
      return q.limit ? rows.slice(0, q.limit) : rows;
    },
    async storiesById(ids, asOf) {
      if (!ids.length) return [];
      const r = await ro<StoryDb>(`${STORY_SELECT} and s.id = any($1) and c.created_at <= $2 order by s.id, c.created_at desc`, [ids, asOf]);
      return r.rows.map(storyOf);
    },
    async wakeStories(cursor, asOf, limit, watch) {
      const since = new Date(Date.parse(asOf) - 24 * 3_600_000).toISOString();
      const r = await ro<StoryDb>(
        `${STORY_SELECT} and (c.impact = 'high' or (c.impact = 'mid' and s.primary_ticker = any($4::text[]) and c.event_type in ('earnings_result', 'guidance_change')))
           and c.created_at > coalesce($1::timestamptz, '-infinity') and c.created_at <= $2 and s.published_at >= $3 and s.published_at <= $2
         order by s.id, c.created_at desc`,
        [cursor, asOf, since, [...watch]],
      );
      return r.rows
        .map(storyOf)
        .sort((a, b) => (a.classifiedAt < b.classifiedAt ? 1 : -1))
        .slice(0, limit);
    },
    async bars(tickers, from, to, asOf) {
      if (!tickers.length) return new Map();
      return barsQuery(
        "select ticker, date::text as date, open, high, low, close, volume from public.prices_daily where ticker = any($1) and date >= $2 and date <= $3",
        [tickers, from, to],
        tickers,
        asOf,
      );
    },
    async earnings(from, to, asOf) {
      const r = await ro<{ ticker: string; date: string; time: string; status: string }>(
        "select ticker, report_date::text as date, report_time as time, status from public.earnings_calendar where report_date >= $1 and report_date <= $2 and first_seen_at <= $3",
        [from, to, asOf],
      );
      return r.rows;
    },
    async macroCalendar(from, to) {
      const r = await ro<{ date: string; time: string | null; title: string }>(
        "select event_date::text as date, time_label as time, title from public.calendar_events where type = 'macro' and event_date >= $1 and event_date <= $2 order by event_date",
        [from, to],
      );
      return r.rows;
    },
    async earningsEvents(sectorEtf, from, to, limit) {
      const r = await ro<{ ticker: string; event_date: string; sector_etf: string }>(
        `select ticker, event_date::text as event_date, sector_etf from public.historical_events
         where event_kind = 'earnings' and ($1::text is null or sector_etf = $1) and event_date >= $2 and event_date <= $3
           and not (coalesce(flags, '{}') && array['cik_mismatch','price_source_disagree','amended','suspicious_move','missing_price','before_first_price']::text[])
         order by event_date desc limit $4`,
        [sectorEtf, from, to, limit],
      );
      return r.rows.map((x) => ({ ticker: x.ticker, eventDate: x.event_date, sectorEtf: x.sector_etf }));
    },
    async eventWindows(events, before, after, asOf) {
      if (!events.length) return new Map();
      const tickers = events.map((e) => e.ticker);
      const dates = events.map((e) => e.date);
      return barsQuery(
        `select distinct p.ticker, p.date::text as date, p.open, p.high, p.low, p.close, p.volume
         from unnest($1::text[], $2::date[]) as ev(ticker, d)
         join public.prices_daily p on p.ticker = ev.ticker and p.date >= ev.d - $3::int and p.date <= ev.d + $4::int`,
        [tickers, dates, before, after],
        [...new Set(tickers)],
        asOf,
      );
    },
    async newsOutcomes(q) {
      const r = await ro<{ story_id: string; ticker: string; event_type: string; impact: Impact; direction: string; abnormal_return: number; exit_date: string; published_at: Date }>(
        `select o.story_id, o.ticker, c.event_type, c.impact, o.direction, o.abnormal_return, o.exit_date::text as exit_date, s.published_at
         from public.news_outcomes o
         join public.news_classifications c on c.id = o.classification_id
         join public.news_stories s on s.id = o.story_id
         where o.status = 'ok' and o.role = 'primary' and o.window_sessions = $1 and c.event_type = $2 and c.impact = $3
           and o.exit_date < $4::date and o.abnormal_return is not null`,
        [q.window, q.eventType, q.impact, ymd(q.asOf)],
      );
      // One row per story (a story re-labeled under a newer prompt keeps its first measured outcome).
      const seen = new Set<string>();
      const out: NewsOutcome[] = [];
      for (const x of r.rows) {
        if (seen.has(x.story_id)) continue;
        seen.add(x.story_id);
        out.push({ storyId: x.story_id, ticker: x.ticker, eventType: x.event_type, impact: x.impact, labelDirection: x.direction, abnormal: Number(x.abnormal_return), exitDate: x.exit_date, publishedAt: x.published_at.toISOString() });
      }
      return out;
    },
    quotes: (symbols, opts) => yahooQuotes(symbols, opts),
    async fred(ids, from) {
      const out = new Map<string, { points: FredPoint[]; fetchedAt: string }>();
      for (const id of ids) {
        if (!FRED_SERIES[id]) continue;
        const s = await fredSeries(id, from);
        if (s) out.set(id, s);
      }
      return out;
    },
    async close() {
      if (!shared) await pool.end();
    },
  };
}

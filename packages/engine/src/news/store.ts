/**
 * News classification v1: Postgres reads and writes, and a file store for
 * runs that may not write the database (the local sample).
 *
 * Reads: the news store (public.news_items, public.news_filings), the
 * universe (public.news_sweep_state.universe, Finnhub's US list) with SEC
 * company names (public.filing_sweep_state.ciks), daily prices
 * (public.prices_daily, prices_splits, prices_listings).
 *
 * Writes go through a LabelSink: PgSink inserts into the tables of
 * migration 20261208_news_classifications.sql (insert only: the tables refuse
 * updates), FileSink appends JSON lines to a directory with the same rows.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import type { Story, SourceRow, KnownStory, StorySource } from "./stories.ts";
import { storyTextHash, measureAt } from "./stories.ts";
import type { ClassificationRecord } from "./classify.ts";
import type { OutcomeRow } from "./measure.ts";

export function createPool(url: string, max = 3): pg.Pool {
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
  const pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
  pool.on("error", () => undefined);
  return pool;
}

type DbSource = { id: string; symbols: string[]; headline: string; summary: string; source: string; url: string; published_at: Date; form: string | null; items: string[] | null; enriched: boolean | null };

function toSource(table: SourceRow["table"], r: DbSource): SourceRow {
  return {
    table,
    id: Number(r.id),
    symbols: r.symbols ?? [],
    headline: r.headline ?? "",
    summary: r.summary ?? "",
    source: r.source ?? "",
    url: r.url ?? "",
    publishedAt: r.published_at.toISOString(),
    ...(table === "news_filings" ? { form: r.form ?? "", items: r.items ?? [], enriched: r.enriched ?? false } : {}),
  };
}

export type SourceQuery = {
  /** Only rows published at or after this instant. */
  since?: string;
  until?: string;
  /** Only rows stored or refetched at or after this instant (the live job: Finnhub can list an article days after its time). */
  fetchedSince?: string;
  /** Only rows with these ids (either table). */
  ids?: number[];
  /** Only rows not yet linked to a story (needs the migration). */
  unlinkedOnly?: boolean;
};

/** Articles and filings for a query, both tables. */
export async function readSourceRows(pool: pg.Pool, q: SourceQuery = {}): Promise<SourceRow[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.since) {
    args.push(q.since);
    where.push(`published_at >= $${args.length}::timestamptz`);
  }
  if (q.until) {
    args.push(q.until);
    where.push(`published_at < $${args.length}::timestamptz`);
  }
  if (q.fetchedSince) {
    args.push(q.fetchedSince);
    where.push(`fetched_at >= $${args.length}::timestamptz`);
  }
  if (q.ids) {
    args.push(q.ids);
    where.push(`id = any($${args.length}::bigint[])`);
  }
  const link = (table: string) => (q.unlinkedOnly ? `not exists (select 1 from public.news_story_sources l where l.source_table = '${table}' and l.source_id = t.id)` : "");
  const filter = (table: string) => {
    const parts = [...where, link(table)].filter(Boolean);
    return parts.length ? `where ${parts.join(" and ")}` : "";
  };
  const news = await pool.query<DbSource>(
    `select id, symbols, headline, summary, source, url, published_at, null::text as form, null::text[] as items, null::boolean as enriched from public.news_items t ${filter("news_items")}`,
    args,
  );
  const filings = await pool.query<DbSource>(
    `select id, symbols, headline, summary, 'SEC EDGAR' as source, url, published_at, form, items, (enriched_at is not null) as enriched from public.news_filings t ${filter("news_filings")}`,
    args,
  );
  return [...news.rows.map((r) => toSource("news_items", r)), ...filings.rows.map((r) => toSource("news_filings", r))];
}

export type Universe = {
  /** Finnhub US tickers the news store sweeps, dotted ("BRK.B"). */
  tickers: Set<string>;
  /** ticker -> SEC company name. */
  names: Map<string, string>;
};

/** The news universe and SEC company names. */
export async function readUniverse(pool: pg.Pool): Promise<Universe> {
  const u = await pool.query<{ universe: string[] }>(`select universe from public.news_sweep_state where id = 1`);
  const c = await pool.query<{ ciks: Record<string, [string, string[]]> }>(`select ciks from public.filing_sweep_state where id = 1`);
  const names = new Map<string, string>();
  for (const [name, tickers] of Object.values(c.rows[0]?.ciks ?? {})) for (const t of tickers) if (!names.has(t)) names.set(t, name);
  return { tickers: new Set((u.rows[0]?.universe ?? []).map((t) => t.toUpperCase())), names };
}

/** Stories stored since `since`, for joining new rows to them (live runs). */
export async function readKnownStories(pool: pg.Pool, since: string): Promise<KnownStory[]> {
  const { rows } = await pool.query<{ id: string; kind: "news" | "filing"; headline: string; url: string; symbols: string[]; published_at: Date }>(
    `select id, kind, headline, url, symbols, published_at from public.news_stories where published_at >= $1::timestamptz`,
    [since],
  );
  return rows.map((r) => ({ id: r.id, kind: r.kind, headline: r.headline, url: r.url, symbols: r.symbols, publishedAt: r.published_at.toISOString() }));
}

// ---------------------------------------------------------------- prices

export type DayBar = { date: string; open: number; close: number };

/** Unadjusted daily bars per ticker in [from, to] (prices_daily). */
export async function readStockBars(pool: pg.Pool, tickers: string[], from: string, to: string): Promise<Map<string, DayBar[]>> {
  const out = new Map<string, DayBar[]>();
  if (!tickers.length) return out;
  // prices_daily spells share classes with a dash (BRK-B), the news universe with a dot.
  const dashed = [...new Set(tickers.map((t) => t.replace(/\./g, "-")))];
  const { rows } = await pool.query<{ ticker: string; d: string; open: number; close: number }>(
    `select ticker, date::text as d, open, close from public.prices_daily where ticker = any($1::text[]) and date between $2::date and $3::date order by ticker, date`,
    [dashed, from, to],
  );
  for (const r of rows) {
    const t = r.ticker.replace(/-/g, ".");
    const list = out.get(t) ?? [];
    list.push({ date: r.d, open: Number(r.open), close: Number(r.close) });
    out.set(t, list);
  }
  return out;
}

export type Split = { ticker: string; date: string; ratio: number };
export type Listing = { ticker: string; listedFrom: string; status: string };

export async function readSplitsAndListings(pool: pg.Pool, tickers: string[]): Promise<{ splits: Split[]; listings: Listing[] }> {
  const dashed = [...new Set(tickers.map((t) => t.replace(/\./g, "-")))];
  const s = await pool.query<{ ticker: string; d: string; ratio: number }>(`select ticker, date::text as d, ratio from public.prices_splits where ticker = any($1::text[])`, [dashed]);
  const l = await pool.query<{ ticker: string; d: string; status: string }>(`select ticker, listed_from::text as d, status from public.prices_listings where ticker = any($1::text[])`, [dashed]);
  return {
    splits: s.rows.map((r) => ({ ticker: r.ticker.replace(/-/g, "."), date: r.d, ratio: Number(r.ratio) })),
    listings: l.rows.map((r) => ({ ticker: r.ticker.replace(/-/g, "."), listedFrom: r.d, status: r.status })),
  };
}

/** The last session prices_daily holds. */
export async function lastPriceDate(pool: pg.Pool): Promise<string | null> {
  const { rows } = await pool.query<{ d: string | null }>(`select max(date)::text as d from public.prices_daily`);
  return rows[0]?.d ?? null;
}

// ---------------------------------------------------------------- sinks

/** A stored classification with its id (the database's, or the file store's line number). */
export type StoredClassification = ClassificationRecord & { id: number };

export interface LabelSink {
  writeStories(stories: Story[]): Promise<number>;
  writeLinks(links: Array<{ storyId: string; source: StorySource }>): Promise<number>;
  writeClassification(rec: ClassificationRecord): Promise<number | null>;
  writeOutcomes(rows: OutcomeRow[]): Promise<number>;
  /** Stories by id. */
  readStories(ids?: string[]): Promise<Story[]>;
  readClassifications(promptVersion?: string): Promise<StoredClassification[]>;
  readOutcomes(): Promise<OutcomeRow[]>;
  /** Story ids that already have a classification under this model and prompt version. */
  classified(model: string, promptVersion: string): Promise<Set<string>>;
  close(): Promise<void>;
}

type DbStory = {
  id: string; kind: "news" | "filing"; headline: string; body: string; source: string; url: string; form: string; items: string[]; symbols: string[]; primary_ticker: string | null;
  event_at: Date; event_at_basis: Story["eventAtBasis"]; published_at: Date; prefilter: Story["prefilter"];
};

/**
 * Where each story's times are read from: the view public.news_story_times
 * (migration 20261217_news_time_corrections.sql: the stored times with the
 * recorded corrections applied, such as Finnhub's Benzinga times 4 hours
 * early), or the stored times while the view is not there yet. Columns
 * story_id, event_at, published_at, measure_at, corrected. Stored rows are
 * never rewritten; measurement reads the corrected times.
 */
export async function storyTimesSource(pool: pg.Pool): Promise<string> {
  const { rows } = await pool.query<{ ok: boolean }>(`select to_regclass('public.news_story_times') is not null as ok`);
  return rows[0]?.ok ? "public.news_story_times" : STORED_TIMES;
}
export const STORED_TIMES = "(select id as story_id, event_at, published_at, measure_at, false as corrected from public.news_stories)";

/** The recorded story time corrections by story id (news_time_corrections), empty while the table is missing. */
export async function readTimeCorrections(pool: pg.Pool): Promise<Map<string, { storedAt: string; correctedAt: string }>> {
  const { rows: ok } = await pool.query<{ ok: boolean }>(`select to_regclass('public.news_time_corrections') is not null as ok`);
  if (!ok[0]?.ok) return new Map();
  const { rows } = await pool.query<{ story_id: string; stored_at: Date; corrected_at: Date }>(`select story_id, stored_at, corrected_at from public.news_time_corrections`);
  return new Map(rows.map((r) => [r.story_id, { storedAt: r.stored_at.toISOString(), correctedAt: r.corrected_at.toISOString() }]));
}

/** A story row with its times from `t` (storyTimesSource). */
const STORY_COLUMNS = "s.id, s.kind, s.headline, s.body, s.source, s.url, s.form, s.items, s.symbols, s.primary_ticker, t.event_at, s.event_at_basis, t.published_at, s.prefilter";

function fromDbStory(r: DbStory): Story {
  return {
    id: r.id, kind: r.kind, headline: r.headline, body: r.body, source: r.source, url: r.url, form: r.form, items: r.items, symbols: r.symbols, primary: r.primary_ticker,
    eventAt: r.event_at.toISOString(), eventAtBasis: r.event_at_basis, publishedAt: r.published_at.toISOString(), prefilter: r.prefilter, sources: [],
  };
}

/**
 * Stored stories whose measure time (the earlier of event_at and
 * published_at) is in [from, to) and that have no classification under this
 * model and prompt version, newest first. `ingestedSince` keeps only stories
 * stored at or after that instant; `ids` reads these stories instead of a
 * time range (`from` is then ignored).
 */
/** Stories without a label of `model` under `promptVersion` (or, with `orVersions`, under any of them too). */
export async function readUnclassifiedStories(pool: pg.Pool, q: { model: string; promptVersion: string; orVersions?: string[]; from: string; to?: string; ingestedSince?: string; ids?: string[] }): Promise<Story[]> {
  const args: unknown[] = [q.model, [q.promptVersion, ...(q.orVersions ?? [])], q.ids ?? q.from];
  const where = [q.ids ? "s.id = any($3::text[])" : "s.measure_at >= $3::timestamptz"];
  if (q.to) {
    args.push(q.to);
    where.push(`s.measure_at < $${args.length}::timestamptz`);
  }
  if (q.ingestedSince) {
    args.push(q.ingestedSince);
    where.push(`s.ingested_at >= $${args.length}::timestamptz`);
  }
  const times = await storyTimesSource(pool);
  const { rows } = await pool.query<DbStory>(
    `select ${STORY_COLUMNS} from public.news_stories s join ${times} t on t.story_id = s.id
      where ${where.join(" and ")}
        and not exists (select 1 from public.news_classifications c where c.story_id = s.id and c.model = $1 and c.prompt_version = any($2::text[]))
      order by s.measure_at desc`,
    args,
  );
  return rows.map(fromDbStory);
}

// ---------------------------------------------------------------- run log (news_classify_runs)

export type RunCommand = "live" | "day";
export type RunResult = { stories: number; classified: number; remaining: number; costUsd: number; stopped: string | null };

export async function startRun(pool: pg.Pool, command: RunCommand, day: string | null = null): Promise<{ id: number; startedAt: string }> {
  const { rows } = await pool.query<{ id: string; started_at: Date }>(`insert into public.news_classify_runs (command, day) values ($1, $2::date) returning id, started_at`, [command, day]);
  return { id: Number(rows[0]!.id), startedAt: rows[0]!.started_at.toISOString() };
}

export async function finishRun(pool: pg.Pool, id: number, r: RunResult): Promise<void> {
  await pool.query(`update public.news_classify_runs set finished_at = now(), stories = $2, classified = $3, remaining = $4, cost_usd = $5, stopped = $6 where id = $1`, [
    id, r.stories, r.classified, r.remaining, r.costUsd, r.stopped,
  ]);
}

/** When the last finished live run started (the rows it read are linked by now), or null. */
export async function lastLiveRunStart(pool: pg.Pool): Promise<string | null> {
  const { rows } = await pool.query<{ t: Date | null }>(`select max(started_at) as t from public.news_classify_runs where command = 'live' and finished_at is not null`);
  return rows[0]?.t ? rows[0].t.toISOString() : null;
}

/** When the first live run started (stories stored before it came from day runs), or null. */
export async function firstLiveRunStart(pool: pg.Pool): Promise<string | null> {
  const { rows } = await pool.query<{ t: Date | null }>(`select min(started_at) as t from public.news_classify_runs where command = 'live'`);
  return rows[0]?.t ? rows[0].t.toISOString() : null;
}

/** Dollars the live job spent in the trailing 24 hours (the daily cap's measure; day runs are not counted). */
export async function liveSpendLast24h(pool: pg.Pool): Promise<number> {
  const { rows } = await pool.query<{ usd: number | null }>(
    `select sum(c.cost_usd) as usd from public.news_classifications c join public.news_classify_runs r on r.id = c.run_id
      where r.command = 'live' and c.created_at >= now() - interval '24 hours'`,
  );
  return Number(rows[0]?.usd ?? 0);
}

/**
 * Story ids members have processed (Database workspace "Process"):
 * news_processing rows that did not fail, or, where that table is missing
 * (development), the file store in `fileDir` (one JSON file per story with
 * its attempts, apps/web/lib/news/process/store.ts).
 */
export async function readProcessedStoryIds(pool: pg.Pool, fileDir?: string): Promise<string[]> {
  const ids = new Set<string>();
  try {
    const { rows } = await pool.query<{ story_id: string }>(`select distinct story_id from public.news_processing where status <> 'failed'`);
    for (const r of rows) ids.add(r.story_id);
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== "42P01") throw e;
  }
  if (fileDir && fs.existsSync(fileDir)) {
    for (const f of fs.readdirSync(fileDir)) {
      if (!f.endsWith(".json") || f.startsWith("_")) continue;
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(fileDir, f), "utf8")) as { rows?: Array<{ storyId?: unknown; status?: unknown }> };
        for (const r of doc.rows ?? []) if (typeof r.storyId === "string" && r.status !== "failed") ids.add(r.storyId);
      } catch {
        // A file being written: skip it.
      }
    }
  }
  return [...ids].sort();
}

/** A day run finished and left nothing to classify. */
export async function dayDone(pool: pg.Pool, day: string): Promise<boolean> {
  const { rows } = await pool.query(`select 1 from public.news_classify_runs where command = 'day' and day = $1::date and finished_at is not null and remaining = 0 limit 1`, [day]);
  return rows.length > 0;
}

/** Inserts into the migration's tables. Insert only: a row already there is left alone. `runId` tags each classification with the run that wrote it. */
export class PgSink implements LabelSink {
  constructor(
    private pool: pg.Pool,
    private runId: number | null = null,
  ) {}

  async writeStories(stories: Story[]): Promise<number> {
    let n = 0;
    for (const s of stories) {
      const r = await this.pool.query(
        `insert into public.news_stories (id, kind, headline, body, source, url, form, items, symbols, primary_ticker, event_at, event_at_basis, published_at, prefilter, text_sha256)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) on conflict (id) do nothing`,
        [s.id, s.kind, s.headline, s.body, s.source, s.url, s.form, s.items, s.symbols, s.primary ?? null, s.eventAt, s.eventAtBasis, s.publishedAt, s.prefilter, storyTextHash(s)],
      );
      n += r.rowCount ?? 0;
      n += await this.writeLinks(s.sources.map((source) => ({ storyId: s.id, source })));
    }
    return n;
  }

  async writeLinks(links: Array<{ storyId: string; source: StorySource }>): Promise<number> {
    let n = 0;
    for (const { storyId, source: x } of links) {
      const r = await this.pool.query(
        `insert into public.news_story_sources (source_table, source_id, story_id, match, similarity, headline, publisher, published_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (source_table, source_id) do nothing`,
        [x.table, x.id, storyId, x.match, x.similarity, x.headline, x.publisher, x.publishedAt],
      );
      n += r.rowCount ?? 0;
    }
    return n;
  }

  async writeClassification(c: ClassificationRecord): Promise<number | null> {
    // model_impact and impact_rule (migration 20261216_news_impact_rule.sql) only for labels written with the impact rule.
    const ruled = c.modelImpact !== undefined || c.impactRule !== undefined;
    const { rows } = await this.pool.query<{ id: string }>(
      `insert into public.news_classifications (story_id, model, prompt_version, status, impact, event_type, affected, summary, confidence, dropped_tickers, attempts,
         input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, batch_id, error, run_id${ruled ? ", model_impact, impact_rule" : ""})
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19${ruled ? ", $20, $21" : ""})
       on conflict (story_id, model, prompt_version) do nothing returning id`,
      [
        c.storyId, c.model, c.promptVersion, c.status, c.label?.impact ?? null, c.label?.event_type ?? null, JSON.stringify(c.label?.affected ?? []), c.label?.summary ?? null,
        c.label?.confidence ?? null, JSON.stringify(c.dropped), c.attempts, c.usage.inputTokens, c.usage.outputTokens, c.usage.cacheReadTokens, c.usage.cacheWriteTokens,
        c.usage.costUsd, c.batchId ?? null, c.error ?? null, this.runId, ...(ruled ? [c.modelImpact ?? null, c.impactRule ?? null] : []),
      ],
    );
    return rows[0] ? Number(rows[0].id) : null;
  }

  async writeOutcomes(rows: OutcomeRow[]): Promise<number> {
    let n = 0;
    for (const o of rows) {
      const r = await this.pool.query(
        `insert into public.news_outcomes (classification_id, story_id, ticker, role, direction, window_sessions, measure_at, entry_date, exit_date, etf, stock_return, etf_return, abnormal_return, status, price_source)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) on conflict (classification_id, ticker, window_sessions) do nothing`,
        [o.classificationId, o.storyId, o.ticker, o.role, o.direction, o.window, o.measureAt, o.entryDate, o.exitDate, o.etf, o.stockReturn, o.etfReturn, o.abnormalReturn, o.status, o.priceSource],
      );
      n += r.rowCount ?? 0;
    }
    return n;
  }

  async readStories(ids?: string[]): Promise<Story[]> {
    // Times as corrected (storyTimesSource): outcome windows measure from them.
    const times = await storyTimesSource(this.pool);
    const { rows } = await this.pool.query<DbStory>(`select ${STORY_COLUMNS} from public.news_stories s join ${times} t on t.story_id = s.id ${ids ? "where s.id = any($1::text[])" : ""}`, ids ? [ids] : []);
    return rows.map(fromDbStory);
  }

  async readClassifications(promptVersion?: string): Promise<StoredClassification[]> {
    const { rows } = await this.pool.query<{
      id: string; story_id: string; model: string; prompt_version: string; status: ClassificationRecord["status"]; impact: string | null; event_type: string | null; affected: unknown;
      summary: string | null; confidence: string | null; dropped_tickers: unknown; attempts: number; input_tokens: number; output_tokens: number; cache_read_tokens: number;
      cache_write_tokens: number; cost_usd: number; batch_id: string | null; error: string | null; created_at: Date;
    }>(`select * from public.news_classifications ${promptVersion ? "where prompt_version = $1" : ""} order by id`, promptVersion ? [promptVersion] : []);
    return rows.map((r) => ({
      id: Number(r.id), storyId: r.story_id, model: r.model, promptVersion: r.prompt_version, status: r.status,
      label: r.impact ? ({ impact: r.impact, event_type: r.event_type, affected: r.affected, summary: r.summary ?? "", confidence: r.confidence } as ClassificationRecord["label"]) : null,
      dropped: (r.dropped_tickers ?? []) as ClassificationRecord["dropped"], attempts: r.attempts,
      usage: { inputTokens: r.input_tokens, outputTokens: r.output_tokens, cacheReadTokens: r.cache_read_tokens, cacheWriteTokens: r.cache_write_tokens, costUsd: r.cost_usd },
      batchId: r.batch_id ?? undefined, error: r.error ?? undefined, createdAt: r.created_at.toISOString(),
    }));
  }

  async readOutcomes(): Promise<OutcomeRow[]> {
    const { rows } = await this.pool.query<{
      classification_id: string; story_id: string; ticker: string; role: string; direction: string; window_sessions: number; measure_at: Date; entry_date: string | null; exit_date: string | null;
      etf: string; stock_return: number | null; etf_return: number | null; abnormal_return: number | null; status: OutcomeRow["status"]; price_source: string;
    }>(
      `select classification_id, story_id, ticker, role, direction, window_sessions, measure_at, entry_date::text as entry_date, exit_date::text as exit_date,
              etf, stock_return, etf_return, abnormal_return, status, price_source
         from public.news_outcomes`,
    );
    return rows.map((r) => ({
      classificationId: Number(r.classification_id), storyId: r.story_id, ticker: r.ticker, role: r.role as OutcomeRow["role"], direction: r.direction as OutcomeRow["direction"],
      window: r.window_sessions as 1 | 5, measureAt: r.measure_at.toISOString(), entryDate: r.entry_date, exitDate: r.exit_date, etf: r.etf, stockReturn: r.stock_return, etfReturn: r.etf_return,
      abnormalReturn: r.abnormal_return, status: r.status, priceSource: r.price_source,
    }));
  }

  async classified(model: string, promptVersion: string): Promise<Set<string>> {
    const { rows } = await this.pool.query<{ story_id: string }>(`select story_id from public.news_classifications where model = $1 and prompt_version = $2`, [model, promptVersion]);
    return new Set(rows.map((r) => r.story_id));
  }

  async close(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }
}

/**
 * JSON-lines files with the same rows (stories.jsonl, links.jsonl,
 * classifications.jsonl, outcomes.jsonl). Append only, like the tables:
 * a story or classification already in the files is not written again.
 */
export class FileSink implements LabelSink {
  constructor(private dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(name: string): string {
    return path.join(this.dir, `${name}.jsonl`);
  }

  private read<T>(name: string): T[] {
    try {
      return fs
        .readFileSync(this.file(name), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as T);
    } catch {
      return [];
    }
  }

  private append(name: string, rows: unknown[]): void {
    if (rows.length) fs.appendFileSync(this.file(name), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  }

  async writeStories(stories: Story[]): Promise<number> {
    const have = new Set(this.read<Story>("stories").map((s) => s.id));
    const add = stories.filter((s) => !have.has(s.id)).map((s) => ({ ...s, measureAt: measureAt(s), textSha256: storyTextHash(s), ingestedAt: new Date().toISOString() }));
    this.append("stories", add);
    await this.writeLinks(add.flatMap((s) => s.sources.map((source) => ({ storyId: s.id, source }))));
    return add.length;
  }

  async writeLinks(links: Array<{ storyId: string; source: StorySource }>): Promise<number> {
    const have = new Set(this.read<{ source: StorySource }>("links").map((l) => `${l.source.table}:${l.source.id}`));
    const add = links.filter((l) => !have.has(`${l.source.table}:${l.source.id}`));
    this.append("links", add);
    return add.length;
  }

  async writeClassification(rec: ClassificationRecord): Promise<number | null> {
    const all = this.read<StoredClassification>("classifications");
    if (all.some((c) => c.storyId === rec.storyId && c.model === rec.model && c.promptVersion === rec.promptVersion)) return null;
    const id = all.length + 1;
    this.append("classifications", [{ ...rec, id }]);
    return id;
  }

  async writeOutcomes(rows: OutcomeRow[]): Promise<number> {
    const have = new Set(this.read<OutcomeRow>("outcomes").map((o) => `${o.classificationId}|${o.ticker}|${o.window}`));
    const add = rows.filter((o) => !have.has(`${o.classificationId}|${o.ticker}|${o.window}`));
    this.append("outcomes", add);
    return add.length;
  }

  async readStories(ids?: string[]): Promise<Story[]> {
    const all = this.read<Story>("stories");
    if (!ids) return all;
    const want = new Set(ids);
    return all.filter((s) => want.has(s.id));
  }

  async readClassifications(promptVersion?: string): Promise<StoredClassification[]> {
    return this.read<StoredClassification>("classifications").filter((c) => !promptVersion || c.promptVersion === promptVersion);
  }

  async readOutcomes(): Promise<OutcomeRow[]> {
    return this.read<OutcomeRow>("outcomes");
  }

  async classified(model: string, promptVersion: string): Promise<Set<string>> {
    return new Set(this.read<StoredClassification>("classifications").filter((c) => c.model === model && c.promptVersion === promptVersion).map((c) => c.storyId));
  }

  async close(): Promise<void> {}
}

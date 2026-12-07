import fs from "node:fs";
import path from "node:path";
import type pg from "pg";

/**
 * The news classification of a news row (an article in news_items or a
 * filing in news_filings), for the Database News table through GET
 * /api/news.
 *
 * Labels live in the tables of migration 20261208_news_classifications.sql,
 * written by the classify job in packages/engine/src/news: a row is linked
 * to its story in news_story_sources, and a story has one immutable row in
 * news_classifications per (model, prompt_version). A row shows the newest
 * usable label of its story (status ok or prefiltered, newest created_at
 * first, so a new prompt_version supersedes the old one and a failed rerun
 * keeps the previous label).
 *
 * One batched query per page, keyed by the page's row ids (the links'
 * primary key). Until the migration is applied the tables are missing
 * (42P01): rows then carry no label, and in development only the local
 * sample run (packages/engine/.cache/news-classify/sample, git-ignored)
 * stands in, so the table can be checked against real labels.
 *
 * Type-only TypeScript syntax: lib/news/store.ts imports this and is run by
 * Node directly too.
 */

export type NewsImpact = "high" | "mid" | "low" | "none";

export type NewsAffected = {
  ticker: string;
  /** Relative to the primary company: primary, supplier, customer, competitor, peer, other. */
  role: string;
  /** Expected effect on the stock: positive, negative, mixed, unclear. */
  direction: string;
  /** How the news reaches the company: demand, cost, capital, competition, regulation, sentiment, other. */
  channel: string;
};

export type NewsLabel = {
  impact: NewsImpact;
  /** The classifier's event type ("earnings_result", "m_and_a"...). */
  eventType: string;
  affected: NewsAffected[];
  summary: string;
  promptVersion: string;
};

type Keyed = { kind: "news" | "filing"; id: number };

/** "news:123" or "filing:1000000000000001": one key per stored row across both tables. */
export function newsLabelKey(kind: "news" | "filing", id: number | string): string {
  return `${kind}:${id}`;
}

const IMPACTS = new Set<string>(["high", "mid", "low", "none"]);

/** affected as stored (jsonb): bad entries dropped. Pure. */
export function cleanAffected(raw: unknown): NewsAffected[] {
  if (!Array.isArray(raw)) return [];
  const out: NewsAffected[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object") continue;
    const x = a as Record<string, unknown>;
    const ticker = typeof x.ticker === "string" ? x.ticker.trim().toUpperCase() : "";
    if (!ticker) continue;
    const str = (v: unknown, fallback: string) => (typeof v === "string" && v ? v : fallback);
    out.push({ ticker, role: str(x.role, "other"), direction: str(x.direction, "unclear"), channel: str(x.channel, "other") });
  }
  return out;
}

/** A label from stored columns, or null when it has no usable impact. Pure. */
export function toNewsLabel(r: { impact: unknown; event_type: unknown; affected: unknown; summary: unknown; prompt_version: unknown }): NewsLabel | null {
  if (typeof r.impact !== "string" || !IMPACTS.has(r.impact)) return null;
  return {
    impact: r.impact as NewsImpact,
    eventType: typeof r.event_type === "string" && r.event_type ? r.event_type : "other",
    affected: cleanAffected(r.affected),
    summary: typeof r.summary === "string" ? r.summary : "",
    promptVersion: typeof r.prompt_version === "string" ? r.prompt_version : "",
  };
}

type DbLabelRow = { source_table: string; source_id: string; impact: string | null; event_type: string | null; affected: unknown; summary: string | null; prompt_version: string };

/** Newest usable label per linked source row. distinct on keeps the first row per source in the order given. */
const LABELS_SQL = `select distinct on (l.source_table, l.source_id)
    l.source_table, l.source_id::text as source_id, c.impact, c.event_type, c.affected, c.summary, c.prompt_version
  from news_story_sources l
  join news_classifications c on c.story_id = l.story_id
  where c.status in ('ok', 'prefiltered') and c.impact is not null
    and ((l.source_table = 'news_items' and l.source_id = any($1::bigint[]))
      or (l.source_table = 'news_filings' and l.source_id = any($2::bigint[])))
  order by l.source_table, l.source_id, c.created_at desc, c.id desc`;

// ---------------------------------------------------------------- filtering by label

/** What the News table filters on: impact levels ("unclassified" for rows without a label) and event types. Empty lists filter nothing. */
export type NewsLabelFilter = { impacts?: string[]; eventTypes?: string[] };

export const FILTER_IMPACTS = ["high", "mid", "low", "none", "unclassified"] as const;
const EVENT_TYPE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * The label filter of GET /api/news (?impact=high,mid&event_type=m_and_a),
 * or an error naming the bad parameter. Pure.
 */
export function parseLabelFilter(impact: string | null, eventType: string | null): { ok: true; filter: NewsLabelFilter } | { ok: false; error: string } {
  const list = (v: string | null) => [...new Set((v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const impacts = list(impact);
  const eventTypes = list(eventType);
  if (impacts.some((i) => !(FILTER_IMPACTS as readonly string[]).includes(i))) return { ok: false, error: "Bad impact" };
  if (eventTypes.length > 30 || eventTypes.some((e) => !EVENT_TYPE.test(e))) return { ok: false, error: "Bad event_type" };
  return { ok: true, filter: { ...(impacts.length ? { impacts } : {}), ...(eventTypes.length ? { eventTypes } : {}) } };
}

/** True when the filter keeps every row. Pure. */
export function noLabelFilter(f: NewsLabelFilter | undefined): boolean {
  return !f || (!f.impacts?.length && !f.eventTypes?.length);
}

/**
 * The newest usable label's `column` for the row `alias`.id of `table`: the
 * same choice as LABELS_SQL (status ok or prefiltered, newest created_at
 * first), so a filtered page shows the labels it was filtered on. One index
 * lookup per row (news_story_sources' primary key, then
 * news_classifications_story_latest_idx).
 */
function latestLabelSql(table: "news_items" | "news_filings", alias: string, column: "impact" | "event_type"): string {
  return `(select c.${column} from public.news_story_sources l join public.news_classifications c on c.story_id = l.story_id
    where l.source_table = '${table}' and l.source_id = ${alias}.id and c.status in ('ok', 'prefiltered') and c.impact is not null
    order by c.created_at desc, c.id desc limit 1)`;
}

/**
 * SQL conditions (joined with "and") that keep the rows of `table` (as
 * `alias`) whose newest label matches the filter, with their parameters
 * pushed onto `args`; null when the filter keeps every row. The same
 * conditions go into the page query and the count, so cursor paging and
 * totals both run over the whole table, not one page.
 */
export function labelFilterSql(table: "news_items" | "news_filings", alias: string, filter: NewsLabelFilter | undefined, args: unknown[]): string | null {
  if (noLabelFilter(filter)) return null;
  const parts: string[] = [];
  if (filter!.impacts?.length) {
    args.push(filter!.impacts);
    parts.push(`coalesce(${latestLabelSql(table, alias, "impact")}, 'unclassified') = any($${args.length}::text[])`);
  }
  if (filter!.eventTypes?.length) {
    args.push(filter!.eventTypes);
    parts.push(`${latestLabelSql(table, alias, "event_type")} = any($${args.length}::text[])`);
  }
  return parts.join(" and ");
}

export type ReadLabelsOptions = {
  /** Read labels from this sample run directory when the tables are missing. Default: the engine's local sample, in development only. */
  sampleDir?: string | null;
};

/**
 * Labels for these rows, keyed by newsLabelKey. Rows without a label are
 * absent. Never throws: missing tables (the migration not applied yet) or
 * any other read error mean no labels, so the news itself still loads.
 */
export async function readNewsLabels(pool: Pick<pg.Pool, "query">, rows: Keyed[], opts: ReadLabelsOptions = {}): Promise<Map<string, NewsLabel>> {
  const out = new Map<string, NewsLabel>();
  if (!rows.length) return out;
  const news = rows.filter((r) => r.kind === "news").map((r) => r.id);
  const filings = rows.filter((r) => r.kind === "filing").map((r) => r.id);
  try {
    const { rows: found } = await pool.query<DbLabelRow>(LABELS_SQL, [news, filings]);
    for (const r of found) {
      const label = toNewsLabel(r);
      if (label) out.set(newsLabelKey(r.source_table === "news_filings" ? "filing" : "news", r.source_id), label);
    }
    return out;
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== "42P01") return out;
  }
  const dir = opts.sampleDir === undefined ? defaultSampleDir() : opts.sampleDir;
  if (!dir) return out;
  const sample = readSampleLabels(dir);
  for (const r of rows) {
    const key = newsLabelKey(r.kind, r.id);
    const label = sample.get(key);
    if (label) out.set(key, label);
  }
  return out;
}

/** Sets `classification` on each row: its label, or null. */
export async function attachNewsLabels<T extends Keyed & { classification?: NewsLabel | null }>(pool: Pick<pg.Pool, "query">, rows: T[], opts: ReadLabelsOptions = {}): Promise<T[]> {
  const labels = await readNewsLabels(pool, rows, opts);
  for (const r of rows) r.classification = labels.get(newsLabelKey(r.kind, r.id)) ?? null;
  return rows;
}

// ---------------------------------------------------------------- local sample

/** The engine's local sample run (news-classify --out), development servers only. */
function defaultSampleDir(): string | null {
  if (process.env.NODE_ENV !== "development") return null;
  return process.env.NEWS_LABELS_SAMPLE_DIR || path.resolve(process.cwd(), "../../packages/engine/.cache/news-classify/sample");
}

type SampleLink = { storyId?: unknown; source?: { table?: unknown; id?: unknown } };
type SampleClassification = { storyId?: unknown; status?: unknown; promptVersion?: unknown; createdAt?: unknown; id?: unknown; label?: { impact?: unknown; event_type?: unknown; affected?: unknown; summary?: unknown } | null };

/**
 * Labels per source row from a sample run's links and classifications, with
 * the same choice as the database query: newest usable label per story.
 * Pure.
 */
export function labelsFromSample(links: SampleLink[], classifications: SampleClassification[]): Map<string, NewsLabel> {
  const best = new Map<string, { at: string; id: number; label: NewsLabel }>();
  for (const c of classifications) {
    if (typeof c.storyId !== "string" || (c.status !== "ok" && c.status !== "prefiltered") || !c.label) continue;
    const label = toNewsLabel({ impact: c.label.impact, event_type: c.label.event_type, affected: c.label.affected, summary: c.label.summary, prompt_version: c.promptVersion });
    if (!label) continue;
    const at = typeof c.createdAt === "string" ? c.createdAt : "";
    const id = typeof c.id === "number" ? c.id : 0;
    const prev = best.get(c.storyId);
    if (!prev || at > prev.at || (at === prev.at && id > prev.id)) best.set(c.storyId, { at, id, label });
  }
  const out = new Map<string, NewsLabel>();
  for (const l of links) {
    const table = l.source?.table;
    const id = l.source?.id;
    if (typeof l.storyId !== "string" || (table !== "news_items" && table !== "news_filings") || (typeof id !== "number" && typeof id !== "string")) continue;
    const label = best.get(l.storyId)?.label;
    if (label) out.set(newsLabelKey(table === "news_filings" ? "filing" : "news", id), label);
  }
  return out;
}

let sampleCache: { dir: string; at: number; labels: Map<string, NewsLabel> } | null = null;

function readJsonLines(file: string): unknown[] {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: unknown[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A line cut off by a run still writing: skip it.
    }
  }
  return out;
}

function readSampleLabels(dir: string): Map<string, NewsLabel> {
  if (sampleCache && sampleCache.dir === dir && Date.now() - sampleCache.at < 30_000) return sampleCache.labels;
  const labels = labelsFromSample(readJsonLines(path.join(dir, "links.jsonl")) as SampleLink[], readJsonLines(path.join(dir, "classifications.jsonl")) as SampleClassification[]);
  sampleCache = { dir, at: Date.now(), labels };
  return labels;
}

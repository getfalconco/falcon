/**
 * public.calendar_events and public.calendar_refresh (migration
 * apps/web/supabase/migrations/20261203_calendar_events.sql): the scraped and
 * parsed calendar events, one row per event id, and one refresh record per
 * type (when it last ran, whether every source answered, its window).
 *
 * Writes upsert by id (first_seen_at kept, fetched_at = the run). A type
 * whose run had no source problems also drops its rows in the run's window
 * that the run no longer produced (a moved dividend, a superseded PDUFA date);
 * a run with problems never deletes. A missing table (migration not applied)
 * is reported, never thrown.
 */

import { rowOfEvent, type CalendarEventRow, type MarketEvent, type StoredType } from "./events.ts";

/** What the store needs of a pg client (pg.Client and pg.Pool fit). */
export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export const EVENT_COLUMNS = ["id", "type", "ticker", "event_date", "starts_at", "ends_at", "time_label", "title", "details", "status", "source", "source_url", "source_key"] as const satisfies ReadonlyArray<keyof CalendarEventRow>;

export const isMissingTable = (err: unknown) => (err as { code?: string })?.code === "42P01";

const ymd = (v: unknown): string => {
  // node-postgres reads a `date` as local midnight: its local calendar day is the stored one.
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v ?? "").slice(0, 10);
};
const isoOf = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

/** A row as pg returns it, normalized. Pure. */
export function normalizeRow(r: Record<string, unknown>): CalendarEventRow {
  return {
    id: String(r.id),
    type: r.type as StoredType,
    ticker: (r.ticker as string | null) ?? null,
    event_date: ymd(r.event_date),
    starts_at: isoOf(r.starts_at),
    ends_at: isoOf(r.ends_at),
    time_label: (r.time_label as string | null) ?? null,
    title: String(r.title),
    details: r.details && typeof r.details === "object" ? (r.details as Record<string, unknown>) : {},
    status: r.status as CalendarEventRow["status"],
    source: String(r.source),
    source_url: (r.source_url as string | null) ?? null,
    source_key: (r.source_key as string | null) ?? null,
  };
}

/** Stored events of `types` dated from `from` to `to`; null when the table does not exist. */
export async function readStoredEvents(db: Queryable, from: string, to: string, types: readonly StoredType[]): Promise<CalendarEventRow[] | null> {
  if (!types.length) return [];
  try {
    const res = await db.query(
      `select ${EVENT_COLUMNS.map((c) => (c === "event_date" ? "event_date::text as event_date" : c)).join(", ")} from public.calendar_events where event_date between $1::date and $2::date and type = any($3::text[]) order by event_date, id limit 20000`,
      [from, to, types],
    );
    return res.rows.map(normalizeRow);
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

export type RefreshRecord = { type: StoredType; refreshed_at: string; ok: boolean; window_from: string | null; window_to: string | null; counts: Record<string, number>; problems: string[] };

/** The refresh record per type; null when the table does not exist. */
export async function readRefresh(db: Queryable): Promise<Map<StoredType, RefreshRecord> | null> {
  try {
    const res = await db.query(`select type, refreshed_at, ok, window_from::text as window_from, window_to::text as window_to, counts, problems from public.calendar_refresh`);
    return new Map(
      res.rows.map((r) => [
        r.type as StoredType,
        { type: r.type, refreshed_at: isoOf(r.refreshed_at)!, ok: r.ok === true, window_from: r.window_from ? ymd(r.window_from) : null, window_to: r.window_to ? ymd(r.window_to) : null, counts: r.counts ?? {}, problems: r.problems ?? [] },
      ]),
    );
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** The upsert of `n` rows. Pure. */
export function upsertEventsSql(n: number): string {
  const k = EVENT_COLUMNS.length + 1;
  const cols = [...EVENT_COLUMNS, "fetched_at"];
  const cast = (c: string) => (c === "details" ? "::jsonb" : c === "event_date" ? "::date" : c === "starts_at" || c === "ends_at" || c === "fetched_at" ? "::timestamptz" : "");
  const tuples = Array.from({ length: n }, (_, j) => `(${cols.map((c, i) => `$${j * k + i + 1}${cast(c)}`).join(", ")})`);
  const set = cols
    .filter((c) => c !== "id")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");
  return `insert into public.calendar_events (${cols.join(", ")}) values ${tuples.join(", ")} on conflict (id) do update set ${set}`;
}

export type WriteResult = { stored: boolean; rows: number; pruned: number };

/**
 * Stores one type's events of a run at `runAtMs`. With `prune` (the run's
 * window, only for a run without problems), rows of the type in that window
 * not written by this run are deleted.
 */
export async function writeEvents(db: Queryable, type: StoredType, events: readonly MarketEvent[], runAtMs: number, prune: { from: string; to: string } | null): Promise<WriteResult> {
  const at = new Date(runAtMs).toISOString();
  const rows = events.filter((e) => e.type === type).map(rowOfEvent);
  // One row per id (the last wins), or the upsert would touch a row twice.
  const byId = new Map(rows.map((r) => [r.id, r]));
  const unique = [...byId.values()];
  try {
    for (let i = 0; i < unique.length; i += 200) {
      const chunk = unique.slice(i, i + 200);
      const vals: unknown[] = [];
      for (const r of chunk) {
        for (const c of EVENT_COLUMNS) vals.push(c === "details" ? JSON.stringify(r[c]) : r[c]);
        vals.push(at);
      }
      await db.query(upsertEventsSql(chunk.length), vals);
    }
    let pruned = 0;
    if (prune) {
      const res = await db.query(`delete from public.calendar_events where type = $1 and fetched_at < $2::timestamptz and event_date between $3::date and $4::date`, [type, at, prune.from, prune.to]);
      pruned = res.rowCount ?? 0;
    }
    return { stored: true, rows: unique.length, pruned };
  } catch (err) {
    if (isMissingTable(err)) return { stored: false, rows: 0, pruned: 0 };
    throw err;
  }
}

/** Records a type's run. False when the table does not exist. */
export async function writeRefresh(db: Queryable, r: Omit<RefreshRecord, "refreshed_at">, runAtMs: number): Promise<boolean> {
  try {
    await db.query(
      `insert into public.calendar_refresh (type, refreshed_at, ok, window_from, window_to, counts, problems) values ($1, $2::timestamptz, $3, $4::date, $5::date, $6::jsonb, $7::text[])
       on conflict (type) do update set refreshed_at = excluded.refreshed_at, ok = excluded.ok, window_from = excluded.window_from, window_to = excluded.window_to, counts = excluded.counts, problems = excluded.problems`,
      [r.type, new Date(runAtMs).toISOString(), r.ok, r.window_from, r.window_to, JSON.stringify(r.counts), r.problems.slice(0, 20)],
    );
    return true;
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

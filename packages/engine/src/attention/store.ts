/**
 * The Attention page's stored pageviews (migration
 * apps/web/supabase/migrations/20261204_attention.sql): public.attention_subjects
 * and public.attention_daily. Written by cli/attention-refresh.ts, read by the
 * website's GET /api/attention. Also the local JSON cache the refresh writes
 * with --json for development without the table.
 */

import type { Subject } from "./subjects.ts";

/** pg.Pool or pg.Client. */
export type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** A subject's daily views from `from` (UTC date), one per day; null where Wikimedia had nothing. */
export type StoredSeries = { from: string; views: (number | null)[] };

/** What the refresh --json mode writes (packages/engine/.cache/attention/daily.json). */
export type LocalCache = { generatedAt: string; series: Record<string, StoredSeries & { title: string }> };

const isMissing = (err: unknown) => (err as { code?: string })?.code === "42P01";

/** Upserts every subject (its list position as `sort`) and marks the ones no longer listed inactive. */
export async function syncSubjects(db: Db, subjects: readonly Subject[]): Promise<void> {
  await db.query(
    `insert into public.attention_subjects (id, title, label, grp, kind, ticker, tickers, wikidata, sector, sort, active, updated_at)
     select x.id, x.title, x.label, x.grp, x.kind, x.ticker, coalesce(array(select jsonb_array_elements_text(x.tickers)), '{}'), x.wikidata, x.sector, x.sort, true, now()
       from jsonb_to_recordset($1::jsonb) as x(id text, title text, label text, grp text, kind text, ticker text, tickers jsonb, wikidata text, sector text, sort int)
     on conflict (id) do update set title = excluded.title, label = excluded.label, grp = excluded.grp, kind = excluded.kind, ticker = excluded.ticker,
       tickers = excluded.tickers, wikidata = excluded.wikidata, sector = excluded.sector, sort = excluded.sort, active = true, updated_at = now()`,
    [JSON.stringify(subjects.map((s, i) => ({ id: s.id, title: s.title, label: s.label, grp: s.group, kind: s.kind, ticker: s.ticker, tickers: s.tickers, wikidata: s.wikidata, sector: s.sector, sort: i })))],
  );
  await db.query(`update public.attention_subjects set active = false, updated_at = now() where active and not (id = any($1::text[]))`, [subjects.map((s) => s.id)]);
}

/** Per stored subject: its title and the last day stored (null when none). */
export async function readState(db: Db): Promise<Map<string, { title: string; last: string | null }>> {
  const res = await db.query(
    `select s.id, s.title, (select max(d.day)::text from public.attention_daily d where d.subject_id = s.id) as last from public.attention_subjects s`,
  );
  return new Map(res.rows.map((r) => [String(r.id), { title: String(r.title), last: r.last ? String(r.last) : null }]));
}

/** Removes a subject's rows (its article changed: the history is fetched again). */
export async function clearSubject(db: Db, id: string): Promise<void> {
  await db.query(`delete from public.attention_daily where subject_id = $1`, [id]);
}

/** Upserts daily rows. */
export async function upsertDaily(db: Db, rows: readonly { id: string; day: string; views: number }[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 5000) {
    const chunk = rows.slice(i, i + 5000);
    await db.query(
      `insert into public.attention_daily (subject_id, day, views)
       select * from unnest($1::text[], $2::date[], $3::int[])
       on conflict (subject_id, day) do update set views = excluded.views`,
      [chunk.map((r) => r.id), chunk.map((r) => r.day), chunk.map((r) => r.views)],
    );
  }
}

/**
 * Every active subject's views from `from` on, as series aligned to `from`
 * (null on days with no row), and the latest stored day. Null when the
 * tables are missing (migration not applied).
 */
export async function readSeries(db: Db, from: string): Promise<{ last: string | null; series: Map<string, (number | null)[]> } | null> {
  try {
    const res = await db.query(
      `select d.subject_id as id, array_agg((d.day - $1::date) order by d.day) as idx, array_agg(d.views order by d.day) as views
         from public.attention_daily d join public.attention_subjects s on s.id = d.subject_id and s.active
        where d.day >= $1::date
        group by d.subject_id`,
      [from],
    );
    let maxIdx = -1;
    for (const r of res.rows) for (const i of r.idx as number[]) if (i > maxIdx) maxIdx = i;
    const series = new Map<string, (number | null)[]>();
    for (const r of res.rows) {
      const arr: (number | null)[] = new Array(maxIdx + 1).fill(null);
      const idx = r.idx as number[];
      const views = r.views as number[];
      idx.forEach((i, k) => (arr[i] = Number(views[k])));
      series.set(String(r.id), arr);
    }
    const last = maxIdx >= 0 ? new Date(Date.parse(`${from}T00:00:00Z`) + maxIdx * 86_400_000).toISOString().slice(0, 10) : null;
    return { last, series };
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

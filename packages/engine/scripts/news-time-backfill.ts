/**
 * One-off backfill of public.news_time_corrections (migration
 * 20261217_news_time_corrections.sql): Finnhub stamps Benzinga articles 4
 * hours before their real publish time (apps/web/lib/news/store.ts
 * BENZINGA_DATETIME_LAG_S). Ingestion corrects new articles from the deploy
 * of that fix on; this records the correction for the Benzinga news stories
 * stored before it. Stored rows are not changed: measurement reads the view
 * public.news_story_times.
 *
 *   pnpm --filter @falcon/engine run news-time-backfill -- --cutoff 2026-12-10T21:00:00Z [--dry-run]
 *
 * --cutoff: the time the ingestion fix went live. A story is corrected when
 * it was stored before the cutoff, or its article (news_items) was fetched
 * before it: the news classification turns fetched articles into stories
 * up to 15 minutes later, so stories stored just after the cutoff can still
 * carry an article fetched by the old code. Idempotent: a story already corrected is
 * left as it is (on conflict do nothing). Run by the "News time backfill"
 * workflow (.github/workflows/news-time-backfill.yml).
 */

import { env } from "../src/env.ts";
import { createPool } from "../src/news/store.ts";

export const TIME_CORRECTION_RULE = "finnhub-benzinga-4h-v1";

/** The insert, parameterized by the cutoff ($1) and the rule ($2). */
export const BACKFILL_SQL = `
  insert into public.news_time_corrections (story_id, stored_at, corrected_at, rule)
  select s.id, s.published_at, s.published_at + interval '4 hours', $2
    from public.news_stories s
   where s.kind = 'news' and s.source = 'Benzinga'
     and (s.ingested_at < $1::timestamptz
          or exists (select 1 from public.news_items i where s.id = 'news:' || i.id::text and i.fetched_at < $1::timestamptz))
  on conflict (story_id) do nothing`;

/** The dry run's count: stories the insert would add. */
export const BACKFILL_COUNT_SQL = `
  select count(*)::int as n from public.news_stories s
   where s.kind = 'news' and s.source = 'Benzinga'
     and (s.ingested_at < $1::timestamptz
          or exists (select 1 from public.news_items i where s.id = 'news:' || i.id::text and i.fetched_at < $1::timestamptz))
     and not exists (select 1 from public.news_time_corrections c where c.story_id = s.id)`;

/** Reads --cutoff (an ISO instant, not in the future, on or after the fix date) and --dry-run. Pure. */
export function backfillArgs(argv: readonly string[], nowMs: number): { cutoff: string; dry: boolean } {
  const i = argv.indexOf("--cutoff");
  const raw = i >= 0 ? argv[i + 1] : undefined;
  const ms = raw && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(raw) ? Date.parse(raw) : NaN;
  if (!Number.isFinite(ms)) throw new Error("--cutoff must be an ISO time with a zone, e.g. 2026-12-10T21:00:00Z (the deploy time of the ingestion fix)");
  if (ms > nowMs) throw new Error("--cutoff is in the future");
  if (ms < Date.parse("2026-12-10T00:00:00Z")) throw new Error("--cutoff is before the ingestion fix (2026-12-10)");
  return { cutoff: new Date(ms).toISOString(), dry: argv.includes("--dry-run") };
}

async function main() {
  const { cutoff, dry } = backfillArgs(process.argv, Date.now());
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const pool = createPool(url, 1);
  try {
    const { rows: ok } = await pool.query<{ ok: boolean }>(`select to_regclass('public.news_time_corrections') is not null as ok`);
    if (!ok[0]?.ok) throw new Error("news_time_corrections is missing: apply migration 20261217_news_time_corrections.sql first");
    const { rows } = await pool.query<{ n: number }>(BACKFILL_COUNT_SQL, [cutoff]);
    console.log(`news-time-backfill: ${rows[0]?.n ?? 0} Benzinga stories ingested before ${cutoff} without a correction${dry ? " (dry run, nothing written)" : ""}`);
    if (dry) return;
    const res = await pool.query(BACKFILL_SQL, [cutoff, TIME_CORRECTION_RULE]);
    const { rows: total } = await pool.query<{ n: number }>(`select count(*)::int as n from public.news_time_corrections where rule = $1`, [TIME_CORRECTION_RULE]);
    console.log(`news-time-backfill: inserted ${res.rowCount ?? 0}; ${total[0]?.n ?? 0} corrections under ${TIME_CORRECTION_RULE} in all`);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

if (process.argv[1] && /news-time-backfill\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

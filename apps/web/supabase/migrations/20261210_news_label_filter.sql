-- News table filters by classification (GET /api/news ?impact= and
-- ?event_type=, apps/web/lib/news/labels.ts labelFilterSql): for every
-- news_items / news_filings row the query looks up its story
-- (news_story_sources primary key) and that story's newest usable label
-- (status ok or prefiltered, newest created_at first). This partial index
-- serves that lookup from the index alone, so filtering walks the whole
-- table in time order without reading news_classifications rows.
--
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
-- The filter works without it (news_classifications_story_idx), only slower.
--
-- Rollback:
--   drop index if exists public.news_classifications_story_latest_idx;

create index if not exists news_classifications_story_latest_idx
  on public.news_classifications (story_id, created_at desc, id desc)
  include (impact, event_type)
  where status in ('ok', 'prefiltered') and impact is not null;

-- Corrected publish times for stored Benzinga news, append-only.
--
-- Finnhub's `datetime` for Benzinga articles is a constant 4 hours before
-- the real publish time (summer and winter alike; measured 2026-12-10, see
-- apps/web/lib/news/store.ts BENZINGA_DATETIME_LAG_S). Ingestion corrects
-- new articles from the deploy of that fix on. Rows stored before it keep
-- their times: news_items and news_stories are not rewritten. This table
-- records the corrected time next to the stored one, so scoring, anchors
-- and reports can read the corrected time where they choose to.
--
--   public.news_time_corrections  one row per corrected story:
--     story_id        news_stories.id ("news:<news_items.id>").
--     stored_at       the story's published_at as stored.
--     corrected_at    stored_at + 4 hours.
--     rule            'finnhub-benzinga-4h-v1'.
--     created_at      when the correction was recorded.
--   public.news_story_times  view: each story's event_at, published_at and
--     measure_at with the correction applied (the earlier of event_at and
--     published_at, as packages/engine/src/news/stories.ts measureAt), and
--     whether it was corrected.
--
-- Read by the engine (packages/engine/src/news/store.ts storyTimesSource,
-- readTimeCorrections): classifier outcome windows, the impact rule's
-- reaction day, claim scoring anchors and the calibration report measure
-- from the corrected times. Server only: RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent. Registered in
-- scripts/migrate.ts (approved 2026-12-10).
--
-- Backfill, once, after the ingestion fix is deployed, with the deploy time
-- as the cutoff (rows ingested after it are already correct):
--   pnpm --filter @falcon/engine run news-time-backfill -- --cutoff <deploy time, ISO with zone> [--dry-run]
-- (the "News time backfill" workflow runs it). It inserts stored_at + 4 hours
-- for Benzinga news stories ingested before the cutoff, on conflict do
-- nothing. A news story's event_at and published_at both come from its first
-- article.
--
-- Rollback (by hand):
--   drop view if exists public.news_story_times;
--   drop table if exists public.news_time_corrections;
--   notify pgrst, 'reload schema';

create table if not exists public.news_time_corrections (
  story_id text primary key,
  stored_at timestamptz not null,
  corrected_at timestamptz not null,
  rule text not null,
  created_at timestamptz not null default now()
);

-- Append-only, like the other news tables (functions from 20261209_news_processing.sql).
drop trigger if exists news_time_corrections_no_update on public.news_time_corrections;
create trigger news_time_corrections_no_update before update on public.news_time_corrections
  for each row execute function public.news_process_no_update();
drop trigger if exists news_time_corrections_no_delete on public.news_time_corrections;
create trigger news_time_corrections_no_delete before delete on public.news_time_corrections
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_time_corrections_no_truncate on public.news_time_corrections;
create trigger news_time_corrections_no_truncate before truncate on public.news_time_corrections
  for each statement execute function public.news_process_no_delete();

alter table public.news_time_corrections enable row level security;
revoke all on public.news_time_corrections from anon, authenticated, public;
grant all on public.news_time_corrections to service_role;

create or replace view public.news_story_times as
select s.id as story_id,
       case when c.story_id is not null and s.event_at_basis = 'published_at' then c.corrected_at else s.event_at end as event_at,
       coalesce(c.corrected_at, s.published_at) as published_at,
       least(case when c.story_id is not null and s.event_at_basis = 'published_at' then c.corrected_at else s.event_at end,
             coalesce(c.corrected_at, s.published_at)) as measure_at,
       c.story_id is not null as corrected
  from public.news_stories s
  left join public.news_time_corrections c on c.story_id = s.id;

revoke all on public.news_story_times from anon, authenticated, public;
grant select on public.news_story_times to service_role;

notify pgrst, 'reload schema';

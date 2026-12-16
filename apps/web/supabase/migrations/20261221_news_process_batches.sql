-- News processing through the Message Batches API (apps/web/lib/news/process/batch.ts),
-- for work that is not urgent: backfills of older stories, and mid impact
-- stories that touch a member's tickers and nobody opened within the hour
-- (high impact stories are processed live by the auto job; a mid impact
-- story opened by a member is processed live on that open). Batches bill
-- every token at half price and usually finish within the hour.
--
-- news_process_batches: one row per story sent (or to be sent) in a batch.
--   queued       waiting for the next run of the news-classify job, which
--                prepares the story (sources, step zero) and submits all
--                queued stories as one batch
--   submitted    in batch batch_id; custom_id names the request in it
--   done         the batch's answer was stored as the story's
--                news_processing attempt (processing_id)
--   superseded   the story was processed another way first (opened by a
--                member, or the same event processed), so the answer is
--                dropped; when the batch had already answered (paid), the
--                answer's cost is kept in discarded_cost_usd and
--                processing_id names the attempt that won (double pay)
--   failed       the request errored or expired, or the story's material
--                changed before the answer came back (error says which)
-- prompt_sha is the SHA-256 of the user message sent, and replay holds the
-- small step zero answers made while preparing it (the primary company
-- picker and the origin check), so the stored analysis is built from the
-- same material the batch was asked about.
--
-- At most one queued or submitted row per story (partial unique index).
-- Service role only, like news_processing.
--
-- Double pay per month (discarded batch answers):
--   select date_trunc('month', finished_at) as month, count(*) as stories,
--          sum(discarded_cost_usd) as usd
--     from public.news_process_batches
--    where status = 'superseded' and discarded_cost_usd is not null
--    group by 1 order by 1 desc;
--
-- Registered in packages/engine/scripts/migrate.ts (applied by the
-- workflows). The batch step tolerates a missing table (it does nothing)
-- until it is applied.

create table if not exists public.news_process_batches (
  id bigint generated always as identity primary key,
  story_id text not null,
  source_key text not null,
  reason text not null check (reason in ('holdings', 'backfill')),
  status text not null default 'queued' check (status in ('queued', 'submitted', 'done', 'superseded', 'failed')),
  batch_id text,
  custom_id text,
  prompt_sha text,
  replay jsonb,
  processing_id bigint references public.news_processing (id),
  error text,
  discarded_cost_usd double precision,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  finished_at timestamptz
);

alter table public.news_process_batches add column if not exists discarded_cost_usd double precision;

create unique index if not exists news_process_batches_live_story_idx
  on public.news_process_batches (story_id) where status in ('queued', 'submitted');
create index if not exists news_process_batches_batch_idx
  on public.news_process_batches (batch_id) where status = 'submitted';

alter table public.news_process_batches enable row level security;
revoke all on public.news_process_batches from anon, authenticated, public;
grant all on public.news_process_batches to service_role;

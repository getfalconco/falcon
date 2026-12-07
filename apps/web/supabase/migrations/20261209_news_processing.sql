-- News processing v1 (apps/web/lib/news/process, POST /api/news/process): a
-- member clicks "Process" on a news row in the Database workspace and Falcon
-- runs a deep analysis of that story once: the primary source read in full
-- (an article, or a filing with its exhibits and the company's other filings
-- of the same day), the key numbers checked against the source text, the
-- surprise against consensus and prior guidance, the companies affected
-- (graph links with their measured history, candidate links), the market's
-- move so far, testable claims and the catalysts to watch.
--
-- news_processing: one row per attempt. A story is processed at most once:
-- the partial unique index allows one live attempt (pending, running or
-- done) per story_id, and the API claims it with INSERT ... ON CONFLICT DO
-- NOTHING, so two clicks or two accounts can never start two runs; the
-- second caller reads the first one's row and polls it. A failed attempt is
-- kept as it is (never edited) and a retry inserts a new attempt row
-- (attempt + 1). story_id is the news_stories id of the row's story, or
-- "news:<id>" / "filing:<id>" for a row no story holds yet (the id the
-- classifier would give it); source_key names the row that was clicked.
--   status     pending (claimed, not started), running (a worker took it),
--              done (result stored), failed (error stored)
--   result     the whole analysis (lib/news/process/types.ts ProcessResult)
--   cost_usd   model spend of the attempt; timings per step in ms
-- Allowed updates: pending -> running | failed, running -> done | failed,
-- each once (a trigger refuses anything else). A done or failed row is never
-- updated again; story_id, attempt, source_key and created_at never change.
--
-- trigger: manual (a member's click) or auto (the news-classify job processes
-- every newly classified mid or high impact story after the cutover in
-- apps/web/lib/news/process/auto.ts; never older ones). Auto attempts have
-- their own daily spending cap; manual clicks keep theirs.
--
-- news_claims: the testable claims and hypotheses of a done attempt, one row
-- per ticker, written with the done row. kind 'claim' for a graph link with
-- a measured history (n >= 10 past events), 'hypothesis' otherwise. The
-- window starts at the first NYSE open after created_at (the claim is
-- made at processing time, so the move already seen never counts) and is
-- window_sessions long; the outcome is the stock's return minus its SPDR
-- sector ETF's (news classification's measure code). Never updated.
--
-- news_claim_outcomes: the scored outcome of a claim, written once when its
-- window has closed (engine CLI news-process-score, run by the news-classify
-- workflow every 15 minutes). hit: the abnormal return's sign matches the
-- claimed direction. Never updated.
--
-- Deletes and truncates are refused on all three tables unless the same
-- transaction opts in first (a deliberate cleanup of a bad test run):
--
--   begin;
--   set local falcon.allow_news_process_delete = 'on';
--   delete from public.news_claims where ...;
--   commit;
--
-- Server only: reached with DATABASE_URL; no API role can read or write.
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback (run by hand if needed; the opt-in is needed to drop rows first):
--   drop table if exists public.news_claim_outcomes;
--   drop table if exists public.news_claims;
--   drop table if exists public.news_processing;
--   drop function if exists public.news_processing_guard();
--   drop function if exists public.news_process_no_update();
--   drop function if exists public.news_process_no_delete();
--   notify pgrst, 'reload schema';

create table if not exists public.news_processing (
  id bigint generated always as identity primary key,
  story_id text not null,
  source_key text not null,
  attempt smallint not null default 1,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  requested_by uuid,
  -- manual: a member's click (or the dev preview); auto: the news-classify job, for mid and high impact stories.
  trigger text not null default 'manual' check (trigger in ('manual', 'auto')),
  model text not null,
  prompt_version text not null,
  result jsonb,
  error text,
  cost_usd double precision not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  timings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create index if not exists news_processing_trigger_idx on public.news_processing (trigger, created_at desc);
create unique index if not exists news_processing_live_story_idx on public.news_processing (story_id) where status <> 'failed';
create unique index if not exists news_processing_attempt_idx on public.news_processing (story_id, attempt);
create index if not exists news_processing_source_idx on public.news_processing (source_key);
create index if not exists news_processing_created_idx on public.news_processing (created_at desc);

create table if not exists public.news_claims (
  id bigint generated always as identity primary key,
  processing_id bigint not null references public.news_processing (id),
  story_id text not null,
  ticker text not null,
  kind text not null check (kind in ('claim', 'hypothesis')),
  link text not null check (link in ('primary', 'graph', 'related', 'candidate')),
  role text not null,
  direction text not null check (direction in ('positive', 'negative')),
  window_sessions smallint not null check (window_sessions between 1 and 20),
  starts_after timestamptz not null,
  etf text not null,
  link_n integer,
  link_hits integer,
  link_method text,
  statement text not null,
  created_at timestamptz not null default now(),
  unique (processing_id, ticker)
);

create index if not exists news_claims_story_idx on public.news_claims (story_id);

create table if not exists public.news_claim_outcomes (
  claim_id bigint primary key references public.news_claims (id),
  entry_date date,
  exit_date date,
  stock_return double precision,
  etf_return double precision,
  abnormal_return double precision,
  hit boolean,
  status text not null check (status in ('ok', 'no_prices', 'missing_price', 'listing_cut', 'no_etf_prices')),
  price_source text not null,
  created_at timestamptz not null default now()
);

create or replace function public.news_processing_guard() returns trigger
  language plpgsql as $$
begin
  if new.story_id is distinct from old.story_id or new.attempt is distinct from old.attempt
     or new.source_key is distinct from old.source_key or new.created_at is distinct from old.created_at
     or new.trigger is distinct from old.trigger then
    raise exception 'news_processing: story_id, attempt, source_key, trigger and created_at never change';
  end if;
  if old.status = 'pending' and new.status in ('running', 'failed') then return new; end if;
  if old.status = 'running' and new.status in ('done', 'failed') then return new; end if;
  raise exception 'news_processing is immutable once processed: % -> % refused (a failed attempt is retried as a new row)', old.status, new.status;
end $$;

create or replace function public.news_process_no_update() returns trigger
  language plpgsql as $$
begin
  raise exception '% is append-only (news processing research data): UPDATE refused.', tg_table_name;
end $$;

create or replace function public.news_process_no_delete() returns trigger
  language plpgsql as $$
begin
  if coalesce(current_setting('falcon.allow_news_process_delete', true), '') = 'on' then
    return case when tg_level = 'ROW' then old else null end;
  end if;
  raise exception '% is kept forever (news processing research data): % refused. To remove rows on purpose, run "set local falcon.allow_news_process_delete = ''on''" in the same transaction first.', tg_table_name, tg_op;
end $$;

drop trigger if exists news_processing_guard on public.news_processing;
create trigger news_processing_guard before update on public.news_processing
  for each row execute function public.news_processing_guard();
drop trigger if exists news_claims_no_update on public.news_claims;
create trigger news_claims_no_update before update on public.news_claims
  for each row execute function public.news_process_no_update();
drop trigger if exists news_claim_outcomes_no_update on public.news_claim_outcomes;
create trigger news_claim_outcomes_no_update before update on public.news_claim_outcomes
  for each row execute function public.news_process_no_update();

drop trigger if exists news_processing_no_delete on public.news_processing;
create trigger news_processing_no_delete before delete on public.news_processing
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_processing_no_truncate on public.news_processing;
create trigger news_processing_no_truncate before truncate on public.news_processing
  for each statement execute function public.news_process_no_delete();
drop trigger if exists news_claims_no_delete on public.news_claims;
create trigger news_claims_no_delete before delete on public.news_claims
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_claims_no_truncate on public.news_claims;
create trigger news_claims_no_truncate before truncate on public.news_claims
  for each statement execute function public.news_process_no_delete();
drop trigger if exists news_claim_outcomes_no_delete on public.news_claim_outcomes;
create trigger news_claim_outcomes_no_delete before delete on public.news_claim_outcomes
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_claim_outcomes_no_truncate on public.news_claim_outcomes;
create trigger news_claim_outcomes_no_truncate before truncate on public.news_claim_outcomes
  for each statement execute function public.news_process_no_delete();

alter table public.news_processing enable row level security;
alter table public.news_claims enable row level security;
alter table public.news_claim_outcomes enable row level security;
revoke all on public.news_processing from anon, authenticated, public;
revoke all on public.news_claims from anon, authenticated, public;
revoke all on public.news_claim_outcomes from anon, authenticated, public;
grant all on public.news_processing to service_role;
grant all on public.news_claims to service_role;
grant all on public.news_claim_outcomes to service_role;

notify pgrst, 'reload schema';

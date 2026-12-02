-- News classification v1 (packages/engine/src/news, CLI src/cli/news-classify.ts):
-- every news article (public.news_items) and SEC filing (public.news_filings)
-- grouped into stories, each story labeled by Claude Haiku with impact, event
-- type and affected companies, and every label measured against what prices
-- did (abnormal return vs the ticker's SPDR sector ETF). Labels are research
-- data and are never edited.
--
-- news_stories: one row per story. The same story from several sources
-- (exact or near-duplicate headlines, same kind, close in time) is one row;
-- every source row is linked in news_story_sources. A story keeps its own
-- copy of the text it was classified on (headline, body), because
-- news_items is pruned after 14 days and its headline can be overwritten by
-- a later fetch. Three timestamps:
--   event_at      when the underlying event happened: the EDGAR acceptance
--                 time for a filing, else the best estimate (v1: the
--                 publisher's time, event_at_basis says which)
--   published_at  the publisher's timestamp (earliest source)
--   ingested_at   when this row was stored
-- Measurement starts at the first session open after
-- least(event_at, published_at) (measure_at).
-- prefilter names the rule that labeled the story without a model call
-- (a clickbait group from apps/web/lib/news/relevance.ts clickbaitRule), or
-- is null.
--
-- news_story_sources: story <- source row links (news_items or news_filings
-- id), with how the row joined the story (first, exact, near) and the
-- headline similarity.
--
-- news_classifications: one row per (story, model, prompt_version). Never
-- updated or deleted: a new prompt or model writes a new row under a new
-- prompt_version. status: ok (validated label), prefiltered (impact none by
-- rule, no model call), failed (invalid twice, refused or errored; label
-- columns null). affected is [{ticker, role, direction, channel}] after
-- tickers outside the universe or outside the story's text and graph
-- context were dropped (dropped_tickers keeps them, with the reason).
--
-- news_classify_runs: one row per run of the classify job (command live, the
-- scheduled job; day, the one-off labeling of one New York day's stories),
-- written at the start and updated at the end. The live job reads it for
-- its cursor (rows fetched since the last finished live run) and its daily
-- cap (live spend in the trailing 24 hours, from the classifications each
-- live run wrote); a day run counts as done once a finished run of that
-- day left nothing to classify. news_classifications.run_id names the run
-- that wrote a label (null for local runs that keep no log).
--
-- news_outcomes: abnormal return per affected ticker and window, computed
-- in code from prices (no model output is used): stock buy-and-hold from
-- the entry session's open to the exit session's close (prices_daily,
-- split-adjusted with prices_splits, prices_listings cuts honored) minus the
-- same for the sector ETF (Yahoo daily bars, split-adjusted only). Window
-- 1 = the entry session alone, 5 = entry through the 5th session. Rows are
-- written once, when the window is complete.
--
-- Immutability: triggers refuse UPDATE on all four tables and DELETE and
-- TRUNCATE on news_stories, news_story_sources and news_classifications.
-- A deliberate one-off cleanup of a bad test run can delete in a
-- transaction that opts in first (updates are never allowed):
--
--   begin;
--   set local falcon.allow_news_label_delete = 'on';
--   delete from public.news_classifications where ...;
--   commit;
--
-- Server only: reached with DATABASE_URL; no API role can read or write.
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback (run by hand if needed; the opt-in is needed to drop rows first):
--   drop table if exists public.news_outcomes;
--   drop table if exists public.news_classifications;
--   drop table if exists public.news_classify_runs;
--   drop table if exists public.news_story_sources;
--   drop table if exists public.news_stories;
--   drop function if exists public.news_label_no_update();
--   drop function if exists public.news_label_no_delete();
--   notify pgrst, 'reload schema';

create table if not exists public.news_stories (
  id text primary key,
  kind text not null check (kind in ('news', 'filing')),
  headline text not null,
  body text not null default '',
  source text not null default '',
  url text not null default '',
  form text not null default '',
  items text[] not null default '{}',
  symbols text[] not null default '{}',
  primary_ticker text,
  event_at timestamptz not null,
  event_at_basis text not null check (event_at_basis in ('sec_acceptance', 'sec_feed', 'published_at')),
  published_at timestamptz not null,
  ingested_at timestamptz not null default now(),
  measure_at timestamptz generated always as (least(event_at, published_at)) stored,
  prefilter text,
  text_sha256 text not null
);

create index if not exists news_stories_published_at_idx on public.news_stories (published_at desc);
create index if not exists news_stories_symbols_idx on public.news_stories using gin (symbols);

create table if not exists public.news_story_sources (
  source_table text not null check (source_table in ('news_items', 'news_filings')),
  source_id bigint not null,
  story_id text not null references public.news_stories (id),
  match text not null check (match in ('first', 'exact', 'near')),
  similarity real,
  headline text not null default '',
  publisher text not null default '',
  published_at timestamptz not null,
  linked_at timestamptz not null default now(),
  primary key (source_table, source_id)
);

create index if not exists news_story_sources_story_idx on public.news_story_sources (story_id);

create table if not exists public.news_classify_runs (
  id bigint generated always as identity primary key,
  command text not null check (command in ('live', 'day')),
  day date,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  stories integer not null default 0,
  classified integer not null default 0,
  remaining integer,
  cost_usd double precision not null default 0,
  stopped text
);

create index if not exists news_classify_runs_command_idx on public.news_classify_runs (command, started_at desc);

create table if not exists public.news_classifications (
  id bigint generated always as identity primary key,
  story_id text not null references public.news_stories (id),
  model text not null,
  prompt_version text not null,
  status text not null check (status in ('ok', 'prefiltered', 'failed')),
  impact text check (impact in ('high', 'mid', 'low', 'none')),
  event_type text,
  affected jsonb not null default '[]',
  summary text,
  confidence text check (confidence in ('high', 'medium', 'low')),
  dropped_tickers jsonb not null default '[]',
  attempts smallint not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd double precision not null default 0,
  batch_id text,
  run_id bigint references public.news_classify_runs (id),
  error text,
  created_at timestamptz not null default now(),
  unique (story_id, model, prompt_version)
);

alter table public.news_classifications add column if not exists run_id bigint references public.news_classify_runs (id);
create index if not exists news_classifications_run_idx on public.news_classifications (run_id);

create index if not exists news_classifications_story_idx on public.news_classifications (story_id);
create index if not exists news_classifications_impact_idx on public.news_classifications (prompt_version, impact);

create table if not exists public.news_outcomes (
  classification_id bigint not null references public.news_classifications (id),
  story_id text not null references public.news_stories (id),
  ticker text not null,
  role text not null,
  direction text not null,
  window_sessions smallint not null check (window_sessions in (1, 5)),
  measure_at timestamptz not null,
  entry_date date,
  exit_date date,
  etf text not null,
  stock_return double precision,
  etf_return double precision,
  abnormal_return double precision,
  status text not null check (status in ('ok', 'no_prices', 'missing_price', 'listing_cut', 'no_etf_prices')),
  price_source text not null,
  created_at timestamptz not null default now(),
  primary key (classification_id, ticker, window_sessions)
);

create index if not exists news_outcomes_story_idx on public.news_outcomes (story_id);

create or replace function public.news_label_no_update() returns trigger
  language plpgsql as $$
begin
  raise exception '% is append-only (news classification research data): UPDATE refused. Write a new row under a new prompt_version instead.', tg_table_name;
end $$;

create or replace function public.news_label_no_delete() returns trigger
  language plpgsql as $$
begin
  if coalesce(current_setting('falcon.allow_news_label_delete', true), '') = 'on' then
    return case when tg_level = 'ROW' then old else null end;
  end if;
  raise exception '% is kept forever (news classification research data): % refused. To remove rows on purpose, run "set local falcon.allow_news_label_delete = ''on''" in the same transaction first.', tg_table_name, tg_op;
end $$;

drop trigger if exists news_stories_no_update on public.news_stories;
create trigger news_stories_no_update before update on public.news_stories
  for each row execute function public.news_label_no_update();
drop trigger if exists news_story_sources_no_update on public.news_story_sources;
create trigger news_story_sources_no_update before update on public.news_story_sources
  for each row execute function public.news_label_no_update();
drop trigger if exists news_classifications_no_update on public.news_classifications;
create trigger news_classifications_no_update before update on public.news_classifications
  for each row execute function public.news_label_no_update();
drop trigger if exists news_outcomes_no_update on public.news_outcomes;
create trigger news_outcomes_no_update before update on public.news_outcomes
  for each row execute function public.news_label_no_update();

drop trigger if exists news_stories_no_delete on public.news_stories;
create trigger news_stories_no_delete before delete on public.news_stories
  for each row execute function public.news_label_no_delete();
drop trigger if exists news_stories_no_truncate on public.news_stories;
create trigger news_stories_no_truncate before truncate on public.news_stories
  for each statement execute function public.news_label_no_delete();
drop trigger if exists news_story_sources_no_delete on public.news_story_sources;
create trigger news_story_sources_no_delete before delete on public.news_story_sources
  for each row execute function public.news_label_no_delete();
drop trigger if exists news_story_sources_no_truncate on public.news_story_sources;
create trigger news_story_sources_no_truncate before truncate on public.news_story_sources
  for each statement execute function public.news_label_no_delete();
drop trigger if exists news_classifications_no_delete on public.news_classifications;
create trigger news_classifications_no_delete before delete on public.news_classifications
  for each row execute function public.news_label_no_delete();
drop trigger if exists news_classifications_no_truncate on public.news_classifications;
create trigger news_classifications_no_truncate before truncate on public.news_classifications
  for each statement execute function public.news_label_no_delete();

alter table public.news_stories enable row level security;
alter table public.news_story_sources enable row level security;
alter table public.news_classifications enable row level security;
alter table public.news_outcomes enable row level security;
alter table public.news_classify_runs enable row level security;
revoke all on public.news_stories from anon, authenticated, public;
revoke all on public.news_story_sources from anon, authenticated, public;
revoke all on public.news_classifications from anon, authenticated, public;
revoke all on public.news_outcomes from anon, authenticated, public;
revoke all on public.news_classify_runs from anon, authenticated, public;
grant all on public.news_stories to service_role;
grant all on public.news_story_sources to service_role;
grant all on public.news_classifications to service_role;
grant all on public.news_outcomes to service_role;
grant all on public.news_classify_runs to service_role;

notify pgrst, 'reload schema';

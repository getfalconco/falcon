-- News processing link learning v1: every scored claim or hypothesis that
-- came from a graph link (news_claims.link = 'graph') adds one row to that
-- link's history, and news_link_stats(as_of) gives each link's record as it
-- stood at a moment (point in time). Written by the engine CLI news-score
-- (packages/engine/src/cli/news-score.ts, src/news/link-learning.ts); read by
-- Process (apps/web/lib/news/process/run.ts, the "links" step) and Falcon AI
-- (the falcon_graph tool). No model call.
--
-- link_id   "<PRIMARY>><TICKER>:<relation>" (dotted tickers, relation as the
--           primary sees the linked company: supplier, customer, competitor,
--           partner), the directed link a story at PRIMARY uses.
-- event_key "<PRIMARY>|<window_start>": one independent event per link. A
--           score joins its link's history only when its window does not
--           overlap one already there (several stories about one event give
--           one row: the first processed).
-- Only rows scored 'ok' are added; hit and abnormal_return are the claim's own
-- (sign of the abnormal return vs the claimed direction).
--
-- news_link_stats(as_of, primary): per link, from the rows scored before
-- as_of whose score was not corrected before as_of: n, hits, hit rate,
-- Wilson 95% lower bound (news_wilson_lower, z = 1.96), mean abnormal return,
-- mean aligned return (abnormal times the claimed sign), status 'measured'
-- at n >= 10.
--
-- Immutable (the 20261209 guards). Server only; service_role reads the
-- function through the API (Falcon AI).
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback (by hand; the delete opt-in of 20261209 is needed to drop rows first):
--   drop function if exists public.news_link_stats(timestamptz, text);
--   drop function if exists public.news_wilson_lower(integer, integer, double precision);
--   drop table if exists public.news_link_history;

create table if not exists public.news_link_history (
  id bigint generated always as identity primary key,
  link_id text not null,
  primary_ticker text not null,
  ticker text not null,
  relation text not null check (relation in ('supplier', 'customer', 'competitor', 'partner')),
  role text not null,
  event_key text not null,
  story_id text not null,
  claim_id bigint not null references public.news_claims (id),
  score_id bigint not null references public.news_claim_scores (id),
  claim_kind text not null check (claim_kind in ('claim', 'hypothesis')),
  event_type text,
  impact text,
  direction text not null check (direction in ('positive', 'negative')),
  window_start date not null,
  window_end date not null,
  abnormal_return double precision not null,
  hit boolean not null,
  scored_at timestamptz not null,
  method_version text not null,
  created_at timestamptz not null default now(),
  unique (link_id, event_key, score_id)
);

create index if not exists news_link_history_primary_idx on public.news_link_history (primary_ticker, scored_at);
create index if not exists news_link_history_link_idx on public.news_link_history (link_id, window_start);

drop trigger if exists news_link_history_no_update on public.news_link_history;
create trigger news_link_history_no_update before update on public.news_link_history
  for each row execute function public.news_process_no_update();
drop trigger if exists news_link_history_no_delete on public.news_link_history;
create trigger news_link_history_no_delete before delete on public.news_link_history
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_link_history_no_truncate on public.news_link_history;
create trigger news_link_history_no_truncate before truncate on public.news_link_history
  for each statement execute function public.news_process_no_delete();

-- Wilson score interval lower bound for k successes of n (z = 1.96: 95%). Null when n is 0.
create or replace function public.news_wilson_lower(k integer, n integer, z double precision default 1.96)
  returns double precision language sql immutable as $$
  select case when n is null or n <= 0 then null else
    greatest(0::float8,
      ((k::float8 / n) + z * z / (2.0 * n)
       - z * sqrt(greatest(0::float8, (k::float8 / n) * (1 - k::float8 / n) / n + z * z / (4.0 * n * n))))
      / (1 + z * z / n))
  end
$$;

create or replace function public.news_link_stats(as_of timestamptz, p_primary text default null)
  returns table (
    link_id text, primary_ticker text, ticker text, relation text,
    n integer, hits integer, hit_rate double precision, wilson_lower double precision,
    mean_abnormal double precision, mean_aligned double precision,
    status text, first_window date, last_window date
  )
  language sql stable as $$
  with live as (
    select h.* from public.news_link_history h
     where h.scored_at < as_of
       and (p_primary is null or h.primary_ticker = p_primary)
       and not exists (select 1 from public.news_claim_scores x where x.supersedes_id = h.score_id and x.scored_at < as_of)
  ), one as (
    select distinct on (l.link_id, l.event_key) l.* from live l order by l.link_id, l.event_key, l.scored_at desc, l.id desc
  )
  select o.link_id, min(o.primary_ticker), min(o.ticker), min(o.relation),
         count(*)::int, (count(*) filter (where o.hit))::int,
         avg(case when o.hit then 1.0 else 0.0 end)::float8,
         public.news_wilson_lower((count(*) filter (where o.hit))::int, count(*)::int),
         avg(o.abnormal_return)::float8,
         avg(o.abnormal_return * case when o.direction = 'positive' then 1 else -1 end)::float8,
         case when count(*) >= 10 then 'measured' else 'unmeasured' end,
         min(o.window_start), max(o.window_start)
    from one o group by o.link_id
$$;

alter table public.news_link_history enable row level security;
revoke all on public.news_link_history from anon, authenticated, public;
grant all on public.news_link_history to service_role;
revoke all on function public.news_link_stats(timestamptz, text) from anon, authenticated, public;
grant execute on function public.news_link_stats(timestamptz, text) to service_role;
grant execute on function public.news_wilson_lower(integer, integer, double precision) to service_role;

notify pgrst, 'reload schema';

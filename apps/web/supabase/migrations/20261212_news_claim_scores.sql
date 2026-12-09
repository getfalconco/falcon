-- News processing scores v1: the scored outcome of each claim and hypothesis
-- in public.news_claims (20261209_news_processing.sql), written by the
-- engine CLI news-score (packages/engine/src/cli/news-score.ts, run once per
-- trading day after the close by .github/workflows/news-score.yml). No model
-- call: every number here is arithmetic on stored prices.
--
-- Replaces public.news_claim_outcomes (kept as it is, never read again: its
-- primary key allowed no correction row, and a transient price or ETF fetch
-- failure would have been stored there for good).
--
-- Method (packages/engine/src/news/claim-score.ts, method_version):
--   window   window_sessions NYSE sessions from the first regular open
--            strictly after the anchor: the processing time (anchor
--            'processing'), or, for a story processed more than 24 hours
--            after its event, the original event time ('original_event');
--            an unknown original time is status original_time_unknown.
--   returns  buy-and-hold from the entry session's open to the exit
--            session's close, prices_daily (Databento EQUS.SUMMARY, the
--            stock and its SPDR sector ETF alike), unadjusted: a split of
--            the stock or the ETF inside the window excludes the row
--            (split_in_window) instead of adjusting it.
--   hit      the abnormal return (stock minus ETF) has the claimed sign; an
--            abnormal return of exactly zero is a miss.
--   status   ok; no_prices (the ticker is not in prices_daily at all);
--            missing_price (no bar on the entry session: listed later);
--            halted (sessions inside the window with no bar while the
--            market has bars, the stock trading again later); delisted (no
--            bar from a session inside the window to the latest date);
--            listing_cut (the window starts before the ticker's current
--            listing, prices_listings); split_in_window; no_etf_prices;
--            original_time_unknown. Missing bars are written only after
--            3 more sessions have closed (a late bar is retried, not frozen).
--
-- Immutable: a row is never updated or deleted. A correction is a new row
-- whose supersedes_id names the row it corrects (same claim); the current
-- score of a claim is the row no other row supersedes
-- (news_claim_scores_current).
--
-- Server only: reached with DATABASE_URL; no API role can read or write.
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback (by hand; the delete opt-in of 20261209 is needed to drop rows first):
--   drop view if exists public.news_claim_scores_current;
--   drop table if exists public.news_claim_scores;
--   drop function if exists public.news_claim_scores_check();

create table if not exists public.news_claim_scores (
  id bigint generated always as identity primary key,
  claim_id bigint not null references public.news_claims (id),
  supersedes_id bigint references public.news_claim_scores (id),
  ticker text not null,
  etf text not null,
  direction text not null check (direction in ('positive', 'negative')),
  anchor text not null check (anchor in ('processing', 'original_event', 'unknown')),
  anchor_at timestamptz,
  window_sessions smallint not null check (window_sessions between 1 and 20),
  window_start date,
  window_end date,
  stock_return double precision,
  etf_return double precision,
  abnormal_return double precision,
  hit boolean,
  status text not null check (status in ('ok', 'no_prices', 'missing_price', 'halted', 'delisted', 'listing_cut', 'split_in_window', 'no_etf_prices', 'original_time_unknown')),
  reason text,
  price_source text not null,
  method_version text not null,
  scored_at timestamptz not null default now(),
  check ((status = 'ok') = (hit is not null and abnormal_return is not null and stock_return is not null and etf_return is not null)),
  check (status <> 'ok' or (window_start is not null and window_end is not null and window_start <= window_end))
);

-- One first score per claim; a row is corrected at most once (a straight chain).
create unique index if not exists news_claim_scores_first_idx on public.news_claim_scores (claim_id) where supersedes_id is null;
create unique index if not exists news_claim_scores_supersedes_idx on public.news_claim_scores (supersedes_id) where supersedes_id is not null;
create index if not exists news_claim_scores_claim_idx on public.news_claim_scores (claim_id, scored_at);

-- A correction must name a row of the same claim.
create or replace function public.news_claim_scores_check() returns trigger
  language plpgsql as $$
begin
  if new.supersedes_id is not null and not exists (
    select 1 from public.news_claim_scores o where o.id = new.supersedes_id and o.claim_id = new.claim_id
  ) then
    raise exception 'news_claim_scores: a correction must supersede a score of the same claim';
  end if;
  return new;
end $$;

drop trigger if exists news_claim_scores_check on public.news_claim_scores;
create trigger news_claim_scores_check before insert on public.news_claim_scores
  for each row execute function public.news_claim_scores_check();
drop trigger if exists news_claim_scores_no_update on public.news_claim_scores;
create trigger news_claim_scores_no_update before update on public.news_claim_scores
  for each row execute function public.news_process_no_update();
drop trigger if exists news_claim_scores_no_delete on public.news_claim_scores;
create trigger news_claim_scores_no_delete before delete on public.news_claim_scores
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_claim_scores_no_truncate on public.news_claim_scores;
create trigger news_claim_scores_no_truncate before truncate on public.news_claim_scores
  for each statement execute function public.news_process_no_delete();

create or replace view public.news_claim_scores_current as
  select s.* from public.news_claim_scores s
   where not exists (select 1 from public.news_claim_scores x where x.supersedes_id = s.id);

alter table public.news_claim_scores enable row level security;
revoke all on public.news_claim_scores from anon, authenticated, public;
revoke all on public.news_claim_scores_current from anon, authenticated, public;
grant all on public.news_claim_scores to service_role;
grant select on public.news_claim_scores_current to service_role;

notify pgrst, 'reload schema';

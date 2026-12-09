-- News processing candidate links v1: companies a processed story affects
-- that are NOT links in Falcon's filing graph, kept with the story and the
-- reason, and the promotions of such pairs into the graph. Written by the
-- engine CLI news-score (packages/engine/src/cli/news-score.ts,
-- src/news/link-learning.ts promotionDecision). No model call decides a
-- promotion: the rule is code.
--
-- news_candidate_links: one row per (processing attempt, ticker) for every
-- claim or hypothesis with link 'candidate' (named in the story's text) or
-- 'related' (an industry peer or Falcon's curated value-chain neighbour,
-- related.ts) and a clear direction. pair_key "<PRIMARY>><TICKER>".
--
-- news_link_promotions: a pair is promoted (rule_version promote-v1) when
--   - at least 3 independent events name it (stories whose scoring windows
--     do not overlap; several stories about one event count once),
--   - every one of them has the same role, and that role is a graph relation
--     (supplier, customer, competitor or partner),
--   - at least 3 of those events are scored 'ok' and every scored one is a
--     hit (the outcomes are directionally consistent).
-- Process reads promotions made before a story's processing time as graph
-- links (basis 'promoted'). Nothing is ever deleted; a promotion is a log row.
--
-- Immutable (the 20261209 guards). Server only.
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback (by hand; the delete opt-in of 20261209 is needed to drop rows first):
--   drop table if exists public.news_link_promotions;
--   drop table if exists public.news_candidate_links;

create table if not exists public.news_candidate_links (
  id bigint generated always as identity primary key,
  pair_key text not null,
  primary_ticker text not null,
  ticker text not null,
  source text not null check (source in ('candidate', 'related')),
  role text not null,
  direction text not null check (direction in ('positive', 'negative')),
  reason text,
  evidence_quote text,
  evidence_found boolean,
  related_label text,
  story_id text not null,
  processing_id bigint not null references public.news_processing (id),
  claim_id bigint references public.news_claims (id),
  headline text,
  event_type text,
  processed_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (processing_id, ticker)
);

create index if not exists news_candidate_links_pair_idx on public.news_candidate_links (pair_key);

create table if not exists public.news_link_promotions (
  id bigint generated always as identity primary key,
  pair_key text not null,
  primary_ticker text not null,
  ticker text not null,
  relation text not null check (relation in ('supplier', 'customer', 'competitor', 'partner')),
  independent_events integer not null,
  scored_events integer not null,
  hits integer not null,
  rule_version text not null,
  detail jsonb not null,
  promoted_at timestamptz not null default now(),
  unique (pair_key, rule_version)
);

drop trigger if exists news_candidate_links_no_update on public.news_candidate_links;
create trigger news_candidate_links_no_update before update on public.news_candidate_links
  for each row execute function public.news_process_no_update();
drop trigger if exists news_candidate_links_no_delete on public.news_candidate_links;
create trigger news_candidate_links_no_delete before delete on public.news_candidate_links
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_candidate_links_no_truncate on public.news_candidate_links;
create trigger news_candidate_links_no_truncate before truncate on public.news_candidate_links
  for each statement execute function public.news_process_no_delete();
drop trigger if exists news_link_promotions_no_update on public.news_link_promotions;
create trigger news_link_promotions_no_update before update on public.news_link_promotions
  for each row execute function public.news_process_no_update();
drop trigger if exists news_link_promotions_no_delete on public.news_link_promotions;
create trigger news_link_promotions_no_delete before delete on public.news_link_promotions
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_link_promotions_no_truncate on public.news_link_promotions;
create trigger news_link_promotions_no_truncate before truncate on public.news_link_promotions
  for each statement execute function public.news_process_no_delete();

alter table public.news_candidate_links enable row level security;
alter table public.news_link_promotions enable row level security;
revoke all on public.news_candidate_links from anon, authenticated, public;
revoke all on public.news_link_promotions from anon, authenticated, public;
grant all on public.news_candidate_links to service_role;
grant all on public.news_link_promotions to service_role;

notify pgrst, 'reload schema';

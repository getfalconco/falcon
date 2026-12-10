-- News candidate link hygiene v1 (rule issuer-v1, packages/engine/src/news/issuer.ts):
-- a log of flags on rows of public.news_candidate_links, which is immutable
-- (no update, no delete), so a row is soft-removed by a flag, never edited.
--
--   same_issuer         the two tickers are securities of one issuer (one SEC
--                       CIK such as WLY and WLYB, share classes, an ADR and
--                       its ordinary shares). action 'removed': the row is
--                       out of the candidate queue, promotions and reports.
--   corporate_relation  a parent and its spin-off or managed affiliate (FDX
--                       and FDXF). action 'not_promotable': the row stays as
--                       evidence but the pair never joins the ripple graph.
--
-- Written by the engine CLI news-score (src/cli/news-score.ts), which flags
-- the rows already stored on its first run after this migration and every
-- new corporate-relation row after that (same-issuer pairs are no longer
-- written at all). news_candidate_links_active is the queue without the
-- removed rows. No model decides a flag: the rule is code.
--
-- Append-only (the 20261209 guards). Server only. Additive and idempotent.
--
-- Rollback (by hand; the delete opt-in of 20261209 is needed to drop rows first):
--   drop view if exists public.news_candidate_links_active;
--   drop table if exists public.news_candidate_link_flags;

create table if not exists public.news_candidate_link_flags (
  id bigint generated always as identity primary key,
  candidate_id bigint not null references public.news_candidate_links (id),
  pair_key text not null,
  flag text not null check (flag in ('same_issuer', 'corporate_relation')),
  action text not null check (action in ('removed', 'not_promotable')),
  reason text not null,
  rule_version text not null,
  created_at timestamptz not null default now(),
  unique (candidate_id, flag, rule_version)
);

create index if not exists news_candidate_link_flags_pair_idx on public.news_candidate_link_flags (pair_key);

create or replace view public.news_candidate_links_active as
  select l.* from public.news_candidate_links l
   where not exists (select 1 from public.news_candidate_link_flags f where f.candidate_id = l.id and f.action = 'removed');

drop trigger if exists news_candidate_link_flags_no_update on public.news_candidate_link_flags;
create trigger news_candidate_link_flags_no_update before update on public.news_candidate_link_flags
  for each row execute function public.news_process_no_update();
drop trigger if exists news_candidate_link_flags_no_delete on public.news_candidate_link_flags;
create trigger news_candidate_link_flags_no_delete before delete on public.news_candidate_link_flags
  for each row execute function public.news_process_no_delete();
drop trigger if exists news_candidate_link_flags_no_truncate on public.news_candidate_link_flags;
create trigger news_candidate_link_flags_no_truncate before truncate on public.news_candidate_link_flags
  for each statement execute function public.news_process_no_delete();

alter table public.news_candidate_link_flags enable row level security;
revoke all on public.news_candidate_link_flags from anon, authenticated, public;
revoke all on public.news_candidate_links_active from anon, authenticated, public;
grant all on public.news_candidate_link_flags to service_role;
grant select on public.news_candidate_links_active to service_role;

notify pgrst, 'reload schema';

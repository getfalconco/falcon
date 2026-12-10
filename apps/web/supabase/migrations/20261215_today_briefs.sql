-- The Today page's brief (apps/web/lib/today/brief.ts, brief-server.ts):
-- one row per generated brief, written by the engine CLI today-brief
-- (packages/engine/src/cli/today-brief.ts) when the market version
-- (pre-market, open, after the close, weekend, holiday) or the shared top-3
-- stories change, and served by GET /api/today/brief (the latest row).
--
-- Immutable, so what a reader was shown can be audited: each row keeps the
-- facts the brief was built from (every placeholder value formatted by code),
-- the model's raw answer (text with {placeholders}, no digits), the
-- validator's rejections and the final filled brief. Updates and deletes are
-- refused by a trigger.
--
-- today_briefs:
--   edition        premarket | open | afterclose | weekend | holiday.
--   edition_key    the version ("open:2026-12-10"; weekends keyed by the next session).
--   signature      edition_key plus the shared top-3 story ids; the job calls the
--                  model only when it differs from the latest row's.
--   as_of          the instant the facts describe; generated_at when it was written.
--   source         model (every section the model wrote passed), mixed (some fell
--                  back to the code template), template (no model text).
--   model, prompt_version, input_tokens, output_tokens, cost_usd: the call.
--   facts          the facts object (BriefFacts).
--   model_output   the model's parsed answer; model_raw its raw text; null without a call.
--   problems       the validator's rejections (digits, unknown placeholders, advice
--                  or comparison words, length).
--   brief          what was served (Brief: market line, stories, calendar lines).
--
-- Server only (DATABASE_URL / service role): RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.today_briefs;
--   drop function if exists public.today_briefs_no_change();

create table if not exists public.today_briefs (
  id bigint generated always as identity primary key,
  edition text not null check (edition in ('premarket', 'open', 'afterclose', 'weekend', 'holiday')),
  edition_key text not null,
  signature text not null,
  as_of timestamptz not null,
  generated_at timestamptz not null default now(),
  source text not null check (source in ('model', 'mixed', 'template')),
  model text,
  prompt_version text not null,
  facts jsonb not null,
  model_output jsonb,
  model_raw text,
  problems jsonb not null default '[]'::jsonb,
  brief jsonb not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd double precision not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists today_briefs_generated_idx on public.today_briefs (generated_at desc);
create index if not exists today_briefs_key_idx on public.today_briefs (edition_key, generated_at desc);

create or replace function public.today_briefs_no_change() returns trigger
  language plpgsql as $$
begin
  raise exception 'today_briefs is append-only (an audit of what members were shown): % refused.', tg_op;
end;
$$;

drop trigger if exists today_briefs_no_change on public.today_briefs;
create trigger today_briefs_no_change before update or delete on public.today_briefs
  for each row execute function public.today_briefs_no_change();

alter table public.today_briefs enable row level security;
revoke all on table public.today_briefs from anon, authenticated;

comment on table public.today_briefs is
  'The Today brief, one immutable row per generation: facts, the model''s placeholder text, validator problems and the filled brief served by GET /api/today/brief.';

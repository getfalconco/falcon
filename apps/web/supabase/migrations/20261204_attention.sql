-- The Attention page (Database > Attention, GET /api/attention,
-- apps/web/lib/attention/server.ts): daily English Wikipedia pageviews,
-- people only, per subject (S&P 500 companies and the curated topics of
-- packages/engine/src/attention/curated.ts). Filled by the GitHub Actions
-- workflow .github/workflows/calendar-daily.yml
-- (packages/engine/src/cli/attention-refresh.ts): 490 days back on a
-- subject's first run (400 shown plus the 90-day baseline), then the latest
-- days once a day.
--
-- attention_subjects: one row per subject.
--   id         the ticker for a company (BRK-B), 'w:' + the title for a topic.
--   title      the English Wikipedia article, spaces as underscores. When it
--              changes the refresh fetches the subject's whole history again.
--   grp        group id (tech, semis, finance, health, energy, consumer,
--              industry, private, themes, crypto, assets, macro, geopolitics).
--   ticker     the company's ticker; null for topics.
--   wikidata   Wikidata item (Q312).
--   active     false once a subject leaves the list (its rows stay).
--
-- attention_daily: one row per subject and UTC day: the article's views.
--
-- Server only (DATABASE_URL / service role): RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.attention_daily;
--   drop table if exists public.attention_subjects;

create table if not exists public.attention_subjects (
  id text primary key,
  title text not null,
  label text not null,
  grp text not null,
  kind text not null check (kind in ('company', 'topic')),
  ticker text,
  tickers text[] not null default '{}',
  wikidata text,
  sector text,
  sort integer not null default 0,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.attention_daily (
  subject_id text not null references public.attention_subjects (id) on delete cascade,
  day date not null,
  views integer not null check (views >= 0),
  primary key (subject_id, day)
);

create index if not exists attention_daily_day_idx on public.attention_daily (day);

alter table public.attention_subjects enable row level security;
alter table public.attention_daily enable row level security;
revoke all on public.attention_subjects from anon, authenticated;
revoke all on public.attention_daily from anon, authenticated;

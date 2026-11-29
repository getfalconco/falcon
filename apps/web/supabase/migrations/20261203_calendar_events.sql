-- The market calendar's scraped and parsed events (GET /api/calendar,
-- apps/web/lib/calendar/server.ts), refreshed daily by the GitHub Actions
-- workflow .github/workflows/calendar-daily.yml
-- (packages/engine/src/cli/calendar-refresh.ts; parsers in
-- packages/engine/src/calendar/). Options expirations are computed on the
-- fly and never stored; earnings near-term come from public.earnings_calendar
-- (the daily options job) and this table holds the wider window.
--
-- calendar_events: one row per event id (stable across runs:
-- type:ticker:date:key).
--   type         earnings | macro | lockup | fda | dividend | index.
--   event_date   New York date.
--   starts_at /  the instant of a timed event (BLS 8:30, the FOMC statement);
--   ends_at      null for all-day events.
--   time_label   "BMO", "AMC", "8:30 AM ET", "2:00 PM ET"; null when none.
--   details      type-specific fields (amounts, record and pay dates, the
--                prospectus quote and day count, the PDUFA sentence, the
--                filing, the index and the ticker replaced).
--   status       'confirmed', 'estimated' or 'company-disclosed' (PDUFA).
--   source /     the source as shown and its link (the filing, the agency
--   source_url   page, the announcement).
--   source_key   the filing accession or news id the event was read from.
--   first_seen_at, fetched_at  the first and the latest run that produced it.
--
-- calendar_refresh: one row per type: the latest run, whether every source
-- answered (ok), the window it covered, counts and problems. The API uses the
-- table for a type only when its latest run is recent, else it reads the
-- sources on the fly and says so.
--
-- Server only (DATABASE_URL / service role): RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.calendar_events;
--   drop table if exists public.calendar_refresh;

create table if not exists public.calendar_events (
  id text primary key,
  type text not null check (type in ('earnings', 'macro', 'lockup', 'fda', 'dividend', 'index')),
  ticker text,
  event_date date not null,
  starts_at timestamptz,
  ends_at timestamptz,
  time_label text,
  title text not null,
  details jsonb not null default '{}'::jsonb,
  status text not null check (status in ('confirmed', 'estimated', 'company-disclosed')),
  source text not null,
  source_url text,
  source_key text,
  first_seen_at timestamptz not null default now(),
  fetched_at timestamptz not null default now()
);

create index if not exists calendar_events_date_idx on public.calendar_events (event_date, type);
create index if not exists calendar_events_ticker_idx on public.calendar_events (ticker, event_date) where ticker is not null;

create table if not exists public.calendar_refresh (
  type text primary key check (type in ('earnings', 'macro', 'lockup', 'fda', 'dividend', 'index')),
  refreshed_at timestamptz not null default now(),
  ok boolean not null default false,
  window_from date,
  window_to date,
  counts jsonb not null default '{}'::jsonb,
  problems text[] not null default '{}'
);

alter table public.calendar_events enable row level security;
alter table public.calendar_refresh enable row level security;
revoke all on table public.calendar_events from anon, authenticated;
revoke all on table public.calendar_refresh from anon, authenticated;

comment on table public.calendar_events is
  'Market calendar events (earnings wide window, FOMC/CPI/jobs, IPO lock-ups from 424B prospectuses, company-disclosed PDUFA dates, Nasdaq dividends, S&P index changes), refreshed daily by GitHub Actions.';
comment on table public.calendar_refresh is
  'The latest calendar refresh per event type: when, whether every source answered, the window covered.';

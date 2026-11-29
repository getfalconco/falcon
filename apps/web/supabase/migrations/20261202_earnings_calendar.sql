-- The earnings calendar: one row per ticker and release date, reconciled from
-- Yahoo (v7 quote, isEarningsDateEstimate) and Nasdaq (calendar by date and
-- the per-company "expected* / estimated" status) by the daily options job
-- (packages/engine/src/options/earnings-calendar.ts and
-- earnings-calendar-store.ts), on every run.
--
--   report_time     before_open | during | after_close | unknown.
--   status          'confirmed': a source flags the date as the company's own;
--                   'estimated': no source does (an algorithm's date).
--   conflict        sources disagree on the date (reads that are not
--                   estimates) or on the time of day of this date.
--   source          the source the date comes from (yahoo | nasdaq).
--   sources         every read behind the row (source, date, time, status, via).
--   first_seen_at   the first fetch that listed the row.
--   lockable_since  start of the unbroken stretch in which the row has been
--                   confirmed, undisputed, with this known time; null when it
--                   is not. Falcon v2's lock (engine forecast/
--                   earnings-lock-store.ts) only locks a release whose
--                   lockable_since is at or before the lock session's 15:45
--                   New York snapshot (12:45 on early-close days).
--   fetched_at      the latest fetch that listed the row. A date that moved
--                   keeps its old row with an older fetched_at; readers use
--                   only a ticker's rows of its latest fetch.
--
-- The website's earnings card reads it with the service role (hides
-- estimated and disputed dates). RLS on with no policies, nothing granted to
-- anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.earnings_calendar;

create table if not exists public.earnings_calendar (
  ticker text not null,
  report_date date not null,
  report_time text not null check (report_time in ('before_open', 'during', 'after_close', 'unknown')),
  status text not null check (status in ('confirmed', 'estimated')),
  conflict boolean not null default false,
  source text not null check (source in ('yahoo', 'nasdaq')),
  sources jsonb not null default '[]'::jsonb,
  first_seen_at timestamptz not null default now(),
  lockable_since timestamptz,
  fetched_at timestamptz not null default now(),
  primary key (ticker, report_date),
  check (lockable_since is null or (status = 'confirmed' and not conflict and report_time <> 'unknown'))
);

create index if not exists earnings_calendar_report_date_idx on public.earnings_calendar (report_date);

alter table public.earnings_calendar enable row level security;
revoke all on table public.earnings_calendar from anon, authenticated;

comment on table public.earnings_calendar is
  'Upcoming earnings dates per ticker reconciled from Yahoo and Nasdaq (confirmed or estimated, disputed flag, time of day); the forecast lock needs lockable_since at or before its snapshot.';

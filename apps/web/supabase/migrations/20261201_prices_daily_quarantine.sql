-- Quarantine for prices_daily rows removed by a cleanup: another security's
-- bars under a reused ticker (packages/engine/scripts/listing-cleanup.ts
-- --apply copies each row here, in the same transaction that deletes it from
-- public.prices_daily, so nothing is lost if a listing start turns out to be
-- wrong).
--
--   prices_daily_quarantine: the prices_daily columns as they were, plus
--     quarantined_at  when the row was moved (the cleanup transaction's
--                     now(), so one run shares one value).
--     reason          why it was moved.
--     listing_start   the listing start (prices_listings.listed_from) the
--                     row was dated before.
--   A row can be quarantined more than once (a backfill re-inserted it and a
--   later run moved it again), so the key is an identity column, not
--   (ticker, date).
--
-- Restore one ticker (drop or move its prices_listings row first, or the
-- readers keep ignoring the bars):
--   insert into public.prices_daily (ticker, date, open, high, low, close, volume, source, created_at, updated_at)
--     select distinct on (ticker, date) ticker, date, open, high, low, close, volume, source, created_at, updated_at
--       from public.prices_daily_quarantine where ticker = 'XYZ' order by ticker, date, quarantined_at desc
--     on conflict (ticker, date) do nothing;
--
-- Written by the engine (DATABASE_URL) only: RLS on with no policies,
-- nothing granted to anon or authenticated. Additive and idempotent; applied
-- by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.prices_daily_quarantine;

create table if not exists public.prices_daily_quarantine (
  id bigint generated always as identity primary key,
  ticker text not null,
  date date not null,
  open double precision not null,
  high double precision not null,
  low double precision not null,
  close double precision not null,
  volume bigint not null,
  source text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  quarantined_at timestamptz not null default now(),
  reason text not null,
  listing_start date not null
);

create index if not exists prices_daily_quarantine_ticker_date_idx on public.prices_daily_quarantine (ticker, date);
create index if not exists prices_daily_quarantine_at_idx on public.prices_daily_quarantine (quarantined_at);

alter table public.prices_daily_quarantine enable row level security;
revoke all on table public.prices_daily_quarantine from anon, authenticated;

comment on table public.prices_daily_quarantine is
  'prices_daily rows removed by packages/engine/scripts/listing-cleanup.ts (another security''s bars under a reused ticker), kept with when, why and the listing start they predate.';

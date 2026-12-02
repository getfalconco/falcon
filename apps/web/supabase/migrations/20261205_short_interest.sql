-- The Short Interest page (Database > Short Interest, GET /api/short-interest,
-- apps/web/lib/short-interest/server.ts): FINRA consolidated short interest
-- (Rule 4560, twice a month) for exchange-listed securities, one row per
-- ticker and settlement date. Filled by the GitHub Actions workflow
-- .github/workflows/short-interest.yml
-- (packages/engine/src/cli/short-interest-refresh.ts): about a year back
-- (24 settlement dates) on the first run, then each new settlement date.
--
-- Columns:
--   ticker            repo spelling (BRK-B); FINRA writes BRKB.
--   settlement_date   the short-interest cycle's settlement date.
--   shares_short      FINRA currentShortPositionQuantity.
--   prev              FINRA previousShortPositionQuantity (the prior cycle,
--                     revised when revision_flag is set).
--   avg_daily_volume  FINRA averageDailyVolumeQuantity for the cycle; when
--                     FINRA has 0, the mean of the 20 sessions of
--                     public.prices_daily up to the settlement date (listing
--                     cutoffs applied) and adv_source = 'prices_daily_20d'.
--   days_to_cover     shares_short / avg_daily_volume (FINRA's own figure
--                     when FINRA has the volume).
--   pct_float         percent of SHARES OUTSTANDING (not float: no free float
--                     source), from SEC XBRL dei:EntityCommonStockSharesOutstanding
--                     on the latest cover page before the settlement date;
--                     null for multi-class issuers, non-US filers (their
--                     counts are ordinary shares, not ADS) and above 100%.
--   shares_outstanding the SEC figure used, and its date in shares_as_of.
--   source            'finra_cnms' (FINRA consolidated short interest).
--
-- Server only (DATABASE_URL / service role): RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.short_interest;

create table if not exists public.short_interest (
  ticker text not null,
  settlement_date date not null,
  issue_name text not null default '',
  market text not null default '',
  shares_short bigint not null check (shares_short >= 0),
  prev bigint,
  avg_daily_volume bigint,
  adv_source text not null default 'finra' check (adv_source in ('finra', 'prices_daily_20d', 'none')),
  days_to_cover double precision,
  shares_outstanding bigint,
  shares_as_of date,
  pct_float double precision,
  split_flag boolean not null default false,
  revision_flag boolean not null default false,
  source text not null default 'finra_cnms',
  fetched_at timestamptz not null default now(),
  primary key (ticker, settlement_date)
);

create index if not exists short_interest_date_idx on public.short_interest (settlement_date);

alter table public.short_interest enable row level security;
revoke all on table public.short_interest from anon, authenticated;

comment on table public.short_interest is
  'FINRA consolidated short interest per exchange-listed ticker and settlement date, with days to cover and percent of SEC shares outstanding; refreshed by GitHub Actions after FINRA publication days.';

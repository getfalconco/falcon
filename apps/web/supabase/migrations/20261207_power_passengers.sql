-- The Power and travel page (Database > Power and travel,
-- GET /api/power-passengers, apps/web/lib/power-passengers/server.ts):
-- electricity demand from the EIA Hourly Electric Grid Monitor (Form
-- EIA-930, EIA API v2) and daily TSA checkpoint travel numbers. Filled by the
-- GitHub Actions workflow .github/workflows/power-passengers.yml
-- (packages/engine/src/cli/power-passengers-refresh.ts): daily demand and
-- TSA from 2023-01-01 on the first run, then the latest days every few hours.
--
-- power_daily: one row per respondent and day: EIA's own daily demand
--   (/v2/electricity/rto/daily-region-data, Eastern time, America/New_York
--   with daylight saving).
--   respondent  EIA respondent code: US48 (Lower 48) and CAL (California)
--               are EIA's regional sums, the rest balancing authorities
--               (PJM, ERCO, MISO, SWPP, NYIS, ISNE, SOCO, TVA).
--   mwh         demand that day.
--
-- power_hourly: one row per respondent and hour, the last 35 days only (the
--   hourly panels show 14).
--   hour_utc    the END of the hour, as EIA-930 reports it (the hour
--               13:00 to 14:00 UTC is stored as 14:00).
--   mw          demand in that hour (MWh in the hour = average MW).
--
-- tsa_daily: one row per day: people screened at TSA checkpoints.
--
-- Server only (DATABASE_URL / service role): RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.power_daily;
--   drop table if exists public.power_hourly;
--   drop table if exists public.tsa_daily;

create table if not exists public.power_daily (
  respondent text not null,
  day date not null,
  mwh double precision not null,
  primary key (respondent, day)
);

create table if not exists public.power_hourly (
  respondent text not null,
  hour_utc timestamptz not null,
  mw double precision not null,
  primary key (respondent, hour_utc)
);

create index if not exists power_hourly_hour_idx on public.power_hourly (hour_utc);

create table if not exists public.tsa_daily (
  day date primary key,
  travelers integer not null check (travelers >= 0),
  updated_at timestamptz not null default now()
);

alter table public.power_daily enable row level security;
alter table public.power_hourly enable row level security;
alter table public.tsa_daily enable row level security;
revoke all on public.power_daily from anon, authenticated;
revoke all on public.power_hourly from anon, authenticated;
revoke all on public.tsa_daily from anon, authenticated;

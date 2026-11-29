-- Listing starts per ticker: the first session that belongs to the security
-- now trading under the symbol. US symbols are reused (SPCX was an ETF until
-- April 2026 and is SpaceX since its 2026-06-12 IPO; B was Barnes Group and
-- is Barrick since 2025-05-09), and Databento EQUS.SUMMARY keys bars by raw
-- symbol, so public.prices_daily can hold another security's bars before the
-- current one listed.
--
--   prices_listings: one row per ticker.
--     listed_from  the first session of the current security.
--     status       'cut':    every bar before listed_from is another
--                            security's. Readers ignore those bars
--                            (lib/prices-api.ts, the Desk tools, the earnings
--                            card) and the prices job never stores them
--                            again (packages/engine/src/prices/daily.ts).
--                  'review': flagged (by the prices job, after a restart
--                            following a long gap), not applied until
--                            someone sets status to 'cut'.
--     source       'manual' (packages/engine/scripts/listing-cleanup.ts or
--                  by hand) or 'detected' (the prices job). The job never
--                  overwrites a manual row.
--     detail       the evidence.
--
-- The rows before listed_from are deleted by listing-cleanup.ts (dry run by
-- default); the reader filter keeps them out until then and afterwards
-- guards against a backfill.
--
-- Written by the engine (DATABASE_URL), read by the website with the service
-- role, like prices_splits: RLS on with no policies, nothing granted to anon
-- or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.prices_listings;

create table if not exists public.prices_listings (
  ticker text primary key,
  listed_from date not null,
  status text not null default 'cut' check (status in ('cut', 'review')),
  source text not null default 'manual' check (source in ('manual', 'detected')),
  detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.prices_listings enable row level security;
revoke all on table public.prices_listings from anon, authenticated;

comment on table public.prices_listings is
  'First session of the security now trading under each reused ticker; with status cut, prices_daily bars before listed_from belong to another security and are ignored (lib/prices-api.ts, engine prices job).';

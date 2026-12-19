-- Cost basis from portfolio screenshots: two nullable columns, nothing else.
--
--   portfolio_accounts.total_gain    the account's all-time gain or loss as the
--                                    screenshot showed it (negative for a loss), at
--                                    as_of; when the screen shows no total but every
--                                    row's gain passed the check, their sum. Null
--                                    when unknown.
--   portfolio_positions.cost_flag    'mismatch' when the screenshot showed a gain
--                                    whose percent did not agree with value minus
--                                    gain (lib/portfolio-holdings.ts costFromGain):
--                                    no cost basis or gain was kept for that row and
--                                    the Positions card asks the member for it.
--
-- The cost basis itself needs no column: it is kept in avg_cost (value minus
-- gain, divided by the shares) with the gain in unrealized_pnl, as before.
-- Until this is applied the app reads and writes without these two columns
-- (lib/portfolio-store.ts withExtras): cost basis is still stored, only the
-- all-time total and the flag are not.
--
-- No backfill, no data change. Same privacy rules as 20261123_portfolio_holdings.sql
-- (admin tools never select these tables).
--
-- Rollback (run by hand if needed):
--   alter table public.portfolio_accounts drop column if exists total_gain;
--   alter table public.portfolio_positions drop column if exists cost_flag;
--   notify pgrst, 'reload schema';

alter table public.portfolio_accounts add column if not exists total_gain numeric;

alter table public.portfolio_positions add column if not exists cost_flag text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'portfolio_positions_cost_flag_check') then
    alter table public.portfolio_positions
      add constraint portfolio_positions_cost_flag_check check (cost_flag is null or cost_flag = 'mismatch');
  end if;
end $$;

comment on column public.portfolio_accounts.total_gain is 'All-time gain or loss of the account as the source showed it (negative for a loss), at as_of; null when unknown.';
comment on column public.portfolio_positions.cost_flag is '''mismatch'' when the screenshot''s gain and percent did not agree; no cost basis was kept.';

notify pgrst, 'reload schema';

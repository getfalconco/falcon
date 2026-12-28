-- Undoes supabase/migrations/20261226200000_demo_portfolios.sql. Deletes every user's saved demo portfolio.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop table if exists public.demo_portfolios;
drop function if exists public.demo_portfolios_touch();

commit;

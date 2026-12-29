-- Undoes supabase/migrations/20261229230000_demo_portfolios_shown.sql. The page then no longer knows what it showed last.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

alter table public.demo_portfolios drop column if exists shown;

commit;

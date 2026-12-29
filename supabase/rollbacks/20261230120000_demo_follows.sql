-- Undoes supabase/migrations/20261230120000_demo_follows.sql. Deletes which companies every user follows; the app then
-- shows no Follow button.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop table if exists public.demo_follows;
drop function if exists public.demo_follows_limit();

commit;

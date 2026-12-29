-- Undoes supabase/migrations/20261229210000_account_terms.sql. Deletes who agreed to the terms and when; the app then
-- lets everybody in without asking.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop table if exists public.account_terms;

commit;

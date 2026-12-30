-- Undoes supabase/migrations/20261229210100_delete_my_account.sql. Accounts that were deleted stay deleted.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop function if exists public.delete_my_account();

commit;

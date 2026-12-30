-- Undoes supabase/migrations/20261230170000_demo_first_answers.sql. Deletes what every user answered to the first
-- questions; the app then still asks them, and keeps nothing of the answers.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop table if exists public.demo_first_answers;

commit;

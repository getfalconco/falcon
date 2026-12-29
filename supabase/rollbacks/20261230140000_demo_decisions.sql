-- Undoes supabase/migrations/20261230140000_demo_decisions.sql. Deletes every user's trades by hand with their reasons,
-- answers and notes; the app then shows no button for one, and what those trades did leaves the portfolio.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop table if exists public.demo_decision_notes;
drop table if exists public.demo_decisions;
drop function if exists public.take_back_demo_decision(uuid);
drop function if exists public.close_demo_decision(uuid);
drop function if exists public.answer_demo_decision(uuid, text);
drop function if exists public.demo_decisions_new();
drop function if exists public.demo_decisions_keep();
drop function if exists public.demo_decision_notes_new();
drop function if exists public.demo_decision_notes_keep();
drop function if exists public.demo_decision_opens(timestamptz, timestamptz);

commit;

-- Undoes supabase/migrations/20261229200000_demo_workflows.sql. Deletes every user's saved workflows and when they were on.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop table if exists public.demo_workflows;
drop table if exists public.demo_workflow_times;
drop function if exists public.demo_workflows_follow();
drop function if exists public.demo_workflows_touch();
drop function if exists public.demo_workflow_opened(timestamptz, timestamptz);
drop function if exists public.demo_workflow_rules(jsonb);

commit;

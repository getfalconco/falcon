-- Undoes supabase/migrations/20261229220000_demo_usage.sql. All usage rows and all feedback are deleted for good: copy
-- public.demo_feedback first if it should stay. The web app works without them; its Feedback button then says that it
-- could not send.

begin;

drop function if exists falcon.delete_old_site_rows(), falcon.site_screenshot(bigint), falcon.site_testers(text[], uuid[]), falcon.claim_site_alert(text, integer);
drop table if exists falcon.site_alerts;
drop function if exists public.send_demo_feedback(text, text, text, text), public.note_demo_usage(text, text);
drop table if exists public.demo_feedback, public.demo_usage;

commit;

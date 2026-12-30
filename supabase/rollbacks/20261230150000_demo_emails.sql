-- Undoes supabase/migrations/20261230150000_demo_emails.sql. Deletes who wanted which emails and what was told. The job
-- then sends none, and the app shows no switches. A stop link in an old mail then says that it could not be done.
-- Kept outside migrations/ on purpose: the Supabase CLI would run it as a migration.

begin;

drop function if exists falcon.delete_old_emails();
drop function if exists falcon.close_email(uuid, boolean, timestamptz);
drop function if exists falcon.reserve_email(uuid, text[], timestamptz);
drop function if exists falcon.waiting_emails(uuid[]);
drop function if exists falcon.note_emails(uuid, jsonb, timestamptz, timestamptz, jsonb, date, date);
drop function if exists falcon.email_rows(uuid);
drop function if exists falcon.email_people(text[], uuid[], date);
drop function if exists public.stop_demo_emails(uuid, text[]);
drop function if exists public.set_demo_emails(text[], text);
drop table if exists public.demo_email_items;
drop table if exists public.demo_email_kinds;
drop table if exists public.demo_email_settings;

commit;

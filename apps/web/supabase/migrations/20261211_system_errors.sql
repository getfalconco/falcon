-- Failed API calls and job errors for the admin's System Health page
-- (app/admin/(panel)/health, GET /api/admin/health "Recent errors").
--
-- Written by lib/system-errors.ts (logSystemError) from the catch blocks of
-- the main data routes (/api/news, /api/news/process, /api/calendar,
-- /api/chokepoints, /api/vessels, /api/earnings-move) and the news-sweep
-- Netlify function: one insert through Supabase's REST API with the service
-- role, never throwing. Rows older than 14 days are deleted by the statement
-- trigger below on the next insert, so the table stays small without a cron.
--
-- Idempotent; applied by packages/engine/scripts/migrate.ts.

create table if not exists public.system_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null check (char_length(source) <= 80),
  route text check (char_length(route) <= 200),
  message text not null check (char_length(message) <= 1000)
);

create index if not exists system_errors_at_idx on public.system_errors (at desc);

alter table public.system_errors enable row level security;
revoke all on public.system_errors from anon, authenticated;

create or replace function public.system_errors_prune() returns trigger
language plpgsql
set search_path = public
as $$
begin
  delete from public.system_errors where at < now() - interval '14 days';
  return null;
end;
$$;

drop trigger if exists system_errors_prune on public.system_errors;
create trigger system_errors_prune
  after insert on public.system_errors
  for each statement execute function public.system_errors_prune();

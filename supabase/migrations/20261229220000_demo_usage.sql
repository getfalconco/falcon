-- What testers do in the web app and what they tell us. demo_usage has one row for each thing that somebody did, from a
-- fixed list; demo_feedback what they sent with the Feedback button. Both are written by two functions only, which take
-- the user from the session, the time from this database's clock, and refuse a flood: a user can call them without the
-- app too. Users read neither table. falcon.site_alerts remembers which error was told on Discord when.
-- The owner's page and the jobs get functions of their own, for exactly what they need. Rows go after 90 days
-- (falcon.delete_old_site_rows, called by packages/data-jobs), and with the account.
-- Adds three tables and six functions, and one name to the jobs in falcon.runs. Nothing older is read or changed.
-- To undo: supabase/rollbacks/20261229220000_demo_usage.sql

begin;

-- ------------------------------------------------------------------ usage

create table public.demo_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- The whole list: apps/web/lib/usage.ts has the same one, and the privacy page names it.
  event text not null check (event in ('signed-in', 'page', 'company', 'workflow-created', 'workflow-counted', 'workflow-on', 'workflow-off', 'feedback', 'error')),
  -- Which page was opened, by the app's own short name for it. Never an address, and nothing for the other events.
  page text check (page ~ '^[a-z-]{1,30}$'),
  check ((event = 'page') = (page is not null))
);
create index demo_usage_user on public.demo_usage (user_id, created_at);
create index demo_usage_time on public.demo_usage (created_at);

-- Notes one thing that the signed-in user did. False when there were too many: nothing is written then.
create function public.note_demo_usage(event text, page text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me constant uuid := auth.uid();
  minute integer;
  errors integer;
  day integer;
begin
  if me is null then
    raise exception 'Signed out' using errcode = 'insufficient_privilege';
  end if;
  -- One after the other, so that many at once cannot all be the last one allowed.
  perform pg_advisory_xact_lock(hashtextextended('demo_usage ' || me::text, 0));
  select count(*) filter (where u.created_at > now() - interval '1 minute'),
    count(*) filter (where u.created_at > now() - interval '1 hour' and u.event = 'error'), count(*)
  into minute, errors, day
  from public.demo_usage u where u.user_id = me and u.created_at > now() - interval '1 day';
  if minute >= 60 or day >= 1000 or (note_demo_usage.event = 'error' and errors >= 20) then
    return false;
  end if;
  -- Accounts that are not let in can get here too: all of them together cannot fill the disk.
  if (select count(*) from public.demo_usage u where u.created_at > now() - interval '1 day') >= 20000 then
    return false;
  end if;
  insert into public.demo_usage (user_id, event, page) values (me, note_demo_usage.event, note_demo_usage.page);
  return true;
end;
$$;

-- ------------------------------------------------------------------ feedback

create table public.demo_feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  body text not null check (char_length(body) <= 4000 and body ~ '\S'),
  -- The page's path, without what comes after a question mark.
  page text not null check (page ~ '^/[A-Za-z0-9._%/-]{0,199}$'),
  -- The app's version: the commit it was built from.
  version text not null check (version ~ '^[A-Za-z0-9._-]{1,64}$'),
  -- A picture that the user picked. Only a JPEG, which the browser makes of whatever it was.
  screenshot bytea check (octet_length(screenshot) <= 1000000 and substring(screenshot from 1 for 3) = '\xffd8ff'::bytea)
);
create index demo_feedback_user on public.demo_feedback (user_id, created_at);
create index demo_feedback_time on public.demo_feedback (created_at);

-- Keeps one message of the signed-in user, `screenshot` in base64. False when there were too many: nothing is written then.
create function public.send_demo_feedback(body text, page text, version text, screenshot text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me constant uuid := auth.uid();
  recent integer;
  day integer;
begin
  if me is null then
    raise exception 'Signed out' using errcode = 'insufficient_privilege';
  end if;
  -- All of them one after the other: the limit for everybody together must hold for the pictures.
  perform pg_advisory_xact_lock(hashtextextended('demo_feedback', 0));
  select count(*) filter (where f.created_at > now() - interval '10 minutes'), count(*) into recent, day
  from public.demo_feedback f where f.user_id = me and f.created_at > now() - interval '1 day';
  if recent >= 5 or day >= 20 or (select count(*) from public.demo_feedback f where f.created_at > now() - interval '1 day') >= 100 then
    return false;
  end if;
  insert into public.demo_feedback (user_id, body, page, version, screenshot)
  values (me, send_demo_feedback.body, send_demo_feedback.page, send_demo_feedback.version, decode(send_demo_feedback.screenshot, 'base64'));
  insert into public.demo_usage (user_id, event) values (me, 'feedback');
  return true;
end;
$$;

-- Nobody has rights on the tables themselves: not to read, and not to write past the functions.
alter table public.demo_usage enable row level security;
alter table public.demo_feedback enable row level security;
revoke all on table public.demo_usage, public.demo_feedback from public, anon, authenticated, service_role;
revoke all on function public.note_demo_usage(text, text), public.send_demo_feedback(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.note_demo_usage(text, text), public.send_demo_feedback(text, text, text, text) to authenticated;

-- ------------------------------------------------------------------ errors told on Discord

create table falcon.site_alerts (
  -- Where and which kind, in the app's own words. Nothing of the error itself.
  what text primary key check (char_length(what) between 1 and 160),
  said_at timestamptz not null default now(),
  -- How often it happened since then.
  held integer not null default 0
);

-- Asks whether an error that has just happened `times` times may be told now. Null: not now, it was told within the
-- last hour, or 20 others were. Otherwise how often it happened since it was told last, and it counts as told.
create function falcon.claim_site_alert(what text, times integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  known falcon.site_alerts;
  more constant integer := least(greatest(coalesce(times, 1), 1), 100000);
begin
  perform pg_advisory_xact_lock(hashtextextended('falcon.site_alerts', 0));
  select * into known from falcon.site_alerts a where a.what = claim_site_alert.what;
  if known.said_at > now() - interval '1 hour' or (select count(*) from falcon.site_alerts a where a.said_at > now() - interval '1 hour') >= 20 then
    update falcon.site_alerts a set held = least(a.held + more, 1000000) where a.what = claim_site_alert.what;
    return null;
  end if;
  insert into falcon.site_alerts (what) values (claim_site_alert.what)
  on conflict on constraint site_alerts_pkey do update set said_at = now(), held = 0;
  return coalesce(known.held, 0) + more;
end;
$$;

-- ------------------------------------------------------------------ the owner's page

-- The accounts with these addresses (in small letters) or ids, and nobody else's: there are older accounts too.
create function falcon.site_testers(addresses text[], ids uuid[]) returns table (id uuid, email text, days date[], last_at timestamptz, used jsonb, feedback jsonb)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, came.days, came.last_at, coalesce(did.used, '{}'), coalesce(said.feedback, '[]')
  from auth.users u
  cross join lateral (
    select coalesce(array_agg(distinct (d.created_at at time zone 'utc')::date), '{}') as days, max(d.created_at) as last_at
    from public.demo_usage d where d.user_id = u.id
  ) came
  cross join lateral (
    select jsonb_object_agg(n.what, n.times) as used
    from (select coalesce('page ' || d.page, d.event) as what, count(*) as times from public.demo_usage d where d.user_id = u.id group by 1) n
  ) did
  cross join lateral (
    select jsonb_agg(jsonb_build_object('id', f.id, 'at', f.created_at, 'body', f.body, 'page', f.page, 'version', f.version, 'screenshot', f.screenshot is not null) order by f.id desc) as feedback
    from public.demo_feedback f where f.user_id = u.id
  ) said
  where lower(u.email) = any (addresses) or u.id = any (ids)
$$;

create function falcon.site_screenshot(id bigint) returns bytea
language sql stable security definer set search_path = '' as $$
  select f.screenshot from public.demo_feedback f where f.id = site_screenshot.id
$$;

-- ------------------------------------------------------------------ 90 days

-- Deletes what is older than 90 days, and nothing else. Returns how many rows that were.
create function falcon.delete_old_site_rows() returns integer
language sql volatile security definer set search_path = '' as $$
  with usage as (delete from public.demo_usage where created_at < now() - interval '90 days' returning 1),
    feedback as (delete from public.demo_feedback where created_at < now() - interval '90 days' returning 1),
    alerts as (delete from falcon.site_alerts where said_at < now() - interval '90 days' returning 1)
  select ((select count(*) from usage) + (select count(*) from feedback) + (select count(*) from alerts))::integer
$$;

alter table falcon.site_alerts enable row level security;
revoke all on table falcon.site_alerts from public, anon, authenticated, service_role;
revoke all on function falcon.claim_site_alert(text, integer), falcon.site_testers(text[], uuid[]), falcon.site_screenshot(bigint), falcon.delete_old_site_rows() from public, anon, authenticated, service_role;
grant execute on function falcon.claim_site_alert(text, integer), falcon.site_testers(text[], uuid[]), falcon.site_screenshot(bigint) to falcon_reader;
grant execute on function falcon.delete_old_site_rows() to falcon_jobs;

alter table falcon.runs drop constraint runs_job_check;
alter table falcon.runs add constraint runs_job_check check (job in ('companies', 'events', 'prices', 'options', 'results', 'pack', 'retention', 'import', 'backfill'));

commit;

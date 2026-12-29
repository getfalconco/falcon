-- What Falcon tells by email: which kinds somebody switched on, and what was told, so that nothing is told twice.
-- packages/data-jobs/EMAILS.md has the design. All kinds are off until switched on. The moments of the switches are this
-- database's. No address is kept here: falcon.reserve_email reads it from the account right before one mail is sent.
-- Adds three tables and their functions, and touches nothing older. Needs demo_follows and demo_decisions to be there.
-- To undo: supabase/rollbacks/20261230150000_demo_emails.sql

begin;

-- One row for each person who ever switched one on.
create table public.demo_email_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- As browsers name it, like Europe/Istanbul.
  zone text not null check (char_length(zone) <= 64 and zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$'),
  -- In the link that stops emails. Whoever has it can switch off and nothing else.
  stop uuid not null unique default gen_random_uuid(),
  -- The job's notes: when the newest price data that was counted was built, since when which company is held (by SEC's
  -- number), the Saturday of the last letter, and the last trading day that a letter covered.
  counted timestamptz,
  held jsonb not null default '{}' check (jsonb_typeof(held) = 'object'),
  letter_on date,
  letter_through date
);

-- A row is a kind that is on.
create table public.demo_email_kinds (
  user_id uuid not null references public.demo_email_settings (user_id) on delete cascade,
  kind text not null check (kind in ('notices', 'trades', 'companies', 'letter')),
  since timestamptz not null default now(),
  primary key (user_id, kind)
);

-- What there is to tell and what was told. `item` is what the mail says of it, and gone once it was sent. `email` is the
-- mail it is in: several can share one.
create table public.demo_email_items (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (char_length(key) between 1 and 300),
  kind text not null check (kind in ('notices', 'trades', 'companies', 'letter')),
  -- The filing it is about: one filing is told once, as an event or as a notice.
  filing text,
  item jsonb,
  noted_at timestamptz not null,
  email uuid,
  reserved_at timestamptz,
  sent_at timestamptz,
  primary key (user_id, key),
  check ((email is null) = (reserved_at is null)),
  check (sent_at is null or email is not null)
);
create unique index demo_email_items_filing on public.demo_email_items (user_id, filing);
create index demo_email_items_email on public.demo_email_items (email);

-- ------------------------------------------------------------------ for the person

-- Exactly these kinds are on from now. One that was on keeps its moment; one that was off begins now, so nothing older is told.
create function public.set_demo_emails(kinds text[], zone text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  who constant uuid := auth.uid();
begin
  if who is null or kinds is null or zone is null then
    raise exception 'Not signed in, or something is missing' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('demo_emails ' || who::text, 0));
  insert into public.demo_email_settings as s (user_id, zone) values (who, set_demo_emails.zone)
  on conflict (user_id) do update set zone = excluded.zone;
  delete from public.demo_email_kinds k where k.user_id = who and k.kind <> all (kinds);
  insert into public.demo_email_kinds (user_id, kind) select who, k from unnest(kinds) as k on conflict do nothing;
  delete from public.demo_email_items i where i.user_id = who and i.email is null and i.kind <> all (kinds);
end;
$$;

-- From the link in a mail, without an account. It never says whether there is somebody with this code.
create function public.stop_demo_emails(code uuid, kinds text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
begin
  select s.user_id into who from public.demo_email_settings s where s.stop = code;
  if who is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('demo_emails ' || who::text, 0));
  delete from public.demo_email_kinds k where k.user_id = who and k.kind = any (kinds);
  delete from public.demo_email_items i where i.user_id = who and i.email is null and i.kind = any (kinds);
end;
$$;

-- ------------------------------------------------------------------ for the job

-- The people of these lists who have a kind on, a confirmed address and agreed to these terms. Their address is not told.
create function falcon.email_people(addresses text[], ids uuid[], terms date)
returns table (id uuid, zone text, kinds jsonb, counted timestamptz, held jsonb, letter_on date, letter_through date)
language sql stable security definer set search_path = '' as $$
  select u.id, s.zone, k.kinds, s.counted, s.held, s.letter_on, s.letter_through
  from public.demo_email_settings s
  join auth.users u on u.id = s.user_id
  cross join lateral (select jsonb_object_agg(k.kind, k.since) as kinds from public.demo_email_kinds k where k.user_id = s.user_id) k
  where k.kinds is not null and u.email_confirmed_at is not null
    and (u.id = any (ids) or lower(u.email) = any (addresses))
    and exists (select from public.account_terms t where t.user_id = u.id and t.version = terms)
  order by u.id
$$;

-- What is needed to count one of them: when workflows were on, trades by hand without their reason, and what is
-- followed. Null for whoever has no kind on.
create function falcon.email_rows(who uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'times', (select coalesce(jsonb_agg(jsonb_build_object('workflow_id', t.workflow_id, 'name', t.name, 'version', t.version, 'flow', t.flow, 'since', t.since, 'until', t.until) order by t.since, t.workflow_id), '[]') from public.demo_workflow_times t where t.user_id = who),
    'workflows', (select coalesce(jsonb_agg(w.id), '[]') from public.demo_workflows w where w.user_id = who),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'cik', d.cik, 'side', d.side, 'size', d.size, 'days', d.days, 'decided_at', d.decided_at, 'taken_back_at', d.taken_back_at, 'closed_at', d.closed_at) order by d.decided_at, d.id), '[]') from public.demo_decisions d where d.user_id = who),
    'follows', (select coalesce(jsonb_agg(jsonb_build_object('cik', f.cik::text, 'since', f.followed_at)), '[]') from public.demo_follows f where f.user_id = who)
  )
  where exists (select from public.demo_email_kinds k where k.user_id = who)
$$;

-- Notes what there is to tell, each key and each filing once, and only of kinds that are on. The other values are the job's
-- notes; null leaves one as it is. All or nothing. Returns how many are new.
create function falcon.note_emails(who uuid, items jsonb, moment timestamptz, counted timestamptz default null, held jsonb default null, letter_on date default null, letter_through date default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  added integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('demo_emails ' || who::text, 0));
  insert into public.demo_email_items (user_id, key, kind, filing, item, noted_at)
  select who, x.key, x.kind, x.filing, x.item, moment
  from jsonb_to_recordset(items) as x (key text, kind text, filing text, item jsonb)
  where exists (select from public.demo_email_kinds k where k.user_id = who and k.kind = x.kind)
  on conflict do nothing;
  get diagnostics added = row_count;
  update public.demo_email_settings s
  set counted = coalesce(note_emails.counted, s.counted), held = coalesce(note_emails.held, s.held),
    letter_on = coalesce(note_emails.letter_on, s.letter_on), letter_through = coalesce(note_emails.letter_through, s.letter_through)
  where s.user_id = who;
  return added;
end;
$$;

-- What waits for these people, the oldest first.
create function falcon.waiting_emails(people uuid[]) returns table (user_id uuid, key text, kind text, item jsonb, noted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.user_id, i.key, i.kind, i.item, i.noted_at
  from public.demo_email_items i
  join public.demo_email_kinds k on k.user_id = i.user_id and k.kind = i.kind
  where i.user_id = any (people) and i.email is null
  order by i.noted_at, i.key
$$;

-- Takes these keys for one mail and says where it goes. No row: another run was faster, one was switched off meanwhile, or
-- it is too early for the next mail (two hours after the last one, five in 24 hours).
create function falcon.reserve_email(who uuid, keys text[], moment timestamptz) returns table (id uuid, address text, stop uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  mail constant uuid := gen_random_uuid();
begin
  perform pg_advisory_xact_lock(hashtextextended('demo_emails ' || who::text, 0));
  if exists (select from public.demo_email_items i where i.user_id = who and i.reserved_at > moment - interval '2 hours') then return; end if;
  if (select count(distinct i.email) from public.demo_email_items i where i.user_id = who and i.reserved_at > moment - interval '24 hours') >= 5 then return; end if;
  if cardinality(keys) = 0 or (
    select count(*) from public.demo_email_items i join public.demo_email_kinds k on k.user_id = i.user_id and k.kind = i.kind
    where i.user_id = who and i.key = any (keys) and i.email is null
  ) <> cardinality(keys) then return; end if;
  return query select mail, u.email::text, s.stop from auth.users u join public.demo_email_settings s on s.user_id = u.id where u.id = who and u.email_confirmed_at is not null;
  if found then update public.demo_email_items i set email = mail, reserved_at = moment where i.user_id = who and i.key = any (keys); end if;
end;
$$;

-- Sent: what it said goes. Given back: it waits again, as if it had not been reserved.
create function falcon.close_email(id uuid, sent boolean, moment timestamptz) returns void
language sql volatile security definer set search_path = '' as $$
  update public.demo_email_items i
  set sent_at = case when sent then moment end, item = case when not sent then i.item end,
    email = case when sent then i.email end, reserved_at = case when sent then i.reserved_at end
  where i.email = close_email.id and i.sent_at is null
$$;

-- Deletes what was noted more than 14 days ago, sent or not. Nothing older than seven days is ever noted, so nothing comes twice.
create function falcon.delete_old_emails() returns integer
language sql volatile security definer set search_path = '' as $$
  with gone as (delete from public.demo_email_items where noted_at < now() - interval '14 days' returning 1)
  select count(*)::integer from gone
$$;

-- ------------------------------------------------------------------ who may do what

alter table public.demo_email_settings enable row level security;
alter table public.demo_email_kinds enable row level security;
alter table public.demo_email_items enable row level security;
revoke all on table public.demo_email_settings, public.demo_email_kinds, public.demo_email_items from public, anon, authenticated;
-- A person sees their own switches and zone. The code, the job's notes and what was told are for nobody.
grant select (user_id, zone) on table public.demo_email_settings to authenticated;
grant select on table public.demo_email_kinds to authenticated;
create policy "Read own email settings" on public.demo_email_settings for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own email kinds" on public.demo_email_kinds for select to authenticated using ((select auth.uid()) = user_id);

revoke all on function public.set_demo_emails(text[], text), public.stop_demo_emails(uuid, text[]) from public, anon, authenticated;
grant execute on function public.set_demo_emails(text[], text) to authenticated;
grant execute on function public.stop_demo_emails(uuid, text[]) to anon, authenticated;

revoke all on function falcon.email_people(text[], uuid[], date), falcon.email_rows(uuid), falcon.note_emails(uuid, jsonb, timestamptz, timestamptz, jsonb, date, date), falcon.waiting_emails(uuid[]), falcon.reserve_email(uuid, text[], timestamptz), falcon.close_email(uuid, boolean, timestamptz), falcon.delete_old_emails() from public, anon, authenticated, service_role;
grant execute on function falcon.email_people(text[], uuid[], date), falcon.email_rows(uuid), falcon.note_emails(uuid, jsonb, timestamptz, timestamptz, jsonb, date, date), falcon.waiting_emails(uuid[]), falcon.reserve_email(uuid, text[], timestamptz), falcon.close_email(uuid, boolean, timestamptz), falcon.delete_old_emails() to falcon_jobs;

commit;

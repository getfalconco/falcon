-- Trades that somebody decides on by hand, with virtual money, each with a reason. What came of them is counted from
-- these rows like the trades of the workflows (apps/web/app/app/workflows/together.ts) and is stored nowhere.
-- What makes the record worth something: this database writes every moment by its own clock, and what was decided and why
-- can never be changed or deleted afterwards, not even with a direct call. A user may only add: take it back before the
-- next open, close it early, answer once whether the reason held, and write notes under it.
-- Adds two tables and their functions, and touches nothing older.
-- To undo: supabase/rollbacks/20261230140000_demo_decisions.sql

begin;

create table public.demo_decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- SEC's number of the company, as in demo_follows.
  cik bigint not null check (cik between 1 and 9999999999),
  side text not null check (side in ('buy', 'short')),
  -- A share of the portfolio in percent, and trading days: the limits of a workflow's own trades (LIMITS in workflows/model.ts).
  size numeric(3, 1) not null check (size between 0.5 and 5),
  days integer not null check (days between 1 and 120),
  -- Many spaces in a row count as one, and none at the ends.
  reason text not null check (reason = btrim(regexp_replace(reason, '\s+', ' ', 'g')) and char_length(reason) between 15 and 500),
  -- What would prove it wrong: the price goes the other way by so many percent, sales fall, an officer sells, or the user decides.
  wrong_kind text check (wrong_kind in ('price', 'sales', 'officer', 'self')),
  wrong_value numeric(3, 1) check (wrong_value between 1 and 50),
  -- The filing it was decided on, when it was one.
  accession text check (accession ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'),
  -- Whole milliseconds, as JavaScript has them. All moments are this database's own.
  decided_at timestamptz not null,
  taken_back_at timestamptz,
  closed_at timestamptz,
  answer text check (answer in ('yes', 'partly', 'no')),
  answered_at timestamptz,
  unique (id, user_id),
  check ((wrong_kind is not distinct from 'price') = (wrong_value is not null)),
  check ((answer is null) = (answered_at is null)),
  check (taken_back_at is null or (closed_at is null and answer is null))
);

create index demo_decisions_of_user on public.demo_decisions (user_id, decided_at);

create table public.demo_decision_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decision uuid not null,
  body text not null check (body = btrim(regexp_replace(body, '\s+', ' ', 'g')) and char_length(body) between 1 and 500),
  written_at timestamptz not null,
  -- Only under a decision of one's own.
  foreign key (decision, user_id) references public.demo_decisions (id, user_id) on delete cascade
);

create index demo_decision_notes_of_user on public.demo_decision_notes (user_id, written_at);

-- How often a market could have opened in between: 9:30 in New York on weekdays. It does not know the holidays, so it is
-- never less than how often it really opened.
create function public.demo_decision_opens(since timestamptz, until timestamptz) returns integer
language sql stable
set search_path = ''
as $$
  select count(*)::integer
  from generate_series((since at time zone 'America/New_York')::date::timestamp, until at time zone 'America/New_York', interval '1 day') as day
  where extract(isodow from day) < 6
    and (day + interval '9 hours 30 minutes') at time zone 'America/New_York' > since
    and (day + interval '9 hours 30 minutes') at time zone 'America/New_York' <= until;
$$;

-- Before every new row: the limits, and the moment. Runs with its owner's rights, so that it counts all rows whatever
-- the policies say.
create function public.demo_decisions_new() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One request of a user after the other: the next one counts what this one leaves.
  perform pg_advisory_xact_lock(hashtextextended('demo_decisions ' || new.user_id::text, 0));
  -- The time now and not that of the transaction's start.
  new.decided_at := date_trunc('milliseconds', clock_timestamp());
  if (select count(*) from public.demo_decisions d where d.user_id = new.user_id) >= 1000 then
    raise exception 'There is room for 1000 decisions' using errcode = 'FAL04';
  end if;
  if (select count(*) from public.demo_decisions d where d.user_id = new.user_id and d.decided_at > new.decided_at - interval '1 day') >= 20 then
    raise exception 'There were 20 decisions in a day' using errcode = 'FAL05';
  end if;
  return new;
end;
$$;

create function public.demo_decision_notes_new() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('demo_decisions ' || new.user_id::text, 0));
  new.written_at := date_trunc('milliseconds', clock_timestamp());
  if (select count(*) from public.demo_decision_notes n where n.user_id = new.user_id and n.decision = new.decision) >= 20 then
    raise exception 'There is room for 20 notes' using errcode = 'FAL06';
  end if;
  return new;
end;
$$;

-- What was decided stays as it is, whoever asks: also for the functions below and for a program with every right. What
-- was added once stays as well.
create function public.demo_decisions_keep() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.user_id, new.cik, new.side, new.size, new.days, new.reason, new.wrong_kind, new.wrong_value, new.accession, new.decided_at)
    is distinct from (old.id, old.user_id, old.cik, old.side, old.size, old.days, old.reason, old.wrong_kind, old.wrong_value, old.accession, old.decided_at)
    or (old.taken_back_at is not null and new.taken_back_at is distinct from old.taken_back_at)
    or (old.closed_at is not null and new.closed_at is distinct from old.closed_at)
    or (old.answer is not null and (new.answer, new.answered_at) is distinct from (old.answer, old.answered_at))
  then
    raise exception 'A decision cannot be changed' using errcode = 'FAL07';
  end if;
  return new;
end;
$$;

create function public.demo_decision_notes_keep() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'A note cannot be changed' using errcode = 'FAL07';
end;
$$;

create trigger demo_decisions_new before insert on public.demo_decisions
for each row execute function public.demo_decisions_new();

create trigger demo_decisions_keep before update on public.demo_decisions
for each row execute function public.demo_decisions_keep();

create trigger demo_decision_notes_new before insert on public.demo_decision_notes
for each row execute function public.demo_decision_notes_new();

create trigger demo_decision_notes_keep before update on public.demo_decision_notes
for each row execute function public.demo_decision_notes_keep();

-- The three things a user can still do. Each says whether it was done, and none works for somebody else's decision.

-- Only until the next open: before it nobody knows the price it would have had. The row stays, with the moment.
create function public.take_back_demo_decision(decision uuid) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  moment constant timestamptz := date_trunc('milliseconds', clock_timestamp());
begin
  update public.demo_decisions d set taken_back_at = moment
  where d.id = decision and d.user_id = auth.uid() and d.taken_back_at is null and d.closed_at is null and d.answer is null
    and public.demo_decision_opens(d.decided_at, moment) = 0;
  return found;
end;
$$;

-- From the first open on: it ends at the next one after this moment.
create function public.close_demo_decision(decision uuid) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  moment constant timestamptz := date_trunc('milliseconds', clock_timestamp());
begin
  update public.demo_decisions d set closed_at = moment
  where d.id = decision and d.user_id = auth.uid() and d.taken_back_at is null and d.closed_at is null and d.answer is null
    and public.demo_decision_opens(d.decided_at, moment) > 0;
  return found;
end;
$$;

-- Once, and only when the time is over: after the open that ends it, or the one after it was closed early. This database
-- knows no holidays, so it may be some days early; the page waits until the position is closed.
create function public.answer_demo_decision(decision uuid, held text) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  moment constant timestamptz := date_trunc('milliseconds', clock_timestamp());
begin
  update public.demo_decisions d set answer = held, answered_at = moment
  where d.id = decision and d.user_id = auth.uid() and d.taken_back_at is null and d.answer is null and held is not null
    and (public.demo_decision_opens(d.decided_at, moment) > d.days or (d.closed_at is not null and public.demo_decision_opens(d.closed_at, moment) > 0));
  return found;
end;
$$;

revoke all on function public.demo_decision_opens(timestamptz, timestamptz), public.demo_decisions_new(), public.demo_decision_notes_new(), public.demo_decisions_keep(), public.demo_decision_notes_keep() from public, anon, authenticated;
revoke all on function public.take_back_demo_decision(uuid), public.close_demo_decision(uuid), public.answer_demo_decision(uuid, text) from public, anon, authenticated;
grant execute on function public.take_back_demo_decision(uuid), public.close_demo_decision(uuid), public.answer_demo_decision(uuid, text) to authenticated;

alter table public.demo_decisions enable row level security;
alter table public.demo_decision_notes enable row level security;

-- Signed-in users: their own rows, to read and to add. No right to change or to delete one.
revoke all on table public.demo_decisions, public.demo_decision_notes from public, anon, authenticated;
grant select on table public.demo_decisions, public.demo_decision_notes to authenticated;
grant insert (cik, side, size, days, reason, wrong_kind, wrong_value, accession) on table public.demo_decisions to authenticated;
grant insert (decision, body) on table public.demo_decision_notes to authenticated;

create policy "Read own decisions" on public.demo_decisions
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Decide for oneself" on public.demo_decisions
for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "Read own notes" on public.demo_decision_notes
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Write own notes" on public.demo_decision_notes
for insert to authenticated with check ((select auth.uid()) = user_id);

commit;

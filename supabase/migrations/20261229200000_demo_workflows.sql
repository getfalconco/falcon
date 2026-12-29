-- Workflows in the account. demo_workflows has one row for each workflow: the JSON of apps/web/app/app/workflows/model.ts.
-- demo_workflow_times has one row for each time a workflow was on, with the boxes it had then. Virtual trades are counted
-- from those moments, so users can read them and never write them: this database sets them by its own clock, whoever
-- saves a workflow and however. Deleting a workflow leaves its times, for what it traded stays.
-- Adds two tables and their functions, and touches nothing older.
-- To undo: supabase/rollbacks/20261229200000_demo_workflows.sql

begin;

create table public.demo_workflows (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9._-]{1,64}$'),
  -- Without the times it was on: those are in the other table.
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 204800 and coalesce(data ->> 'id', '') = id),
  -- The workflow's own version. A change after it was on makes the next one.
  version integer not null generated always as ((data ->> 'version')::integer) stored,
  -- One more with every save. Who saves names the one that was read, so that nobody overwrites a newer one unseen.
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.demo_workflow_times (
  user_id uuid not null references auth.users (id) on delete cascade,
  workflow_id text not null,
  -- Whole milliseconds, as JavaScript has them.
  since timestamptz not null,
  until timestamptz check (until >= since),
  version integer not null,
  -- The workflow's latest name, also after it was deleted.
  name text not null,
  flow jsonb not null check (jsonb_typeof(flow) = 'object' and octet_length(flow::text) <= 204800),
  -- What the page showed last of this time, to tell when corrected data changes it. The only part a user writes, so no
  -- result may be taken from it.
  shown jsonb check (jsonb_typeof(shown) = 'object' and octet_length(shown::text) <= 204800),
  primary key (user_id, workflow_id, since)
);

create unique index demo_workflow_times_running on public.demo_workflow_times (user_id, workflow_id) where until is null;

-- What a flow does: without the notes, and without where its boxes stand. Two that are equal here have the same mark (flow.ts).
create function public.demo_workflow_rules(flow jsonb) returns jsonb
language sql immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'boxes', (select jsonb_agg(box - 'at' order by n) from jsonb_array_elements(flow -> 'boxes') with ordinality as b (box, n) where box ->> 'kind' is distinct from 'note'),
    'lines', (select jsonb_agg(line order by line) from jsonb_array_elements(flow -> 'lines') as l (line))
  );
$$;

-- Whether a market could have opened in between: 9:30 in New York on a weekday. Holidays count as well, which only keeps a
-- time in which nothing happened.
create function public.demo_workflow_opened(since timestamptz, until timestamptz) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select from generate_series((since at time zone 'America/New_York')::date::timestamp, until at time zone 'America/New_York', interval '1 day') as day
    where extract(isodow from day) < 6
      and (day + interval '9 hours 30 minutes') at time zone 'America/New_York' > since
      and (day + interval '9 hours 30 minutes') at time zone 'America/New_York' <= until
  );
$$;

create function public.demo_workflows_touch() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

-- After every save: the limit of workflows, and the times. A time begins when a workflow is on and has the results of its
-- version, and ends when it is turned off, changed or deleted. Runs with its owner's rights, for users have none there.
create function public.demo_workflows_follow() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner constant uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  workflow constant text := case when tg_op = 'DELETE' then old.id else new.id end;
  wanted boolean := false;
  running public.demo_workflow_times;
  moment timestamptz;
begin
  -- One save of a user after the other: the next one counts what this one leaves.
  perform pg_advisory_xact_lock(hashtextextended('demo_workflows ' || owner::text, 0));

  if tg_op = 'INSERT' then
    if (select count(*) from public.demo_workflows w where w.user_id = owner) > 50 then
      raise exception 'There is room for 50 workflows' using errcode = 'FAL01';
    end if;
    -- The id of a deleted one: its times are not this one's.
    if exists (select from public.demo_workflow_times t where t.user_id = owner and t.workflow_id = workflow) then
      raise exception 'This id was used before' using errcode = 'unique_violation';
    end if;
  end if;

  if tg_op <> 'DELETE' then
    wanted := coalesce(new.data -> 'on' = 'true'::jsonb and jsonb_typeof(new.data -> 'ran') = 'object', false);
    update public.demo_workflow_times t set name = left(coalesce(new.data ->> 'name', ''), 200)
    where t.user_id = owner and t.workflow_id = workflow and t.name <> left(coalesce(new.data ->> 'name', ''), 200);
  end if;

  -- The time now and not that of the transaction's start, and never the same moment twice.
  select greatest(date_trunc('milliseconds', clock_timestamp()), max(t.since) + interval '1 millisecond') into moment
  from public.demo_workflow_times t where t.user_id = owner and t.workflow_id = workflow;

  select * into running from public.demo_workflow_times t where t.user_id = owner and t.workflow_id = workflow and t.until is null;
  if found then
    if wanted and running.version = new.version and public.demo_workflow_rules(running.flow) = public.demo_workflow_rules(new.data -> 'flow') then
      return null;
    end if;
    if public.demo_workflow_opened(running.since, moment) then
      update public.demo_workflow_times t set until = moment where t.user_id = owner and t.workflow_id = workflow and t.since = running.since;
    else
      -- Nothing can have happened in it.
      delete from public.demo_workflow_times t where t.user_id = owner and t.workflow_id = workflow and t.since = running.since;
    end if;
  end if;

  if wanted then
    -- Far more than anybody needs, for a time is only kept when the market opened in it.
    if (select count(*) from public.demo_workflow_times t where t.user_id = owner) >= 2000 then
      raise exception 'Workflows were turned on too often' using errcode = 'FAL02';
    end if;
    insert into public.demo_workflow_times (user_id, workflow_id, since, version, name, flow)
    values (owner, workflow, moment, new.version, left(coalesce(new.data ->> 'name', ''), 200), new.data -> 'flow');
  end if;
  return null;
end;
$$;

revoke all on function public.demo_workflow_rules(jsonb), public.demo_workflow_opened(timestamptz, timestamptz), public.demo_workflows_touch(), public.demo_workflows_follow() from public, anon, authenticated;

create trigger demo_workflows_touch before update on public.demo_workflows
for each row execute function public.demo_workflows_touch();

create trigger demo_workflows_follow after insert or update or delete on public.demo_workflows
for each row execute function public.demo_workflows_follow();

alter table public.demo_workflows enable row level security;
alter table public.demo_workflow_times enable row level security;

-- Signed-in users: their own workflows, and of their times only what was shown.
revoke all on table public.demo_workflows, public.demo_workflow_times from public, anon, authenticated;
grant select, delete on table public.demo_workflows to authenticated;
grant insert (user_id, id, data), update (data) on table public.demo_workflows to authenticated;
grant select on table public.demo_workflow_times to authenticated;
grant update (shown) on table public.demo_workflow_times to authenticated;

create policy "Read own workflows" on public.demo_workflows
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Create own workflows" on public.demo_workflows
for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "Change own workflows" on public.demo_workflows
for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "Delete own workflows" on public.demo_workflows
for delete to authenticated using ((select auth.uid()) = user_id);

create policy "Read own workflow times" on public.demo_workflow_times
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Note what was shown" on public.demo_workflow_times
for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

commit;

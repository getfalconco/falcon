-- The companies that an account follows, by SEC's number (cik): a ticker can change or go to another company. The page
-- that saves one looks it up in falcon.companies first. There is no foreign key to that table: it would give an older
-- table a new trigger, and a number that no company has is shown nowhere.
-- Adds one table and its function, and touches nothing older.
-- To undo: supabase/rollbacks/20261230120000_demo_follows.sql

begin;

create table public.demo_follows (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- SEC's numbers have ten digits at most.
  cik bigint not null check (cik between 1 and 9999999999),
  followed_at timestamptz not null default now(),
  primary key (user_id, cik)
);

-- After every new row: the limit. Runs with its owner's rights, so that it counts all rows whatever the policies say.
create function public.demo_follows_limit() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One request of a user after the other: the next one counts what this one leaves.
  perform pg_advisory_xact_lock(hashtextextended('demo_follows ' || new.user_id::text, 0));
  if (select count(*) from public.demo_follows f where f.user_id = new.user_id) > 100 then
    raise exception 'There is room for 100 companies' using errcode = 'FAL03';
  end if;
  return null;
end;
$$;

revoke all on function public.demo_follows_limit() from public, anon, authenticated;

create trigger demo_follows_limit after insert on public.demo_follows
for each row execute function public.demo_follows_limit();

alter table public.demo_follows enable row level security;

-- Signed-in users: their own rows. Only the number is theirs to write; whose it is and since when, this database says.
revoke all on table public.demo_follows from public, anon, authenticated;
grant select, delete on table public.demo_follows to authenticated;
grant insert (cik) on table public.demo_follows to authenticated;

create policy "Read own follows" on public.demo_follows
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Follow for oneself" on public.demo_follows
for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "Stop following" on public.demo_follows
for delete to authenticated using ((select auth.uid()) = user_id);

commit;

-- One demo portfolio per user: the starting cash, the start date and the signals. Every number on the page is
-- computed from these inputs, so no result is stored. Adds one table and one function, and touches nothing older.
-- To undo: supabase/rollbacks/20261226200000_demo_portfolios.sql

begin;

create table public.demo_portfolios (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- Which shape `data` has: SCHEMA_VERSION in apps/web/app/app/demo-portfolio.ts, which checks it on every load.
  schema_version integer not null check (schema_version > 0),
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 524288),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.demo_portfolios_touch() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.demo_portfolios_touch() from public, anon, authenticated;

create trigger demo_portfolios_touch before update on public.demo_portfolios
for each row execute function public.demo_portfolios_touch();

alter table public.demo_portfolios enable row level security;

-- Signed-in users: read, create and change. Nobody deletes a row but the account's own deletion.
revoke all on table public.demo_portfolios from public, anon, authenticated;
grant select on table public.demo_portfolios to authenticated;
grant insert (user_id, schema_version, data), update (schema_version, data) on table public.demo_portfolios to authenticated;

create policy "Read own demo portfolio" on public.demo_portfolios
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Create own demo portfolio" on public.demo_portfolios
for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "Change own demo portfolio" on public.demo_portfolios
for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

commit;

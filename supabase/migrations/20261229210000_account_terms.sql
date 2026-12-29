-- Who agreed to which version of the terms and the privacy page, and that they are 18 or older. One row for each account
-- and version. The time is this database's own; nobody can change or take back a row, only add their own.
-- Adds one table and touches nothing older.
-- To undo: supabase/rollbacks/20261229210000_account_terms.sql

begin;

create table public.account_terms (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The day of the text: TERMS_VERSION in apps/web/lib/terms.ts.
  version date not null,
  adult boolean not null check (adult),
  accepted_at timestamptz not null default now(),
  primary key (user_id, version),
  -- No text is older than the first or from the future. This also keeps the rows of one account few.
  check (version between date '2026-12-29' and (accepted_at at time zone 'UTC')::date + 1)
);

alter table public.account_terms enable row level security;

revoke all on table public.account_terms from public, anon, authenticated;
grant select on table public.account_terms to authenticated;
grant insert (version, adult) on table public.account_terms to authenticated;

create policy "Read own agreements" on public.account_terms
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Agree for oneself" on public.account_terms
for insert to authenticated with check ((select auth.uid()) = user_id);

commit;

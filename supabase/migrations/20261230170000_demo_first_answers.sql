-- What an account answered to the first questions of the web app (apps/web/app/app/first): what it wants to watch and how
-- long it holds a stock. One row for each user, so that the answers are the same on every device and can be changed and
-- deleted on the account page. Which companies somebody knows is not here: those are followed, in demo_follows.
-- No time is kept, for nothing needs it.
-- Adds one table, and touches nothing older.
-- To undo: supabase/rollbacks/20261230170000_demo_first_answers.sql

begin;

create table public.demo_first_answers (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- Null: this question was skipped. Whoever skips both has no row.
  interest text check (interest in ('results', 'insiders', 'buybacks', 'bad')),
  hold text check (hold in ('weeks', 'months')),
  check (interest is not null or hold is not null)
);

alter table public.demo_first_answers enable row level security;

-- Signed-in users: their own row. Whose it is, this database says.
revoke all on table public.demo_first_answers from public, anon, authenticated;
grant select, delete on table public.demo_first_answers to authenticated;
grant insert (interest, hold), update (interest, hold) on table public.demo_first_answers to authenticated;

create policy "Read own answers" on public.demo_first_answers
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Answer for oneself" on public.demo_first_answers
for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "Change own answers" on public.demo_first_answers
for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "Delete own answers" on public.demo_first_answers
for delete to authenticated using ((select auth.uid()) = user_id);

commit;

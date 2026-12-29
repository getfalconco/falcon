-- "Delete my account": deletes the account of whoever calls it, and every row that carries its id. The app has no key with
-- more rights than its user, so the database does it, with its owner's rights and for auth.uid() alone.
-- Adds one function and touches nothing older.
-- To undo: supabase/rollbacks/20261229210100_delete_my_account.sql

begin;

create function public.delete_my_account() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  rest record;
begin
  -- A stolen or forgotten session is not enough: it must have begun just now, which takes the password. A session that is
  -- only refreshed keeps the time it began.
  if me is null or not exists (
    select from auth.sessions s
    where s.user_id = me and s.id::text = auth.jwt() ->> 'session_id' and s.created_at > now() - interval '5 minutes'
  ) then
    raise exception 'Sign in again first' using errcode = 'insufficient_privilege';
  end if;

  -- Sessions, identities, codes and all tables with a foreign key to the account go with it.
  delete from auth.users where id = me;

  -- What Supabase keeps about an account without a foreign key.
  delete from auth.flow_state where user_id = me;
  delete from auth.refresh_tokens where user_id = me::text;
  delete from auth.audit_log_entries where payload ->> 'actor_id' = me::text;

  -- Tables that name an account without a foreign key, older ones and any made later. In the others nothing is left by now.
  for rest in
    select c.oid::regclass as name
    from pg_catalog.pg_attribute a
    join pg_catalog.pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and a.attname = 'user_id' and a.atttypid = 'uuid'::regtype and not a.attisdropped
  loop
    execute format('delete from %s where user_id = $1', rest.name) using me;
  end loop;
end;
$$;

revoke all on function public.delete_my_account() from public, anon, authenticated, service_role;
grant execute on function public.delete_my_account() to authenticated;

commit;

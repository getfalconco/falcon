/** What an account agreed to, and "Delete my account", as SQL: who may do what, and that nothing of a deleted account stays. */

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { migration, rollback } from "./helpers.ts";

const TERMS = "20261229210000_account_terms";
const DELETION = "20261229210100_delete_my_account";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
/** The web app's own tables: every migration that makes something in `public`, also later ones, and those of `falcon`, which some of them add to. */
const PUBLIC = fs
  .readdirSync(new URL("../../../supabase/migrations/", import.meta.url))
  .sort()
  .map((file) => file.replace(/\.sql$/, ""))
  .filter((name) => /create (or replace )?(table|function|view) (if not exists )?(public|falcon)\./i.test(migration(name)));

/**
 * The rights as in the real project (its catalog, read on 29 December 2026): the auth tables belong to
 * supabase_auth_admin, and postgres, here "project", is no superuser, passes row level security, and may read and delete there.
 */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create role supabase_auth_admin nologin; create role project nologin bypassrls createrole;
  create schema auth authorization supabase_auth_admin;
  set role supabase_auth_admin;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz);
  create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade);
  create table auth.one_time_tokens (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade);
  create table auth.refresh_tokens (id bigserial primary key, user_id varchar, session_id uuid references auth.sessions (id) on delete cascade);
  create table auth.flow_state (id uuid primary key default gen_random_uuid(), user_id uuid);
  create table auth.audit_log_entries (id uuid primary key default gen_random_uuid(), payload json);
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  alter table auth.users enable row level security; alter table auth.sessions enable row level security; alter table auth.refresh_tokens enable row level security;
  alter table auth.flow_state enable row level security; alter table auth.audit_log_entries enable row level security;
  grant usage on schema auth to anon, authenticated, service_role, project;
  grant select, insert, update, delete, references on all tables in schema auth to project;
  reset role;
  grant create on database postgres to project; grant all on schema public to project; grant usage on schema public to anon, authenticated, service_role;
  alter default privileges for role project in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role project in schema public grant all on functions to anon, authenticated, service_role;`;

async function database(names = PUBLIC) {
  const pg = new PGlite();
  await pg.exec(SUPABASE);
  const run = async (text: string) => {
    await pg.exec("set role project");
    await pg.exec(text);
    await pg.exec("reset role");
  };
  for (const name of names) await run(migration(name));
  const owner = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows as any[];
  /** One statement as the data API runs it for this person. `session` is the one their token names. */
  const as = async (who: string | null, sql: string, params: unknown[] = [], session = who): Promise<any[]> =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}`);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(who ? { sub: who, session_id: session } : {})]);
      return (await tx.query(sql, params)).rows as any[];
    });
  for (const who of [A, B]) {
    await owner("insert into auth.users values ($1, $2)", [who, `${who}@example.com`]);
    // A session's id is its user's here.
    await owner("insert into auth.sessions values ($1, $2, now())", [who, who]);
    await owner("insert into auth.identities (user_id) values ($1)", [who]);
    await owner("insert into auth.one_time_tokens (user_id) values ($1)", [who]);
    await owner("insert into auth.refresh_tokens (user_id, session_id) values ($1, $2)", [who, who]);
    await owner("insert into auth.flow_state (user_id) values ($1)", [who]);
    await owner("insert into auth.audit_log_entries (payload) values ($1)", [JSON.stringify({ actor_id: who, actor_username: `${who}@example.com` })]);
  }
  return { pg, run, owner, as };
}
type Db = Awaited<ReturnType<typeof database>>;

const agree = (db: Db, who: string | null, version = "2026-12-29") => db.as(who, "insert into account_terms (version, adult) values ($1, true) returning user_id, accepted_at", [version]);
const erase = (db: Db, who: string | null, session = who) => db.as(who, "select public.delete_my_account()", [], session);
const DENIED = /permission denied/;

/** In how many rows of each table this account is still named, in whatever column. */
async function traces(db: Db, who: string) {
  const tables = await db.owner("select oid::regclass::text as name from pg_class where relkind = 'r' and relnamespace in ('public'::regnamespace, 'auth'::regnamespace) order by 1");
  const found: Record<string, number> = {};
  for (const { name } of tables) {
    const [{ n }] = await db.owner(`select count(*)::int as n from ${name} t where t::text like $1`, [`%${who}%`]);
    if (n > 0) found[name] = n;
  }
  return found;
}

/** Old tables that are in the real project and name an account without a foreign key, and one whose rows only go with their account. */
const OLD = `
  create table public.desk_usage (user_id uuid not null, day date);
  create table public.twin_trades (id int, user_id uuid not null references auth.users (id) on delete cascade);
  create function public.twin_trades_guard() returns trigger language plpgsql security definer set search_path = '' as $$
  begin
    if tg_op = 'DELETE' and not exists (select 1 from auth.users u where u.id = old.user_id) then return old; end if;
    raise exception 'twin_trades is the paper book of record';
  end $$;
  create trigger twin_trades_guard before delete or update on public.twin_trades for each row execute function public.twin_trades_guard();`;

async function lived(db: Db) {
  await db.run(OLD);
  for (const who of [A, B]) {
    await agree(db, who);
    await db.as(who, "insert into demo_portfolios (schema_version, data) values (2, '{}')");
    await db.as(who, "insert into demo_follows (cik) values (320193)");
    await db.as(who, "insert into demo_first_answers (interest) values ('results')");
    await db.as(who, "insert into demo_decisions (cik, side, size, days, reason) values (320193, 'buy', 3, 20, 'Its next results will be good')");
    await db.as(who, "insert into demo_decision_notes (decision, body) select id, 'They were' from demo_decisions");
    await db.as(who, "select set_demo_emails('{trades,letter}', 'Europe/Istanbul')");
    await db.owner("insert into demo_email_items (user_id, key, kind, noted_at) values ($1, 'x', 'trades', now())", [who]);
    await db.as(who, "select note_demo_usage('page', 'events'), send_demo_feedback('It is slow', '/events', 'v1', null)");
    await db.owner("insert into desk_usage values ($1, '2026-12-01')", [who]);
    await db.owner("insert into twin_trades values (1, $1)", [who]);
  }
}

test("both migrations go forward, back and forward again, and touch nothing else", async () => {
  const db = await database(["20261226200000_demo_portfolios"]);
  const things = () => db.owner("select relname::text as name, relacl::text as rights from pg_class where relnamespace = 'public'::regnamespace union all select proname::text, proacl::text from pg_proc where pronamespace = 'public'::regnamespace order by 1");
  const before = await things();
  await db.run(migration(TERMS));
  await db.run(migration(DELETION));
  const after = await things();
  assert.equal(after.length, before.length + 3, "a table, its key and a function");
  await db.run(rollback(DELETION));
  await db.run(rollback(TERMS));
  assert.deepEqual(await things(), before);
  await db.run(migration(TERMS));
  await db.run(migration(DELETION));
  assert.deepEqual(await things(), after);
});

test("agreeing: once for each version, for oneself, at the database's time, and for good", async () => {
  const db = await database();
  const [row] = await agree(db, A);
  assert.equal(row.user_id, A);
  assert.ok(Math.abs(Date.now() - new Date(row.accepted_at).getTime()) < 60_000);
  await assert.rejects(agree(db, A), /duplicate key/);
  await assert.rejects(agree(db, null), DENIED);
  await assert.rejects(db.as(A, "insert into account_terms (user_id, version, adult) values ($1, '2026-12-29', true)", [B]), DENIED);
  await assert.rejects(db.as(A, "insert into account_terms (version, adult, accepted_at) values ('2026-12-29', true, '2020-01-01')"), DENIED);
  await assert.rejects(db.as(A, "insert into account_terms (version, adult) values (current_date, false)"), /check constraint/);
  for (const version of ["2026-12-28", "2030-01-01"]) await assert.rejects(agree(db, A, version), /check constraint/);
  for (const sql of ["update account_terms set accepted_at = now()", "update account_terms set adult = true", "delete from account_terms"]) await assert.rejects(db.as(A, sql), DENIED);
  assert.deepEqual(await db.as(B, "select * from account_terms"), []);
  assert.equal((await db.as(A, "select * from account_terms")).length, 1);
});

test("deleting an account leaves nothing of it in any table, and everything of the others", async () => {
  const db = await database();
  await lived(db);
  const [mine, theirs] = [await traces(db, A), await traces(db, B)];
  assert.deepEqual(Object.keys(mine), ["account_terms", "auth.audit_log_entries", "auth.flow_state", "auth.identities", "auth.one_time_tokens", "auth.refresh_tokens", "auth.sessions", "auth.users", "demo_decision_notes", "demo_decisions", "demo_email_items", "demo_email_kinds", "demo_email_settings", "demo_feedback", "demo_first_answers", "demo_follows", "demo_portfolios", "demo_usage", "desk_usage", "twin_trades"]);
  await erase(db, A);
  assert.deepEqual(await traces(db, A), {});
  assert.deepEqual(await traces(db, B), theirs);
  // The token lives on for up to an hour. Nothing can be made with it, and nothing be deleted once more.
  await assert.rejects(db.as(A, "insert into demo_portfolios (schema_version, data) values (2, '{}')"), /foreign key/);
  await assert.rejects(agree(db, A), /foreign key/);
  await assert.rejects(erase(db, A), /Sign in again first/);
  assert.deepEqual(await traces(db, A), {});
});

test("nobody deletes another account, and only a session that began just now deletes its own", async () => {
  const db = await database();
  await lived(db);
  const before = [await traces(db, A), await traces(db, B)];
  await assert.rejects(erase(db, null), DENIED);
  await assert.rejects(erase(db, A, B), /Sign in again first/, "a session of somebody else");
  await assert.rejects(erase(db, A, "no-session"), /Sign in again first/);
  await db.owner("update auth.sessions set created_at = now() - interval '6 minutes'");
  await assert.rejects(erase(db, A), /Sign in again first/);
  await db.owner("update auth.sessions set created_at = null");
  await assert.rejects(erase(db, A), /Sign in again first/);
  for (const role of ["anon", "service_role"]) assert.equal((await db.owner("select has_function_privilege($1, 'public.delete_my_account()', 'execute') as may", [role]))[0].may, false, role);
  for (const sql of ["delete from auth.users", "delete from demo_portfolios"]) await assert.rejects(db.as(A, sql), DENIED);
  assert.deepEqual([await traces(db, A), await traces(db, B)], before);
});

test("when a part of it fails, the whole account stays", async () => {
  const db = await database();
  await lived(db);
  await db.run("create table public.stuck (user_id uuid); create function public.stuck() returns trigger language plpgsql as $$ begin raise exception 'stuck'; end $$; create trigger stuck before delete on public.stuck for each row execute function public.stuck();");
  await db.owner("insert into stuck values ($1)", [A]);
  const before = await traces(db, A);
  await assert.rejects(erase(db, A), /stuck/);
  assert.deepEqual(await traces(db, A), before);
});

test("every table with a user_id goes with its account by itself", async () => {
  const db = await database();
  const rows = await db.owner(`
    select c.relname as name, exists (
      select from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c' and a.attnum = any (k.conkey)
    ) as goes
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attname = 'user_id'`);
  assert.ok(rows.length >= 2);
  assert.deepEqual(rows.filter((row) => !row.goes), []);
});

/** The web app's table of answers to the first questions as SQL: who may do what, and what an answer can be. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { MIGRATIONS, migration, rollback } from "./helpers.ts";

const NAME = "20261230170000_demo_first_answers";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

/** What every Supabase project has. Only as much of it as the table uses. */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  insert into auth.users values ('${A}'), ('${B}');`;

async function database() {
  const pg = new PGlite();
  await pg.exec(SUPABASE);
  for (const m of [...MIGRATIONS, NAME]) await pg.exec(migration(m));
  /** One statement as the data API runs it for this person: their role, and who they are. Null is a visitor without an account. */
  const as = async (who: string | null, sql: string, params: unknown[] = []): Promise<any[]> =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}`);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who ?? ""]);
      return (await tx.query(sql, params)).rows as any[];
    });
  const owner = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows as any[];
  return { pg, as, owner };
}
type Db = Awaited<ReturnType<typeof database>>;

/** As the data API writes what the app saves: the later answers replace the earlier ones. */
const save = (db: Db, who: string | null, interest: string | null, hold: string | null) =>
  db.as(who, "insert into demo_first_answers (interest, hold) values ($1, $2) on conflict (user_id) do update set interest = excluded.interest, hold = excluded.hold", [interest, hold]);
const all = (db: Db, who: string) => db.as(who, "select interest, hold from demo_first_answers");
const DENIED = /permission denied/;

test("the migration adds its table, and the rollback leaves the database as it was", async () => {
  const { pg, owner } = await database();
  const things = () => owner("select 'table' as kind, relname as name from pg_class where relnamespace in ('public'::regnamespace, 'falcon'::regnamespace) union all select 'function', proname from pg_proc where pronamespace = 'public'::regnamespace union all select 'trigger', tgname from pg_trigger where not tgisinternal order by 1, 2");
  const after = await things();
  await pg.exec(rollback(NAME));
  const before = await things();
  assert.deepEqual(before, after.filter((t) => !t.name.includes("first_answers")), "nothing older is touched");
  assert.equal(after.length, before.length + 2, "a table and its key");
  await pg.exec(migration(NAME));
  assert.deepEqual(await things(), after);
});

test("one row for each user, which only they read, change and delete", async () => {
  const db = await database();
  await save(db, A, "insiders", null);
  await save(db, B, "bad", "months");
  await save(db, A, "results", "weeks");
  assert.deepEqual(await all(db, A), [{ interest: "results", hold: "weeks" }]);
  assert.deepEqual(await all(db, B), [{ interest: "bad", hold: "months" }]);
  await db.as(B, "update demo_first_answers set hold = 'weeks'");
  await db.as(B, "delete from demo_first_answers");
  assert.deepEqual([await all(db, A), await all(db, B)], [[{ interest: "results", hold: "weeks" }], []]);
  for (const sql of ["insert into demo_first_answers (user_id, interest) values ($1, 'bad')", "update demo_first_answers set user_id = $1"]) await assert.rejects(db.as(B, sql, [A]), DENIED, sql);
  await db.owner("delete from auth.users where id = $1", [A]);
  assert.deepEqual(await db.owner("select * from demo_first_answers"), []);
});

test("without an account there is nothing, and nothing but the answers of the list can be saved", async () => {
  const db = await database();
  await save(db, A, "results", null);
  for (const sql of ["select * from demo_first_answers", "delete from demo_first_answers", "insert into demo_first_answers (interest) values ('bad')"]) await assert.rejects(db.as(null, sql), DENIED, sql);
  await assert.rejects(db.as(A, "truncate demo_first_answers"), DENIED);
  const wrong: [string | null, string | null][] = [["Apple", null], [null, "days"], ["", "weeks"], [null, null]];
  for (const [interest, hold] of wrong) await assert.rejects(save(db, B, interest, hold), /check constraint/, `${interest} ${hold}`);
  assert.deepEqual(await all(db, B), []);
});

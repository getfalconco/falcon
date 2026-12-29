/** The web app's table of followed companies as SQL: who may do what, its limit, and that a company stays followed when its ticker changes. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { saveCompanies, type CompanyRow } from "../src/companies.ts";
import { serialDb } from "../src/db.ts";
import { MIGRATIONS, migration, rollback } from "./helpers.ts";

const NAME = "20261230120000_demo_follows";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

/** What every Supabase project has. Only as much of it as the table uses. */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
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

/** As the app does it: a second time changes nothing. */
const follow = (db: Db, who: string | null, cik: number) => db.as(who, "insert into demo_follows (cik) values ($1) on conflict (user_id, cik) do nothing returning user_id, cik::int as cik, followed_at", [cik]);
const list = async (db: Db, who: string) => (await db.as(who, "select cik::int as cik from demo_follows order by cik")).map((r) => r.cik);
const DENIED = /permission denied/;

test("the migration adds its table and function, and the rollback leaves the database as it was", async () => {
  const { pg, owner } = await database();
  const things = () => owner("select 'table' as kind, relname as name from pg_class where relnamespace in ('public'::regnamespace, 'falcon'::regnamespace) union all select 'function', proname from pg_proc where pronamespace = 'public'::regnamespace union all select 'trigger', tgname from pg_trigger where not tgisinternal order by 1, 2");
  const after = await things();
  assert.ok(after.some((t) => t.name === "demo_follows"));
  await pg.exec(rollback(NAME));
  const before = await things();
  assert.deepEqual(before, after.filter((t) => !t.name.includes("follow")), "nothing older is touched");
  await pg.exec(migration(NAME));
  assert.deepEqual(await things(), after);
});

test("a second user reads, adds and deletes nothing of the first", async () => {
  const db = await database();
  await follow(db, A, 320193);
  assert.deepEqual(await list(db, B), []);
  assert.deepEqual(await db.as(B, "delete from demo_follows returning cik"), []);
  await assert.rejects(db.as(B, "insert into demo_follows (user_id, cik) values ($1, 1)", [A]), DENIED);
  await follow(db, B, 320193);
  await db.as(B, "delete from demo_follows where cik = 320193");
  assert.deepEqual([await list(db, A), await list(db, B)], [[320193], []]);
});

test("without an account there is nothing at all", async () => {
  const db = await database();
  await follow(db, A, 1);
  for (const sql of ["select * from demo_follows", "delete from demo_follows", "insert into demo_follows (cik) values (2)"]) await assert.rejects(db.as(null, sql), DENIED, sql);
});

test("the clock is the database's, a second time changes nothing, and a row cannot be changed", async () => {
  const db = await database();
  const [row] = await follow(db, A, 1);
  assert.equal(row.user_id, A);
  assert.ok(Math.abs(Date.now() - row.followed_at.getTime()) < 60_000);
  assert.deepEqual(await follow(db, A, 1), []);
  assert.deepEqual((await db.owner("select followed_at from demo_follows"))[0].followed_at, row.followed_at);
  for (const sql of ["insert into demo_follows (cik, followed_at) values (2, '2020-01-01')", "update demo_follows set followed_at = '2020-01-01'", "update demo_follows set cik = 2", "truncate demo_follows", "select demo_follows_limit()"]) await assert.rejects(db.as(A, sql), DENIED, sql);
  for (const cik of [0, -1, 10_000_000_000]) await assert.rejects(follow(db, A, cik), /check constraint/, String(cik));
});

test("a hundred companies each and no more, however they are sent", async () => {
  const db = await database();
  await db.as(A, "insert into demo_follows (cik) select generate_series(1, 99)");
  await assert.rejects(db.as(A, "insert into demo_follows (cik) values (100), (101)"), (e: { code?: string }) => e.code === "FAL03");
  assert.equal((await list(db, A)).length, 99, "all of a request or nothing");
  await follow(db, A, 100);
  await assert.rejects(follow(db, A, 101), (e: { code?: string }) => e.code === "FAL03");
  assert.deepEqual(await follow(db, A, 100), [], "one that is followed already is no problem");
  await follow(db, B, 101);
  // One less makes room for one.
  await db.as(A, "delete from demo_follows where cik = 5");
  await follow(db, A, 101);
  assert.equal((await list(db, A)).length, 100);
});

test("a company stays followed when its ticker changes, and when it leaves the market", async () => {
  const db = await database();
  const jobs = serialDb(async (sql, params) => (await db.pg.query(sql, params as any[])).rows as any[], async () => undefined);
  const company = (cik: number, ticker: string): CompanyRow => ({ cik, name: `Company ${cik}`, ticker, symbols: [ticker], sic: null, sector: null, size_group: "unknown", market_cap_usd_bn: null, size_as_of: null, is_benchmark: false });
  const others = Array.from({ length: 30 }, (_, i) => company(100 + i, `T${i}`));
  await saveCompanies(jobs, [company(1, "OLD"), company(2, "GONE"), ...others], "2026-12-01");
  await follow(db, A, 1);
  await follow(db, A, 2);
  await saveCompanies(jobs, [company(1, "NEW"), ...others], "2026-12-30");
  assert.deepEqual(await list(db, A), [1, 2]);
  const rows = await db.owner("select c.ticker, c.ticker_history -> -1 ->> 'ticker' as last from demo_follows f join falcon.companies c using (cik) order by cik");
  assert.deepEqual(rows, [{ ticker: "NEW", last: "NEW" }, { ticker: null, last: "GONE" }]);
});

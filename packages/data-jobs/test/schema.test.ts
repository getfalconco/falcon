import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { BUCKET, MIGRATIONS, addCompanies, database, migration, rollback } from "./helpers.ts";

const TABLES = ["companies", "events", "lock_results", "locks", "option_snapshots", "packs", "prices", "runs"];
const lock = `insert into falcon.locks (kind, key, payload) values ('observation', $1, '{"a": 1.50}') returning seq, hash, prev_hash`;

test("exactly these tables, each with row level security, and nobody public can read one", async () => {
  const { owner, as } = await database();
  const got = await owner(`select relname, relrowsecurity from pg_class where relnamespace = 'falcon'::regnamespace and relkind = 'r' order by relname`);
  assert.deepEqual(got, TABLES.map((relname) => ({ relname, relrowsecurity: true })));
  for (const role of ["anon", "authenticated", "service_role"])
    for (const t of TABLES) await assert.rejects(as(role, `select 1 from falcon.${t}`), /permission denied for schema falcon/, `${role} ${t}`);
  for (const f of ["reserve_usd(1, 1)", "verify_locks()", "databento_month()"]) await assert.rejects(as("anon", `select falcon.${f}`), /permission denied/);
});

test("the page's role reads and cannot write", async () => {
  const { owner, as } = await database();
  await addCompanies(owner, ["AAA"]);
  assert.equal(((await as("falcon_reader", "select ticker from falcon.companies")) as unknown[]).length, 1);
  await assert.rejects(as("falcon_reader", "insert into falcon.runs (job) values ('events')"), /permission denied/);
  await assert.rejects(as("falcon_reader", "update falcon.companies set name = 'x'"), /permission denied/);
  await assert.rejects(as("falcon_reader", "select falcon.reserve_usd(1, 1)"), /permission denied/);
});

test("locks: every change is refused, for the jobs and for the owner", async () => {
  const { db, owner } = await database();
  await db.query(lock, ["one"]);
  await db.query(`insert into falcon.lock_results (lock_seq, status, payload) values (1, 'ok', '{}')`);
  for (const t of ["locks", "lock_results"]) {
    const set = t === "locks" ? "payload = '{}'" : "status = 'x'";
    await assert.rejects(db.query(`update falcon.${t} set ${set}`), /permission denied/);
    await assert.rejects(db.query(`delete from falcon.${t}`), /permission denied/);
    await assert.rejects(owner(`update falcon.${t} set ${set}`), /insert only: update refused/);
    await assert.rejects(owner(`delete from falcon.${t}`), /insert only: delete refused/);
    await assert.rejects(owner(`truncate falcon.${t} cascade`), /insert only: truncate refused/);
    // The setting that switches ordinary triggers off.
    await owner("set session_replication_role = replica");
    await assert.rejects(owner(`delete from falcon.${t}`), /insert only: delete refused/);
    await owner("set session_replication_role = origin");
  }
  assert.equal((await owner("select count(*)::int as n from falcon.locks"))[0].n, 1);
});

test("locks: each carries the hash before it, the database makes the number and the time, a second one with the same key does nothing", async () => {
  const { db, owner } = await database();
  const a = (await db.query(lock, ["one"]))[0]!;
  const b = (await db.query(lock, ["two"]))[0]!;
  assert.equal(a.prev_hash, "0".repeat(64));
  assert.equal(b.prev_hash, a.hash);
  assert.equal((await db.query(lock.replace("returning", "on conflict (key) do nothing returning"), ["two"])).length, 0);
  await db.query(`insert into falcon.locks (kind, key, payload) select 'view', 'many-' || i, '{}' from generate_series(1, 5) i`);
  assert.deepEqual((await owner("select seq::int from falcon.locks order by seq")).map((r) => r.seq), [1, 2, 3, 4, 5, 6, 7]);
  await assert.rejects(db.query(`insert into falcon.locks (kind, key, payload, locked_at) values ('view', 'old', '{}', '2020-01-01')`), /permission denied/);
  // The owner may send a time and a hash; they are not used.
  await owner(`insert into falcon.locks (seq, kind, key, payload, locked_at, prev_hash, hash) values (99, 'view', 'owner', '{}', '2020-01-01', 'x', 'y')`);
  assert.equal((await owner("select seq::int from falcon.locks where key = 'owner' and locked_at > now() - interval '1 hour'"))[0].seq, 8);
  assert.deepEqual((await db.query("select checked::int, broken_at from falcon.verify_locks()"))[0], { checked: 8, broken_at: null });
});

test("locks: a change made by switching the protection off is found", async () => {
  const { db, owner } = await database();
  for (const k of ["one", "two", "three"]) await db.query(lock, [k]);
  await owner("alter table falcon.locks disable trigger refuse_change");
  await owner(`update falcon.locks set payload = '{"a": 2}' where key = 'two'`);
  assert.equal((await owner("select broken_at::int from falcon.verify_locks()"))[0].broken_at, 2);
  await owner(`update falcon.locks set payload = '{"a": 1.50}' where key = 'two'`);
  assert.equal((await owner("select broken_at from falcon.verify_locks()"))[0].broken_at, null);
  await owner("delete from falcon.locks where key = 'two'");
  assert.equal((await owner("select broken_at::int from falcon.verify_locks()"))[0].broken_at, 3);
});

test("the monthly limit: counted in the database, crashed runs included, last month's not", async () => {
  const { db, owner } = await database();
  const id = async (job: string) => (await db.query(`insert into falcon.runs (job) values ($1) returning id::int`, [job]))[0]!.id as number;
  const take = async (run: number, usd: number) => (await db.query("select falcon.reserve_usd($1, $2) as ok", [run, usd]))[0]!.ok as boolean;
  const a = await id("prices");
  assert.equal(await take(a, 10), true);
  // It crashes here: no end is recorded, and its 10 dollars still count.
  const b = await id("options");
  assert.equal(await take(b, 5.000001), false);
  assert.equal(await take(b, 5), true);
  assert.equal(await take(b, 0.000001), false);
  assert.equal(await take(b, 0), true);
  await db.query("select falcon.release_usd($1, 1)", [b]);
  assert.equal(await take(b, 1), true);
  await assert.rejects(take(b, -1), /no usable price/);
  await assert.rejects(db.query("update falcon.runs set cost_usd = 0"), /permission denied/);
  await assert.rejects(db.query("update falcon.runs set started_at = now()"), /permission denied/);
  await assert.rejects(db.query("delete from falcon.runs"), /permission denied/);
  await owner("update falcon.runs set started_at = started_at - interval '1 month', status = 'failed' where id = $1", [a]);
  assert.equal(await take(b, 10), true);
  assert.equal(await take(b, 0.01), false);
  await assert.rejects(take(a, 0), /not running/);
});

test("the rollback removes everything and the migration can be applied again", async () => {
  const { pg, owner } = await database();
  await owner("select 1");
  for (const m of MIGRATIONS.slice(1).reverse()) await pg.exec(rollback(m));
  assert.deepEqual((await owner("select relname from pg_class where relnamespace = 'falcon'::regnamespace and relkind = 'r' order by 1")).map((r) => r.relname), ["companies", "prices", "runs"]);
  for (const m of MIGRATIONS.slice(1)) await pg.exec(migration(m));
  await pg.exec(rollback(MIGRATIONS[0]!));
  assert.equal((await owner("select 1 from pg_namespace where nspname = 'falcon'")).length, 0);
  assert.equal((await owner("select 1 from pg_roles where rolname like 'falcon%'")).length, 0);
  for (const m of MIGRATIONS) await pg.exec(migration(m));
});

test("the bucket is private", async () => {
  const pg = new PGlite();
  await pg.exec("create schema storage; create table storage.buckets (id text primary key, name text, public boolean default true);");
  await pg.exec(migration(BUCKET));
  assert.deepEqual((await pg.query("select id, public from storage.buckets")).rows, [{ id: "databento-raw", public: false }]);
});

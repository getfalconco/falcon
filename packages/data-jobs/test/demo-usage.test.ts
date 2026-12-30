/** What testers did and said, as SQL: nobody reads or writes for another, floods it or sets its time, and it goes after 90 days. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { serialDb } from "../src/db.ts";
import { nyInstant } from "../src/calendar.ts";
import { deleteOldSiteRows, runDaily } from "../src/jobs.ts";
import { MIGRATIONS, addCompanies, database as plain, deps, fakeDatabento, migration, rollback } from "./helpers.ts";

const NAME = "20261229220000_demo_usage";
const [A, B, OLD] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];

/** What every Supabase project has. Only as much of it as this uses. */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email varchar(255));
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  insert into auth.users values ('${A}', 'Tester@example.com'), ('${B}', 'second@example.com'), ('${OLD}', 'from-the-old-site@example.com');`;

async function database() {
  const pg = new PGlite();
  await pg.exec(SUPABASE);
  for (const m of [...MIGRATIONS, NAME]) await pg.exec(migration(m));
  /** One statement as a role, and as this person where the data API would say so. */
  const run = async (role: string, sql: string, params: unknown[] = [], who = ""): Promise<any[]> =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who]);
      return (await tx.query(sql, params)).rows as any[];
    });
  const as = (who: string | null, sql: string, params?: unknown[]) => run(who ? "authenticated" : "anon", sql, params, who ?? "");
  const owner = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows as any[];
  return { pg, run, as, owner };
}
type Db = Awaited<ReturnType<typeof database>>;

const note = async (db: Db, who: string | null, event: string, page: string | null = null) => (await db.as(who, "select note_demo_usage($1, $2) as ok", [event, page]))[0].ok as boolean;
const send = async (db: Db, who: string | null, body = "It is slow", page = "/events", version = "0ac7633", shot: string | null = null) =>
  (await db.as(who, "select send_demo_feedback($1, $2, $3, $4) as ok", [body, page, version, shot]))[0].ok as boolean;
const jpeg = (bytes: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(bytes - 3)]).toString("base64");
const DENIED = /permission denied/;

test("the rollback leaves the database as it was, and the migration runs again", async () => {
  const { pg, owner } = await database();
  const things = () =>
    owner(`select relname as name from pg_class where relnamespace in ('public'::regnamespace, 'falcon'::regnamespace) union all select proname from pg_proc where pronamespace in ('public'::regnamespace, 'falcon'::regnamespace) order by 1`);
  const after = await things();
  await pg.exec(rollback(NAME));
  const before = await things();
  const bare = new PGlite();
  await bare.exec(SUPABASE);
  for (const m of MIGRATIONS) await bare.exec(migration(m));
  assert.deepEqual(before, (await bare.query(`select relname as name from pg_class where relnamespace in ('public'::regnamespace, 'falcon'::regnamespace) union all select proname from pg_proc where pronamespace in ('public'::regnamespace, 'falcon'::regnamespace) order by 1`)).rows);
  await pg.exec(migration(NAME));
  assert.deepEqual(await things(), after);
});

test("the migration only adds, and neither file touches what was there before", () => {
  // Without comments and the bodies of functions.
  const own = (sql: string) => sql.replace(/--.*$/gm, "").replace(/\$\$[\s\S]*?\$\$/g, "");
  assert.doesNotMatch(own(migration(NAME)), /\b(drop|truncate|rename)\b|^\s*(delete\s+from|update)\b|alter\s+column/im);
  for (const sql of [migration(NAME), rollback(NAME)]) assert.doesNotMatch(own(sql), /falcon\.runs|^\s*delete\s+from/im);
  for (const [, table] of own(migration(NAME)).matchAll(/alter table (\S+)/g)) assert.ok(["public.demo_usage", "public.demo_feedback", "falcon.site_alerts"].includes(table!), table);
});

test("what somebody does is kept as theirs, with this database's time", async () => {
  const db = await database();
  assert.equal(await note(db, A, "page", "events"), true);
  assert.equal(await note(db, A, "company"), true);
  assert.equal(await send(db, B), true);
  assert.deepEqual(await db.owner("select user_id, event, page, created_at > now() - interval '1 minute' as fresh from demo_usage order by id"), [
    { user_id: A, event: "page", page: "events", fresh: true },
    { user_id: A, event: "company", page: null, fresh: true },
    { user_id: B, event: "feedback", page: null, fresh: true },
  ]);
  // It goes with the account.
  await db.owner("delete from auth.users where id = $1", [B]);
  assert.deepEqual([(await db.owner("select 1 from demo_feedback")).length, (await db.owner("select 1 from demo_usage")).length], [0, 2]);
});

test("a tester cannot read another one's rows, nor write for another, nor set the time, nor write past the functions", async () => {
  const db = await database();
  await note(db, A, "page", "events");
  await send(db, A);
  for (const who of [A, B, null]) {
    for (const table of ["demo_usage", "demo_feedback"]) {
      await assert.rejects(db.as(who, `select * from ${table}`), DENIED);
      await assert.rejects(db.as(who, `select count(*) from ${table}`), DENIED);
      await assert.rejects(db.as(who, `delete from ${table}`), DENIED);
      await assert.rejects(db.as(who, `update ${table} set created_at = now() - interval '1 year'`), DENIED);
    }
    await assert.rejects(db.as(who, "insert into demo_usage (user_id, event) values ($1, 'company')", [A]), DENIED);
    await assert.rejects(db.as(who, "insert into demo_usage (event, created_at) values ('company', '2020-01-01')"), DENIED);
    await assert.rejects(db.as(who, "insert into demo_feedback (user_id, body, page, version) values ($1, 'x', '/', 'v')", [A]), DENIED);
    for (const call of ["site_testers('{}', '{}')", "site_screenshot(1)", "claim_site_alert('x', 1)", "delete_old_site_rows()"]) await assert.rejects(db.as(who, `select falcon.${call}`), DENIED, call);
  }
  // The functions have no word for whose it is or when.
  await assert.rejects(db.as(B, "select note_demo_usage(event => 'company', user_id => $1)", [A]), /does not exist/);
  await assert.rejects(db.as(B, "select note_demo_usage(event => 'company', created_at => now())"), /does not exist/);
  await assert.rejects(note(db, null, "company"), DENIED);
  await assert.rejects(send(db, null), DENIED);
  // Signed in by role, but nobody.
  await assert.rejects(db.run("authenticated", "select note_demo_usage('company')"), /Signed out/);
  await assert.rejects(db.run("authenticated", "select send_demo_feedback('x', '/', 'v')"), /Signed out/);
});

test("only the events of the list, a page only where one was opened, and nothing that could be a text or an address", async () => {
  const db = await database();
  for (const [event, page] of [["searched", null], ["", null], ["page", null], ["company", "aapl"], ["page", "/events?q=a"], ["page", "Two Words"], ["page", "a".repeat(31)]] as const) await assert.rejects(note(db, A, event, page), /check constraint/, `${event} ${page}`);
  for (const event of ["signed-in", "company", "workflow-created", "workflow-counted", "workflow-on", "workflow-off", "feedback", "error"]) assert.equal(await note(db, A, event), true, event);
});

test("a flood of events is refused, for one person and for all together", async () => {
  const db = await database();
  for (let i = 0; i < 20; i++) assert.equal(await note(db, A, "error"), true);
  assert.equal(await note(db, A, "error"), false, "20 errors an hour");
  for (let i = 0; i < 40; i++) assert.equal(await note(db, A, "company"), true);
  assert.equal(await note(db, A, "company"), false, "60 a minute");
  assert.equal(await note(db, B, "company"), true, "somebody else is not held back");
  await db.owner("update demo_usage set created_at = now() - interval '2 minutes'");
  assert.equal(await note(db, A, "company"), true);
  await db.owner("insert into demo_usage (user_id, event, created_at) select $1, 'company', now() - interval '3 hours' from generate_series(1, 1000)", [A]);
  assert.equal(await note(db, A, "company"), false, "1000 a day");
  await db.owner("insert into demo_usage (user_id, event, created_at) select $1, 'company', now() - interval '3 hours' from generate_series(1, 19000)", [OLD]);
  assert.equal(await note(db, B, "company"), false, "20,000 a day for everybody");
});

test("feedback: 5 in ten minutes, 20 a day, 100 a day for everybody, and no more than that is kept", async () => {
  const db = await database();
  for (let i = 0; i < 5; i++) assert.equal(await send(db, A), true);
  assert.equal(await send(db, A), false);
  assert.equal(await send(db, B), true);
  await db.owner("update demo_feedback set created_at = now() - interval '1 hour'");
  await db.owner("insert into demo_feedback (user_id, body, page, version, created_at) select $1, 'x', '/', 'v', now() - interval '1 hour' from generate_series(1, 15)", [A]);
  assert.equal(await send(db, A), false, "20 a day");
  await db.owner("insert into demo_feedback (user_id, body, page, version, created_at) select $1, 'x', '/', 'v', now() - interval '1 hour' from generate_series(1, 79)", [OLD]);
  assert.equal(await send(db, B), false, "100 a day for everybody");
  assert.equal((await db.owner("select count(*)::int as n from demo_feedback"))[0].n, 100);
});

test("feedback has a text, a path, a version, and a picture that is a JPEG or none", async () => {
  const db = await database();
  const bad = [
    ["", "/", "v", null], ["  \n ", "/", "v", null], ["x".repeat(4001), "/", "v", null],
    ["x", "events", "v", null], ["x", "/events?q=secret", "v", null], ["x", "/a b", "v", null], ["x", `/${"a".repeat(200)}`, "v", null],
    ["x", "/", "", null], ["x", "/", "<v>", null],
    ["x", "/", "v", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>").toString("base64")],
    ["x", "/", "v", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64")],
    ["x", "/", "v", jpeg(1_000_001)],
  ] as const;
  for (const [i, [body, page, version, shot]] of bad.entries()) await assert.rejects(send(db, A, body, page, version, shot), /check constraint/, `case ${i}`);
  await assert.rejects(send(db, A, "x", "/", "v", "not base64!"), /base64/);
  assert.equal((await db.owner("select 1 from demo_feedback")).length + (await db.owner("select 1 from demo_usage")).length, 0);
  assert.equal(await send(db, A, "x".repeat(4000), "/company/BRK-B", "v", jpeg(1_000_000)), true);
});

test("the owner's page gets the accounts it asks for and no other one, with their days, what they used and what they said", async () => {
  const db = await database();
  await note(db, A, "page", "events");
  await note(db, A, "page", "events");
  await note(db, A, "company");
  await send(db, A, "Hello", "/events", "v1", jpeg(10));
  await note(db, OLD, "company");
  await db.owner("insert into demo_usage (user_id, event, created_at) values ($1, 'signed-in', '2026-12-01 23:59:59+00'), ($1, 'company', '2026-12-02 00:00:00+00')", [A]);
  const ask = (addresses: string[], ids: string[] = []) => db.run("falcon_reader", "select id, email, array(select d::text from unnest(days) d order by d) as days, last_at, used, feedback from falcon.site_testers($1, $2) order by lower(email) desc", [addresses, ids]);
  const [tester, second, ...rest] = await ask(["tester@example.com", "nobody@example.com"], [B]);
  assert.deepEqual(rest, []);
  assert.deepEqual([tester.id, tester.email, tester.days.slice(0, 2), tester.days.length], [A, "Tester@example.com", ["2026-12-01", "2026-12-02"], 3]);
  assert.deepEqual(tester.used, { "signed-in": 1, "page events": 2, company: 2, feedback: 1 });
  assert.deepEqual([tester.feedback.length, tester.feedback[0].body, tester.feedback[0].page, tester.feedback[0].version, tester.feedback[0].screenshot], [1, "Hello", "/events", "v1", true]);
  assert.deepEqual([second.id, second.days, second.last_at, second.used, second.feedback], [B, [], null, {}, []]);
  assert.deepEqual(await ask([]), []);
  const [{ shot }] = await db.run("falcon_reader", "select falcon.site_screenshot($1) as shot", [tester.feedback[0].id]);
  assert.deepEqual([...shot.slice(0, 3)], [0xff, 0xd8, 0xff]);
  // The page's role still reads neither the tables nor the accounts themselves, and cannot delete.
  for (const sql of ["select * from public.demo_usage", "select * from public.demo_feedback", "select * from auth.users", "select * from falcon.site_alerts", "select falcon.delete_old_site_rows()"]) await assert.rejects(db.run("falcon_reader", sql), DENIED, sql);
});

test("the same error may be told once an hour, and then says how often it happened; 20 different ones at most", async () => {
  const db = await database();
  const claim = async (what: string, times = 1) => (await db.run("falcon_reader", "select falcon.claim_site_alert($1, $2) as n", [what, times]))[0].n as number | null;
  await assert.rejects(claim("x".repeat(161)), /check constraint/);
  assert.equal(await claim("Events page: TypeError"), 1);
  for (let i = 0; i < 50; i++) assert.equal(await claim("Events page: TypeError"), null);
  assert.equal(await claim("Events page: TypeError", 7), null);
  assert.equal(await claim("Search: TypeError"), 1, "another one is told");
  await db.owner("update falcon.site_alerts set said_at = said_at - interval '59 minutes'");
  assert.equal(await claim("Events page: TypeError"), null);
  await db.owner("update falcon.site_alerts set said_at = said_at - interval '1 minute'");
  assert.equal(await claim("Events page: TypeError"), 59);
  assert.equal(await claim("Events page: TypeError"), null);
  let told = 0;
  for (let i = 0; i < 40; i++) if ((await claim(`Place ${i}: Error`)) !== null) told++;
  assert.equal(told, 19, "20 an hour with the one above");
});

test("the page's role needs to say that it writes: it does so for this one call", async () => {
  const { pg } = await database();
  await pg.exec("set role falcon_reader; set default_transaction_read_only = on");
  await assert.rejects(pg.query("select falcon.claim_site_alert('x', 1)"), /read-only transaction/);
  await pg.exec("begin read write");
  assert.deepEqual((await pg.query("select falcon.claim_site_alert('x', 1) as n")).rows, [{ n: 1 }]);
  await pg.exec("commit");
});

test("the job deletes what is older than 90 days and nothing newer, and needs no run of its own", async () => {
  const db = await database();
  for (const days of [0, 89, 91]) {
    await db.owner("insert into demo_usage (user_id, event, created_at) values ($1, 'company', now() - make_interval(days => $2))", [A, days]);
    await db.owner("insert into demo_feedback (user_id, body, page, version, created_at) values ($1, $2, '/', 'v', now() - make_interval(days => $3))", [A, `${days} days`, days]);
    await db.owner("insert into falcon.site_alerts (what, said_at) values ($1, now() - make_interval(days => $2))", [`${days} days`, days]);
  }
  const jobs = serialDb(async (sql, params) => (await db.pg.query(sql, params as any[])).rows as any[], async () => undefined);
  await db.pg.exec("set role falcon_jobs");
  const said: string[] = [];
  const sent: string[] = [];
  const d = { db: jobs, log: (line: string) => void said.push(line), send: async (text: string) => void sent.push(text) };
  await deleteOldSiteRows(d);
  await deleteOldSiteRows(d);
  // It can call that function, and see or delete nothing itself.
  for (const sql of ["select * from public.demo_usage", "delete from public.demo_feedback", "select * from falcon.site_alerts"]) await assert.rejects(db.pg.query(sql), DENIED);
  await db.pg.exec("reset role");
  assert.deepEqual([said, sent], [["web app: 3 rows older than 90 days deleted"], []], "with nothing to delete it says nothing");
  assert.deepEqual(await db.owner("select body from demo_feedback order by id"), [{ body: "0 days" }, { body: "89 days" }]);
  assert.deepEqual([(await db.owner("select 1 from demo_usage")).length, (await db.owner("select 1 from falcon.site_alerts")).length], [2, 2]);
  assert.deepEqual(await db.owner("select 1 from falcon.runs"), []);
});

test("without the web app's migration the job deletes nothing and does not fail", async () => {
  const { db } = await plain();
  const said: string[] = [];
  const say = async (line: string) => void said.push(line);
  await deleteOldSiteRows({ db, log: say, send: say });
  assert.deepEqual(said, []);
});

test("a deletion that fails is in the log each time, on Discord once a day, and stops nothing after it", async () => {
  const { db, owner } = await plain();
  await owner("create function falcon.delete_old_site_rows() returns integer language plpgsql as $$ begin raise exception 'stuck'; end $$");
  const said: string[] = [];
  const sent: string[] = [];
  const d = { db, log: (line: string) => void said.push(line), send: async (text: string) => void sent.push(text) };
  for (let hour = 0; hour < 24; hour++) await deleteOldSiteRows({ ...d, nowMs: nyInstant("2026-12-22", hour * 60 + 5) });
  assert.deepEqual([said.length, new Set(said).size, said[0]], [24, 1, "web app: deleting rows older than 90 days failed: stuck"]);
  assert.deepEqual(sent, ["Falcon data: what the web app keeps for 90 days could not be deleted. stuck"]);
  // Discord does not answer either.
  await deleteOldSiteRows({ ...d, nowMs: nyInstant("2026-12-22", 9 * 60), send: () => Promise.reject(new Error("Discord could not be reached")) });
  assert.equal(said.at(-1), "alert: Discord could not be reached");
  // The whole job goes on and buys the prices of the day.
  await addCompanies(owner, ["AAA"]);
  await runDaily(deps(db, fakeDatabento({ newest: "2026-12-21" }), { nowMs: nyInstant("2026-12-22", 65), options: { calendar: (async () => ({ events: [], reports: [] })) as never } }));
  assert.ok((await owner("select 1 from falcon.runs where job = 'prices' and status = 'ok'")).length > 0);
});

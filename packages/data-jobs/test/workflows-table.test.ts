/** The web app's workflows table as SQL: who may do what, its limits, and that nobody but the database sets when a workflow was on. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { migration, rollback } from "./helpers.ts";

const NAME = "20261229200000_demo_workflows";
const PORTFOLIOS = "20261226200000_demo_portfolios";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

/** What every Supabase project has. Only as much of it as the tables use. */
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
  await pg.exec(migration(PORTFOLIOS));
  await pg.exec(migration(NAME));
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

const flow = (days = 20, more: object = {}) => ({
  boxes: [{ id: "e", kind: "event", event: "late" }, { id: "a", kind: "action", do: "short", size: 5, days, lossLimit: null, ...more }],
  lines: [{ from: "e", to: "a" }],
});
const RAN = { trades: 40, result: 0.01, against: null, through: "2026-12-24" };
const workflow = (id = "w-1", more: object = {}) => ({ schema: 5, id, name: "Late", on: false, version: 1, ran: null, flow: flow(), history: [], tested: [], ...more });
const on = (id = "w-1", more: object = {}) => workflow(id, { on: true, ran: RAN, ...more });

const add = (db: Db, who: string | null, w: { id: string }) => db.as(who, "insert into demo_workflows (id, data) values ($1, $2) returning id, version, revision", [w.id, JSON.stringify(w)]);
const change = (db: Db, who: string | null, w: { id: string }) => db.as(who, "update demo_workflows set data = $2 where id = $1 returning version, revision", [w.id, JSON.stringify(w)]);
const times = (db: Db, id = "w-1") => db.owner("select version, name, flow, since, until, shown from demo_workflow_times where workflow_id = $1 order by since", [id]);
/** Moves what is there into the past, as the days would. A user cannot. */
const daysPass = (db: Db, days: number) => db.owner("update demo_workflow_times set since = since - make_interval(days => $1), until = until - make_interval(days => $1)", [days]);
const DENIED = /permission denied/;

test("the migration adds its tables, and the rollback leaves the database as it was", async () => {
  const { pg, owner } = await database();
  const things = () => owner("select 'table' as kind, relname as name from pg_class where relnamespace = 'public'::regnamespace union all select 'function', proname from pg_proc where pronamespace = 'public'::regnamespace order by 1, 2");
  const after = await things();
  assert.ok(after.some((t) => t.name === "demo_workflows") && after.some((t) => t.name === "demo_workflow_times"));
  await owner("insert into demo_portfolios (user_id, schema_version, data) values ($1, 2, '{}')", [A]);
  await pg.exec(rollback(NAME));
  const before = await things();
  assert.deepEqual(before.filter((t) => t.name.includes("workflow")), []);
  assert.deepEqual(before, after.filter((t) => !t.name.includes("workflow")));
  assert.equal((await owner("select * from demo_portfolios")).length, 1, "nothing older is touched");
  // And once more forward: nothing was left behind.
  await pg.exec(migration(NAME));
  assert.deepEqual(await things(), after);
});

test("a second user reads, changes, adds and deletes nothing of the first", async () => {
  const db = await database();
  await add(db, A, on());
  const all = "select * from demo_workflows";
  assert.equal((await db.as(A, all)).length, 1);
  assert.deepEqual(await db.as(B, all), []);
  assert.deepEqual(await db.as(B, "select * from demo_workflow_times"), []);
  assert.deepEqual(await change(db, B, on("w-1", { name: "Mine" })), []);
  assert.deepEqual(await db.as(B, "delete from demo_workflows returning id"), []);
  assert.deepEqual(await db.as(B, `update demo_workflow_times set shown = '{}' returning since`), []);
  await assert.rejects(db.as(B, "insert into demo_workflows (user_id, id, data) values ($1, 'w-2', $2)", [A, JSON.stringify(workflow("w-2"))]), /row-level security/);
  // Nor hands one over.
  await assert.rejects(db.as(A, "update demo_workflows set user_id = $1", [B]), DENIED);
  // The same id is another workflow for another user.
  await add(db, B, workflow());
  const [row] = await db.as(A, "select data from demo_workflows");
  assert.equal(row.data.name, "Late");
  assert.equal((await times(db)).length, 1);
});

test("without an account there is nothing at all", async () => {
  const db = await database();
  await add(db, A, on());
  for (const sql of ["select * from demo_workflows", "select * from demo_workflow_times", "delete from demo_workflows", "update demo_workflows set data = data", "update demo_workflow_times set shown = null"]) await assert.rejects(db.as(null, sql), DENIED, sql);
  await assert.rejects(add(db, null, workflow("w-2")), DENIED);
});

test("the clock is the database's: a user can set, move or delete no moment, also by asking the data API directly", async () => {
  const db = await database();
  const start = Date.now();
  // Moments in the JSON are only words.
  await add(db, A, on("w-1", { followed: [{ since: "2020-01-02T15:00:00.000Z" }], since: "2020-01-02T15:00:00.000Z" }));
  const [first] = await times(db);
  assert.ok(first.since.getTime() >= start && first.since.getTime() <= Date.now(), String(first.since));
  assert.equal(first.until, null);
  for (const sql of [
    "update demo_workflow_times set since = '2020-01-02'",
    "update demo_workflow_times set until = '2020-01-02'",
    "update demo_workflow_times set flow = '{}'",
    "update demo_workflow_times set version = 7",
    "update demo_workflow_times set name = 'x'",
    "delete from demo_workflow_times",
    "truncate demo_workflow_times",
    `insert into demo_workflow_times (user_id, workflow_id, since, version, name, flow) values ('${A}', 'w-9', '2020-01-02', 1, 'x', '{}')`,
    "update demo_workflows set revision = 1",
    "update demo_workflows set version = 1",
    "update demo_workflows set created_at = '2020-01-02'",
    "insert into demo_workflows (id, data, created_at) values ('w-9', '{\"id\":\"w-9\",\"version\":1}', '2020-01-02')",
    "select demo_workflow_opened(now(), now())",
    "alter table demo_workflows disable trigger all",
    "set session_replication_role = replica",
  ]) await assert.rejects(db.as(A, sql), /permission denied|must be owner|can only be updated to DEFAULT/, sql);
  assert.deepEqual(await times(db), [first]);
  // Saved again with an earlier moment, it is still the same time on.
  await change(db, A, on("w-1", { followed: [{ since: "2020-01-02T15:00:00.000Z" }] }));
  assert.deepEqual(await times(db), [first]);
});

test("a time on keeps its boxes: other boxes start another one, now, whatever version they claim to be", async () => {
  const db = await database();
  await add(db, A, on());
  await daysPass(db, 7);
  const [was] = await times(db);
  await change(db, A, on("w-1", { flow: flow(40) }));
  const [old, next, ...more] = await times(db);
  assert.equal(more.length, 0);
  assert.deepEqual([old.since, old.flow], [was.since, flow(20)]);
  assert.deepEqual(old.until, next.since, "one ends as the other begins");
  assert.ok(Date.now() - next.since.getTime() < 60_000);
  assert.deepEqual([next.until, next.flow], [null, flow(40)]);
  // A new number alone does the same.
  await daysPass(db, 7);
  await change(db, A, on("w-1", { version: 2, flow: flow(40) }));
  assert.deepEqual((await times(db)).map((t) => [t.version, t.until === null]), [[1, false], [1, false], [2, true]]);
});

test("moving boxes, a note, another order of the lines and a new name change nothing about it", async () => {
  const db = await database();
  await add(db, A, on());
  await daysPass(db, 7);
  const [was] = await times(db);
  const { boxes, lines } = flow();
  await change(db, A, on("w-1", { name: "Another", flow: { boxes: [...boxes.map((b) => ({ ...b, at: { x: 1, y: 2 } })), { id: "n", kind: "note", text: "x" }], lines } }));
  assert.deepEqual(await times(db), [{ ...was, name: "Another" }]);
  const two = [{ from: "e", to: "a" }, { from: "f", to: "a" }];
  const more = [...boxes, { id: "f", kind: "event", event: "impairment" }];
  await change(db, A, on("w-1", { version: 2, flow: { boxes: more, lines: two } }));
  const before = await times(db);
  await change(db, A, on("w-1", { version: 2, flow: { boxes: more, lines: two.toReversed() } }));
  assert.deepEqual(await times(db), before);
});

test("off ends it, on again starts anew, and a deleted workflow leaves its times", async () => {
  const db = await database();
  await add(db, A, on());
  await daysPass(db, 7);
  await change(db, A, workflow("w-1", { ran: RAN }));
  const [first] = await times(db);
  assert.ok(first.until !== null && Date.now() - first.until.getTime() < 60_000);
  await change(db, A, on());
  assert.equal((await times(db)).length, 2);
  await daysPass(db, 7);
  await change(db, A, on("w-1", { name: "Last name" }));
  assert.equal((await db.as(A, "delete from demo_workflows where id = 'w-1' returning id")).length, 1);
  const left = await db.as(A, "select name, until, flow from demo_workflow_times order by since");
  assert.deepEqual(left.map((t) => [t.name, t.until !== null, t.flow]), [["Last name", true, flow()], ["Last name", true, flow()]]);
  // Its id is not used again: the times would become another workflow's.
  await assert.rejects(add(db, A, workflow()), /used before/);
  await add(db, B, workflow());
});

test("without results or while it is off nothing begins", async () => {
  const db = await database();
  for (const [i, more] of [{ on: true }, { on: false, ran: RAN }, { on: "true", ran: RAN }, { on: true, ran: "yes" }].entries()) {
    await add(db, A, workflow(`w-${i}`, more));
    assert.deepEqual(await times(db, `w-${i}`), []);
  }
  // From its first result on.
  await change(db, A, on("w-0"));
  assert.equal((await times(db, "w-0")).length, 1);
});

test("a time in which no market opened leaves nothing", async () => {
  const db = await database();
  const opened = async (since: string, until: string) => (await db.owner("select demo_workflow_opened($1, $2) as is", [since, until]))[0].is;
  // The same as openedBetween in the web app: after the first moment, up to and with the last.
  assert.equal(await opened("2026-12-28T14:29:59Z", "2026-12-28T14:30:00Z"), true);
  assert.equal(await opened("2026-12-28T14:30:00Z", "2026-12-29T14:29:59Z"), false);
  assert.equal(await opened("2026-12-26T00:00:00Z", "2026-12-28T14:29:00Z"), false, "a weekend");
  assert.equal(await opened("2026-07-06T13:29:00Z", "2026-07-06T13:30:00Z"), true, "summer time");
  assert.equal(await opened("2026-12-26T00:00:00Z", "2027-02-01T00:00:00Z"), true);
  // On and off again at once, many times.
  await add(db, A, on());
  await db.owner("update demo_workflow_times set since = date_trunc('milliseconds', clock_timestamp())");
  for (let i = 0; i < 20; i++) await change(db, A, i % 2 ? on() : workflow("w-1", { ran: RAN }));
  assert.ok((await times(db)).length <= 2);
});

test("50 workflows for a user, also when they come in one statement, and deleting makes room", async () => {
  const db = await database();
  const many = (from: number, to: number) => db.as(A, "insert into demo_workflows (id, data) select 'w-' || i, jsonb_build_object('id', 'w-' || i, 'version', 1) from generate_series($1::int, $2::int) i", [from, to]);
  await assert.rejects(many(1, 51), (e: any) => e.code === "FAL01");
  await many(1, 50);
  await assert.rejects(add(db, A, workflow("w-51")), (e: any) => e.code === "FAL01");
  await change(db, A, workflow("w-50", { name: "Still changed" }));
  await add(db, B, workflow("w-51"));
  // One that was on does not take a place once it is deleted.
  await change(db, A, on("w-50"));
  await daysPass(db, 7);
  await db.as(A, "delete from demo_workflows where id = 'w-50'");
  assert.equal((await times(db, "w-50")).length, 1);
  await add(db, A, workflow("w-51"));
});

test("200 KB for a workflow, and only what looks like one", async () => {
  const db = await database();
  await add(db, A, workflow("w-1", { name: "x".repeat(200_000) }));
  await assert.rejects(change(db, A, workflow("w-1", { name: "x".repeat(205_000) })), /check constraint/);
  await assert.rejects(add(db, A, workflow("w-2", { name: "x".repeat(205_000) })), /check constraint/);
  const raw = (id: string, data: string) => db.as(A, "insert into demo_workflows (id, data) values ($1, $2)", [id, data]);
  await assert.rejects(raw("w-3", '{"id":"w-4","version":1}'), /check constraint/);
  await assert.rejects(raw("w-3", '{"version":1}'), /check constraint/);
  await assert.rejects(raw("w-3", '{"id":"w-3"}'), /null value/);
  await assert.rejects(raw("w-3", "[]"), /null value|check constraint/);
  await assert.rejects(raw("a b", '{"id":"a b","version":1}'), /check constraint/);
  await assert.rejects(raw("w-3", '{"id":"w-3","version":1,"on":true,"ran":{}}'), /null value/);
  await change(db, A, on("w-1"));
  await assert.rejects(db.as(A, "update demo_workflow_times set shown = '5'"), /check constraint/);
  await assert.rejects(db.as(A, "update demo_workflow_times set shown = jsonb_build_object('a', repeat('x', 205000))"), /check constraint/);
});

test("a save names what it was read as: the second one on the same revision changes nothing", async () => {
  const db = await database();
  assert.equal((await add(db, A, workflow()))[0].revision, 1);
  const save = (revision: number, name: string) => db.as(A, "update demo_workflows set data = $2 where id = 'w-1' and revision = $1 returning revision", [revision, JSON.stringify(workflow("w-1", { name }))]);
  assert.deepEqual(await save(1, "First"), [{ revision: 2 }]);
  assert.deepEqual(await save(1, "Second"), []);
  assert.equal((await db.as(A, "select data->>'name' as name from demo_workflows"))[0].name, "First");
});

test("what was shown is noted by its user and is no save", async () => {
  const db = await database();
  await add(db, A, on());
  await db.as(A, `update demo_workflow_times set shown = '{"seen":{}}' where workflow_id = 'w-1'`);
  assert.deepEqual((await times(db))[0].shown, { seen: {} });
  assert.equal((await db.as(A, "select revision from demo_workflows"))[0].revision, 1);
});

test("an account that is deleted takes everything along, also one that is on", async () => {
  const db = await database();
  await add(db, A, on());
  await daysPass(db, 7);
  await add(db, B, on());
  await db.owner("delete from auth.users where id = $1", [A]);
  assert.deepEqual((await db.owner("select user_id from demo_workflows union all select user_id from demo_workflow_times")).map((r) => r.user_id), [B, B]);
});

/** The web app's tables of trades by hand as SQL: whose they are, whose clock counts, and that nobody changes or deletes what was decided and why. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { migration, rollback } from "./helpers.ts";

const NAME = "20261230140000_demo_decisions";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const WHY = "The market forgets how good its next results will be.";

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
  // An older table of the app, to see that it is left alone.
  await pg.exec(migration("20261230120000_demo_follows"));
  await pg.exec(migration(NAME));
  /** One statement as the data API runs it for this person: their role, and who they are. Null is a visitor without an account. */
  const as = async (who: string | null, sql: string, params: unknown[] = []): Promise<any[]> =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}`);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who ?? ""]);
      return (await tx.query(sql, params)).rows as any[];
    });
  const owner = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows as any[];
  /** As if it had been decided at another time: only with the triggers off, which nobody but the database's owner can do. */
  const move = async (id: string, column: string, to: string) => {
    await pg.exec("alter table demo_decisions disable trigger user");
    await owner(`update demo_decisions set ${column} = ${to} where id = $1`, [id]);
    await pg.exec("alter table demo_decisions enable trigger user");
  };
  return { pg, as, owner, move };
}
type Db = Awaited<ReturnType<typeof database>>;

const DECISION = { cik: 320193, side: "buy", size: 3, days: 20, reason: WHY };
async function decide(db: Db, who: string | null, more: Record<string, unknown> = {}): Promise<string> {
  const row = Object.entries({ ...DECISION, ...more });
  const [{ id }] = await db.as(who, `insert into demo_decisions (${row.map(([k]) => k).join(", ")}) values (${row.map((_, i) => `$${i + 1}`).join(", ")}) returning id`, row.map(([, v]) => v));
  return id;
}
const act = async (db: Db, who: string | null, call: string, params: unknown[]) => (await db.as(who, `select ${call} as done`, params))[0].done as boolean;
const takeBack = (db: Db, who: string | null, id: string) => act(db, who, "take_back_demo_decision($1)", [id]);
const close = (db: Db, who: string | null, id: string) => act(db, who, "close_demo_decision($1)", [id]);
const answer = (db: Db, who: string | null, id: string, held = "yes") => act(db, who, "answer_demo_decision($1, $2)", [id, held]);
const DENIED = /permission denied/;
const code = (is: string) => (e: { code?: string }) => e.code === is;
const isNow = (at: Date) => assert.ok(Math.abs(Date.now() - at.getTime()) < 60_000, String(at));

test("the migration adds its tables and functions, and the rollback leaves the database as it was", async () => {
  const { pg, owner } = await database();
  const things = () => owner("select 'table' as kind, relname as name, relacl::text as rights from pg_class where relnamespace = 'public'::regnamespace union all select 'function', proname, proacl::text from pg_proc where pronamespace = 'public'::regnamespace union all select 'trigger', tgname, null from pg_trigger where not tgisinternal order by 1, 2");
  const after = await things();
  await pg.exec(rollback(NAME));
  const before = await things();
  assert.deepEqual(before, after.filter((t) => !t.name.includes("decision")), "nothing older is touched");
  assert.ok(before.some((t) => t.name === "demo_follows"));
  await pg.exec(migration(NAME));
  assert.deepEqual(await things(), after);
});

test("the moment is the database's, and nothing of what was decided can be changed or deleted, by nobody", async () => {
  const db = await database();
  const id = await decide(db, A, { wrong_kind: "price", wrong_value: 10, accession: "0000320193-26-000001" });
  const all = async () => (await db.owner("select * from demo_decisions"))[0];
  const before = await all();
  assert.equal(before.user_id, A);
  isNow(before.decided_at);

  // A direct call of the data API, as the signed-in user.
  for (const set of ["reason = 'I knew it all along, of course.'", "decided_at = '2020-01-01'", "size = 1", "days = 1", "side = 'short'", "cik = 1", "wrong_value = 50", "accession = null", "answer = 'yes'", "taken_back_at = now()", "closed_at = now()"]) await assert.rejects(db.as(A, `update demo_decisions set ${set}`), DENIED, set);
  for (const sql of ["delete from demo_decisions", "truncate demo_decisions cascade", "alter table demo_decisions disable trigger user"]) await assert.rejects(db.as(A, sql), /permission denied|must be owner/, sql);
  for (const column of ["decided_at", "taken_back_at", "closed_at", "answered_at"]) await assert.rejects(db.as(A, `insert into demo_decisions (cik, side, size, days, reason, ${column}) values (1, 'buy', 1, 1, $1, '2020-01-01')`, [WHY]), DENIED, column);
  await assert.rejects(db.as(A, "insert into demo_decisions (cik, side, size, days, reason, answer) values (1, 'buy', 1, 1, $1, 'yes')", [WHY]), DENIED);
  await assert.rejects(db.as(A, "insert into demo_decisions (id, cik, side, size, days, reason) values (gen_random_uuid(), 1, 'buy', 1, 1, $1)", [WHY]), DENIED);
  await assert.rejects(db.as(A, "select demo_decision_opens(now(), now())"), DENIED);

  // Not even whoever has every right on the table.
  for (const set of ["reason = 'I knew it all along, of course.'", "decided_at = '2020-01-01'", "size = 1", "days = 1", "side = 'short'", "cik = 1", "wrong_kind = null, wrong_value = null", `user_id = '${B}'`]) await assert.rejects(db.owner(`update demo_decisions set ${set}`), code("FAL07"), set);
  await assert.rejects(db.pg.transaction(async (tx) => (await tx.exec("set local role service_role"), tx.exec("update demo_decisions set reason = 'I knew it all along, of course.'"))), code("FAL07"));
  assert.deepEqual(await all(), before);
  assert.equal(before.id, id);
});

test("a reason of 15 to 500 characters, and every other number within its limits", async () => {
  const db = await database();
  await decide(db, A, { reason: "x".repeat(15) });
  await decide(db, A, { reason: "x".repeat(500) });
  await decide(db, A, { size: 0.5, days: 1 });
  await decide(db, A, { size: 5, days: 120, side: "short", wrong_kind: "self" });
  const wrong: Record<string, unknown>[] = [
    ...["", "x".repeat(14), "x".repeat(501), " ".repeat(20), `${" ".repeat(10)}too short`, `too${" ".repeat(20)}short`].map((reason) => ({ reason })),
    ...[{ size: 0.4 }, { size: 5.1 }, { days: 0 }, { days: 121 }, { side: "hold" }, { cik: 0 }, { accession: "1" }],
    ...[{ wrong_kind: "price" }, { wrong_kind: "sales", wrong_value: 5 }, { wrong_value: 5 }, { wrong_kind: "price", wrong_value: 0.5 }, { wrong_kind: "price", wrong_value: 51 }, { wrong_kind: "moon" }],
  ];
  for (const more of wrong) await assert.rejects(decide(db, A, more), /check constraint/, JSON.stringify(more));
  await assert.rejects(decide(db, A, { reason: null }), /not-null/);
});

test("a second user reads and changes nothing of the first, and a visitor has nothing at all", async () => {
  const db = await database();
  const id = await decide(db, A);
  await db.as(A, "insert into demo_decision_notes (decision, body) values ($1, 'Mine')", [id]);
  for (const table of ["demo_decisions", "demo_decision_notes"]) assert.deepEqual(await db.as(B, `select * from ${table}`), []);
  await db.move(id, "decided_at", "decided_at - interval '40 days'");
  assert.deepEqual([await takeBack(db, B, id), await close(db, B, id), await answer(db, B, id)], [false, false, false]);
  await assert.rejects(db.as(B, "insert into demo_decision_notes (decision, body) values ($1, 'Not mine')", [id]), /foreign key/);
  await assert.rejects(db.as(B, "insert into demo_decisions (user_id, cik, side, size, days, reason) values ($1, 1, 'buy', 1, 1, $2)", [A, WHY]), DENIED);
  await assert.rejects(decide(db, null), DENIED);
  for (const sql of ["select * from demo_decisions", "select * from demo_decision_notes", `select take_back_demo_decision('${id}')`, `select close_demo_decision('${id}')`, `select answer_demo_decision('${id}', 'yes')`]) await assert.rejects(db.as(null, sql), DENIED, sql);
});

/** 9:30 in New York of the last weekday that has begun by now, and moments around it, by the database's own calendar. */
const LAST_OPEN = `(select max(day + interval '9 hours 30 minutes') at time zone 'America/New_York' from generate_series(date_trunc('day', now() at time zone 'America/New_York') - interval '7 days', now() at time zone 'America/New_York', interval '1 day') as day
  where extract(isodow from day) < 6 and (day + interval '9 hours 30 minutes') at time zone 'America/New_York' <= now())`;

test("it can be taken back until the next open and not later, and it stays in the list", async () => {
  const db = await database();
  const id = await decide(db, A);
  await db.move(id, "decided_at", `${LAST_OPEN} + interval '1 millisecond'`);
  assert.equal(await close(db, A, id), false, "it is not open yet");
  assert.equal(await takeBack(db, A, id), true);
  assert.equal(await takeBack(db, A, id), false);
  const [row] = await db.as(A, "select * from demo_decisions");
  isNow(row.taken_back_at);
  assert.equal(row.reason, WHY);
  assert.deepEqual([await close(db, A, id), await answer(db, A, id)], [false, false]);
  await assert.rejects(db.owner("update demo_decisions set taken_back_at = null"), code("FAL07"));

  const late = await decide(db, A);
  // At the very moment of the open it is too late: that is the price it gets.
  await db.move(late, "decided_at", `${LAST_OPEN} - interval '1 millisecond'`);
  assert.equal(await takeBack(db, A, late), false);
  assert.equal(await close(db, A, late), true);
  assert.equal(await close(db, A, late), false, "once");
  isNow((await db.owner("select closed_at from demo_decisions where id = $1", [late]))[0].closed_at);
  await assert.rejects(db.owner("update demo_decisions set closed_at = '2020-01-01' where closed_at is not null"), code("FAL07"));
});

test("the answer comes once, and only when the time is over", async () => {
  const db = await database();
  const id = await decide(db, A, { days: 5 });
  assert.equal(await answer(db, A, id), false);
  // In at the first weekday, out at the sixth: seven days later is Monday to Monday at the least.
  await db.move(id, "decided_at", `${LAST_OPEN} - interval '6 days 23 hours'`);
  assert.equal(await answer(db, A, id), false);
  await db.move(id, "decided_at", `${LAST_OPEN} - interval '7 days 1 hour'`);
  await assert.rejects(answer(db, A, id, "surely"), /check constraint/);
  assert.equal(await answer(db, A, id, "partly"), true);
  assert.equal(await answer(db, A, id, "yes"), false);
  const [row] = await db.as(A, "select answer, answered_at from demo_decisions");
  assert.equal(row.answer, "partly");
  isNow(row.answered_at);
  await assert.rejects(db.owner("update demo_decisions set answer = 'yes'"), code("FAL07"));

  // One that was closed early waits for the open that ends it.
  const early = await decide(db, A, { days: 100 });
  await db.move(early, "decided_at", "decided_at - interval '10 days'");
  await db.move(early, "closed_at", `${LAST_OPEN} + interval '1 millisecond'`);
  assert.equal(await answer(db, A, early, "no"), false);
  await db.move(early, "closed_at", `${LAST_OPEN} - interval '1 millisecond'`);
  assert.equal(await answer(db, A, early, "no"), true);
});

test("weekday opens in New York are counted, summer and winter", async () => {
  const { owner } = await database();
  const opens = async (since: string, until: string) => (await owner("select demo_decision_opens($1, $2) as n", [since, until]))[0].n;
  // Friday, December 18, after the close, to Monday before and at the open: 14:30 UTC in winter, 13:30 in summer.
  assert.equal(await opens("2026-12-18T21:05:00Z", "2026-12-21T14:29:59Z"), 0);
  assert.equal(await opens("2026-12-18T21:05:00Z", "2026-12-21T14:30:00Z"), 1);
  assert.equal(await opens("2026-12-21T14:30:00Z", "2026-12-21T20:00:00Z"), 0, "one at the open itself is for the next one");
  assert.equal(await opens("2026-06-05T21:05:00Z", "2026-06-08T13:29:59Z"), 0);
  assert.equal(await opens("2026-06-05T21:05:00Z", "2026-06-12T13:30:00Z"), 5);
});

test("notes are added under a decision and never changed", async () => {
  const db = await database();
  const id = await decide(db, A);
  const write = (who: string, body: string) => db.as(who, "insert into demo_decision_notes (decision, body) values ($1, $2) returning written_at", [id, body]);
  isNow((await write(A, "The results came earlier than I thought."))[0].written_at);
  for (const body of ["", "  ", " padded", "x".repeat(501)]) await assert.rejects(write(A, body), /check constraint/);
  for (const sql of ["update demo_decision_notes set body = 'Other'", "delete from demo_decision_notes", "insert into demo_decision_notes (decision, body, written_at) values (gen_random_uuid(), 'x', now())"]) await assert.rejects(db.as(A, sql), DENIED, sql);
  await assert.rejects(db.owner("update demo_decision_notes set body = 'Other'"), code("FAL07"));
  for (let i = 1; i < 20; i++) await write(A, `Note ${i}`);
  await assert.rejects(write(A, "One more"), code("FAL06"));
});

test("20 decisions a day and 1000 in all, however they are sent", async () => {
  const db = await database();
  const many = (n: number) => db.as(A, "insert into demo_decisions (cik, side, size, days, reason) select g, 'buy', 1, 5, $1 from generate_series(1, $2::int) g", [WHY, n]);
  await assert.rejects(many(21), code("FAL05"));
  await many(20);
  await assert.rejects(decide(db, A), code("FAL05"));
  await decide(db, B);
  await db.pg.exec("alter table demo_decisions disable trigger user");
  await db.owner("update demo_decisions set decided_at = decided_at - interval '25 hours'");
  await db.owner("insert into demo_decisions (user_id, cik, side, size, days, reason, decided_at) select $1, g, 'buy', 1, 5, $2, now() - interval '9 days' from generate_series(1, 979) g", [A, WHY]);
  await db.pg.exec("alter table demo_decisions enable trigger user");
  await decide(db, A);
  await assert.rejects(decide(db, A), code("FAL04"));
});

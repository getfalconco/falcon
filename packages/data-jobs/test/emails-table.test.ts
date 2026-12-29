/** The web app's emails as SQL: who may do what, that nothing is told twice, the limits, and the way back. */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { rollback, migration } from "./helpers.ts";
import { A, B, NAME, TERMS, emailDatabase, type EmailDb } from "./emails-db.ts";

const DENIED = /permission denied/;
const HOUR = 3_600_000;
const START = Date.parse("2026-12-28T15:00:00Z");
const at = (hours: number) => new Date(START + hours * HOUR).toISOString();
const KINDS = ["notices", "trades", "companies", "letter"];

let db: EmailDb;
beforeEach(async () => {
  db = await emailDatabase();
  for (const who of [A, B]) await db.as(who, "insert into account_terms (version, adult) values ($1, true)", [TERMS]);
});

const set = (who: string | null, kinds: string[], zone = "Europe/Istanbul") => db.as(who, "select set_demo_emails($1, $2)", [kinds, zone]);
const kinds = async (who: string) => (await db.as(who, "select kind from demo_email_kinds order by kind")).map((r) => r.kind);
const note = async (who: string, keys: string[], hours = 0, kind = "trades", filing: string | null = null) =>
  (await db.db.query("select falcon.note_emails($1, $2, $3) as n", [who, JSON.stringify(keys.map((key) => ({ key, kind, filing, item: { key } }))), at(hours)]))[0]!.n as number;
const reserve = async (who: string, keys: string[], hours = 0) => (await db.db.query("select * from falcon.reserve_email($1, $2, $3)", [who, keys, at(hours)]))[0];
const close = (id: string, sent: boolean, hours = 0) => db.db.query("select falcon.close_email($1, $2, $3)", [id, sent, at(hours)]);
const waiting = async () => (await db.db.query("select key from falcon.waiting_emails($1)", [[A, B]])).map((r) => r.key);
const people = (addresses: string[], ids: string[] = [], terms = TERMS) => db.db.query("select * from falcon.email_people($1, $2, $3)", [addresses, ids, terms]);

test("the migration adds its own things, and the rollback leaves the database as it was", async () => {
  const things = () => db.owner("select 'table' as kind, relname::text as name, relacl::text as rights from pg_class where relnamespace in ('public'::regnamespace, 'falcon'::regnamespace) union all select 'function', oid::regprocedure::text, proacl::text from pg_proc where pronamespace in ('public'::regnamespace, 'falcon'::regnamespace) union all select 'rule', conrelid::regclass::text || conname, pg_get_constraintdef(oid) from pg_constraint order by 1, 2");
  const after = await things();
  await db.pg.exec(rollback(NAME));
  const before = await things();
  assert.deepEqual(before, after.filter((t) => !/email/.test(t.name)), "nothing older is touched");
  await db.pg.exec(migration(NAME));
  assert.deepEqual(await things(), after);
});

test("everything is off until somebody switches it on, for themselves, at the database's time", async () => {
  assert.deepEqual(await kinds(A), []);
  await set(A, ["trades", "letter"]);
  assert.deepEqual([await kinds(A), await kinds(B)], [["letter", "trades"], []]);
  const [row] = await db.owner("select since from demo_email_kinds where kind = 'trades'");
  assert.ok(Math.abs(Date.now() - row.since.getTime()) < 60_000);
  // One that stays on keeps its moment, one that is switched off and on again begins anew.
  await db.owner("update demo_email_kinds set since = '2026-12-01'");
  await set(A, ["trades"]);
  await set(A, ["trades", "letter"], "Asia/Kathmandu");
  const since = Object.fromEntries((await db.owner("select kind, since < '2026-12-02' as old from demo_email_kinds")).map((r) => [r.kind, r.old]));
  assert.deepEqual(since, { trades: true, letter: false });
  assert.deepEqual(await db.as(A, "select zone from demo_email_settings"), [{ zone: "Asia/Kathmandu" }]);
  await assert.rejects(set(null, ["trades"]), DENIED);
  await assert.rejects(set(A, ["prices"]), /check constraint/);
  for (const zone of ["", "Europe/Istanbul'; drop", "a".repeat(65), "../etc"]) await assert.rejects(set(A, [], zone), /check constraint/, zone);
});

test("nobody reaches the rows of another, nor writes past the functions, nor sees the code or what was told", async () => {
  await set(A, KINDS);
  await note(A, ["a"]);
  for (const table of ["demo_email_kinds"]) assert.deepEqual(await db.as(B, `select * from ${table}`), []);
  assert.deepEqual(await db.as(B, "select user_id, zone from demo_email_settings"), []);
  for (const sql of ["select stop from demo_email_settings", "select held from demo_email_settings", "select * from demo_email_items", "insert into demo_email_kinds values (default, 'trades')", "update demo_email_kinds set since = '2020-01-01'", "delete from demo_email_kinds", "update demo_email_settings set zone = 'UTC'", "delete from demo_email_items", "truncate demo_email_kinds"])
    for (const who of [A, null]) await assert.rejects(db.as(who, sql), DENIED, sql);
  for (const sql of ["select * from falcon.email_people('{}', '{}', now()::date)", "select falcon.email_rows(gen_random_uuid())", "select * from falcon.waiting_emails('{}')", "select * from falcon.reserve_email(gen_random_uuid(), '{a}', now())", "select falcon.delete_old_emails()"])
    for (const who of [A, null]) await assert.rejects(db.as(who, sql), DENIED, sql);
  const may = (role: string, what: string) => db.owner("select has_function_privilege($1, p.oid, 'execute') as may from pg_proc p where proname = $2", [role, what]);
  for (const role of ["service_role", "falcon_reader"]) for (const what of ["email_people", "email_rows", "reserve_email"]) assert.deepEqual(await may(role, what), [{ may: false }], `${role} ${what}`);
});

test("the job's role reads nothing but through its functions, and only of people with something on", async () => {
  for (const table of ["auth.users", "public.demo_email_settings", "public.demo_email_items", "public.demo_workflows", "public.demo_workflow_times", "public.demo_decisions", "public.demo_follows", "public.account_terms"]) await assert.rejects(db.db.query(`select * from ${table}`), DENIED, table);
  await db.as(A, "insert into demo_follows (cik) values (7)");
  await db.as(A, "insert into demo_decisions (cik, side, size, days, reason) values (320193, 'buy', 3, 20, 'Its next results will be good')");
  const rows = async () => (await db.db.query("select falcon.email_rows($1) as r", [A]))[0]!.r;
  assert.equal(await rows(), null);
  assert.deepEqual(await people(["ann@example.com"]), []);
  await set(A, ["companies"]);
  const got = await rows();
  assert.deepEqual([got.follows.map((f: any) => f.cik), got.decisions.length, got.times, got.workflows], [["7"], 1, [], []]);
  assert.ok(!JSON.stringify(got).includes("results will be good"), "the reason stays where it is");
  const [ann] = await people(["ann@example.com"]);
  assert.deepEqual([ann!.id, Object.keys(ann!.kinds), ann!.zone], [A, ["companies"], "Europe/Istanbul"]);
  assert.ok(!JSON.stringify(ann).toLowerCase().includes("example.com"), "no address");
});

test("only people on the list, with a confirmed address, who agreed to these terms", async () => {
  await set(A, ["trades"]);
  await set(B, ["trades"]);
  const ids = async (...asked: Parameters<typeof people>) => (await people(...asked)).map((p) => p.id);
  assert.deepEqual(await ids([]), []);
  assert.deepEqual(await ids(["ann@example.com"]), [A]);
  assert.deepEqual(await ids([], [B]), [B]);
  assert.deepEqual(await ids(["ann@example.com"], [], "2026-12-31"), []);
  await db.owner("update auth.users set email_confirmed_at = null");
  assert.deepEqual(await ids(["ann@example.com"], [B]), []);
});

test("a key and a filing are noted once, and only for a kind that is on", async () => {
  await set(A, ["trades", "companies"]);
  assert.equal(await note(A, ["x", "y"]), 2);
  assert.equal(await note(A, ["x", "z"]), 1);
  assert.equal(await note(A, ["w"], 0, "letter"), 0);
  assert.equal(await note(B, ["x"]), 0);
  assert.equal(await note(A, ["event:1"], 0, "companies", "0000000001-26-000001"), 1);
  await set(A, ["trades", "companies", "notices"]);
  assert.equal(await note(A, ["notice:1"], 0, "notices", "0000000001-26-000001"), 0, "the same filing under another key");
  assert.deepEqual((await waiting()).sort(), ["event:1", "x", "y", "z"]);
});

test("two runs that reserve the same thing: one gets it", async () => {
  await set(A, ["trades"]);
  await note(A, ["x", "y"]);
  const got = await Promise.all([reserve(A, ["x", "y"]), reserve(A, ["x", "y"]), reserve(A, ["x"])]);
  assert.equal(got.filter(Boolean).length, 1);
  assert.equal(got.find(Boolean)!.address, "Ann@Example.com");
  assert.deepEqual(await waiting(), []);
});

test("one mail in two hours and five in a day, to the second; what waits stays", async () => {
  await set(A, ["trades"]);
  const second = 1 / 3600;
  const send = async (key: string, hours: number) => {
    await note(A, [key], hours);
    const mail = await reserve(A, [key], hours);
    if (mail) await close(mail.id, true, hours);
    return Boolean(mail);
  };
  assert.equal(await send("1", 0), true);
  assert.equal(await send("2", 2 - second), false);
  assert.equal(await send("2", 2), true);
  assert.equal(await send("3", 4), true);
  assert.equal(await send("4", 6), true);
  assert.equal(await send("5", 8), true);
  assert.equal(await send("6", 10), false, "the sixth in a day");
  assert.equal(await send("7", 24 - second), false);
  assert.ok(await reserve(A, ["6", "7"], 24), "both in one, a day after the first");
  assert.equal(await send("8", 25), false);
});

test("sent: its words are gone. Given back: it waits again and does not count. Left: never again", async () => {
  await set(A, ["trades"]);
  await note(A, ["x", "y"]);
  const first = await reserve(A, ["x"]);
  await close(first!.id, false);
  assert.deepEqual(await waiting(), ["x", "y"]);
  const again = await reserve(A, ["x"], 0.01);
  await close(again!.id, true, 0.01);
  await close(again!.id, false, 0.02);
  assert.deepEqual(await db.owner("select item, sent_at is not null as sent from demo_email_items where key = 'x'"), [{ item: null, sent: true }], "it cannot be given back any more");
  // The run that took this one broke.
  assert.ok(await reserve(A, ["y"], 3));
  assert.deepEqual([await waiting(), await reserve(A, ["y"], 6), await note(A, ["y"], 6)], [[], undefined, 0]);
});

test("switched off: what waits is gone, and nothing goes out that was about to", async () => {
  await set(A, ["trades", "letter"]);
  await note(A, ["x"]);
  await set(A, ["letter"]);
  assert.deepEqual([await waiting(), await reserve(A, ["x"])], [[], undefined]);
});

test("the code of a mail switches off these kinds without an account, and an unknown one says and does nothing", async () => {
  await set(A, KINDS);
  await set(B, KINDS);
  await note(A, ["x"]);
  const { stop } = (await reserve(A, ["x"]))!;
  const stopIt = (code: string, which: string[]) => db.as(null, "select stop_demo_emails($1, $2) as said", [code, which]);
  assert.deepEqual(await stopIt(stop, ["trades", "nonsense"]), await stopIt("99999999-9999-4999-8999-999999999999", ["trades"]));
  assert.deepEqual([await kinds(A), (await kinds(B)).length], [["companies", "letter", "notices"], 4]);
  await stopIt(stop, KINDS);
  await stopIt(stop, KINDS);
  assert.deepEqual([await kinds(A), (await kinds(B)).length], [[], 4]);
  await assert.rejects(stopIt("no code", ["trades"]), /invalid input syntax/);
});

test("after 14 days what was told is deleted, and all of it with the account", async () => {
  await set(A, KINDS);
  await db.owner("insert into demo_email_items (user_id, key, kind, noted_at) values ($1, 'old', 'trades', now() - interval '14 days 1 minute'), ($1, 'new', 'trades', now() - interval '13 days')", [A]);
  assert.deepEqual(await db.db.query("select falcon.delete_old_emails() as n"), [{ n: 1 }]);
  assert.deepEqual((await db.owner("select key from demo_email_items")).map((r) => r.key), ["new"]);
  await db.owner("delete from auth.users where id = $1", [A]);
  for (const table of ["demo_email_settings", "demo_email_kinds", "demo_email_items"]) assert.deepEqual(await db.owner(`select * from ${table}`), [], table);
});

test("the job's own notes: a value is changed or left as it is", async () => {
  await set(A, KINDS);
  const notes = (counted: string | null, held: string | null, on: string | null, through: string | null) => db.db.query("select falcon.note_emails($1, '[]', now(), $2, $3, $4, $5)", [A, counted, held, on, through]);
  await notes(at(0), '{"7": "2026-12-28T14:30:00Z"}', null, null);
  await notes(null, null, "2026-12-26", "2026-12-24");
  const [p] = await db.db.query("select counted = $1 as counted, held, letter_on::text, letter_through::text from falcon.email_people('{}', $2, $3)", [at(0), [A], TERMS]);
  assert.deepEqual(p, { counted: true, held: { "7": "2026-12-28T14:30:00Z" }, letter_on: "2026-12-26", letter_through: "2026-12-24" });
});

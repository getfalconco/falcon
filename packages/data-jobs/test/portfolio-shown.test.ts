/** The column for what the Portfolio page showed last, as SQL: who may write it, its limits, and that no row changes. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { migration, rollback } from "./helpers.ts";

const NAME = "20261229230000_demo_portfolios_shown";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

async function database() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    insert into auth.users values ('${A}'), ('${B}');`);
  await pg.exec(migration("20261226200000_demo_portfolios"));
  await pg.query("insert into demo_portfolios (user_id, schema_version, data) values ($1, 2, $2)", [A, '{"startingCash":0}']);
  const as = async (who: string | null, sql: string, params: unknown[] = []): Promise<any[]> =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}`);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who ?? ""]);
      return (await tx.query(sql, params)).rows as any[];
    });
  const rows = async () => (await pg.query("select * from demo_portfolios order by user_id")).rows as any[];
  return { pg, as, rows };
}

test("it changes no row, and the rollback takes only the column away", async () => {
  const { pg, rows } = await database();
  const before = await rows();
  await pg.exec(migration(NAME));
  assert.deepEqual(await rows(), before.map((r) => ({ ...r, shown: null })));
  await pg.exec(rollback(NAME));
  assert.deepEqual(await rows(), before);
  await pg.exec(migration(NAME));
});

test("everybody writes only what they were shown themselves", async () => {
  const { pg, as, rows } = await database();
  await pg.exec(migration(NAME));
  const put = "update demo_portfolios set shown = $2 where user_id = $1 returning user_id";
  assert.equal((await as(A, put, [A, '{"seen":1}'])).length, 1);
  assert.equal((await as(B, put, [A, '{"seen":2}'])).length, 0);
  await assert.rejects(as(null, put, [A, "{}"]), /permission denied/);
  await as(B, "insert into demo_portfolios (user_id, schema_version, data, shown) values ($1, 2, '{}', '{\"seen\":3}')", [B]);
  await assert.rejects(as(B, "insert into demo_portfolios (user_id, schema_version, data, shown) values ($1, 2, '{}', '{}')", [A]), /row-level security/);
  assert.deepEqual((await rows()).map((r) => r.shown), [{ seen: 1 }, { seen: 3 }]);
  assert.deepEqual((await rows())[0].data, { startingCash: 0 }, "the older part of the row stays");
});

test("it is an object, and not a long one", async () => {
  const { pg, as } = await database();
  await pg.exec(migration(NAME));
  const put = "update demo_portfolios set shown = $1";
  await assert.rejects(as(A, put, ["[]"]), /check constraint/);
  await assert.rejects(as(A, put, [JSON.stringify({ x: "x".repeat(204_800) })]), /check constraint/);
  await as(A, put, [JSON.stringify({ x: "x".repeat(170_000) })]);
});

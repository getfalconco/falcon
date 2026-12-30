/** The AI's forecasts in the falcon schema: kept as they were made, paid for within the month, scored against the formula and "no change". The migration on a database in memory. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { dbStore, AI_FORECASTS, type Row } from "../src/ai-forecast/store.ts";
import { sha256 } from "../src/ai-forecast/inputs.ts";
import { sessions, sessionsAfter } from "../src/calendar.ts";
import { serialDb } from "../src/db.ts";
import { layOut, type PriceRow } from "../src/pack.ts";
import type { Firm, Market } from "../src/market.ts";
import { dueWork, settleWeek } from "../src/projection-locks.ts";
import { addCompanies, CATALOG, MIGRATIONS, migration, rollback } from "./helpers.ts";

const NAME = "20261230190000_falcon_ai_forecasts";
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const DAY = "2026-12-29";

async function database(at = "2026-12-30T12:00:00Z") {
  const pg = new PGlite();
  await pg.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role; insert into auth.users values ('${A}'), ('${B}');`);
  for (const m of [...MIGRATIONS, "20261230120000_demo_follows"]) await pg.exec(migration(m));
  const things = async () => (await pg.query(CATALOG)).rows;
  const before = await things();
  await pg.exec(migration(NAME));
  let role = "";
  const run = async (who: string, text: string, params?: unknown[]) => {
    if (role !== who) await pg.exec(who ? `set role ${who}` : "reset role");
    role = who;
    return (await pg.query(text, params as any[])).rows as any[];
  };
  const owner = (t: string, p?: unknown[]) => run("", t, p);
  const clock = (iso: string) => owner(`create or replace function falcon.ai_forecast_now() returns timestamptz language sql volatile set search_path = '' as $$ select '${iso}'::timestamptz $$`);
  await clock(at);
  await addCompanies(owner, ["AAA", "BBB", "CCC", "DDD"]);
  return { pg, things, before, owner, clock, as: run, db: serialDb((t, p) => run("falcon_jobs", t, p), async () => undefined) };
}

const REQUEST = '{"model":"claude-opus-5-6"}';
const horizon = (change: number, close: number) => ({ change, low: -20, high: 30, nothingNew: change === 0, price: close * (1 + change / 100), low_price: close * 0.8, high_price: close * 1.3, reasons: change ? [{ text: "An invented reason.", sources: [{ id: "news-1", title: "A headline", link: null, date: DAY }] }] : [] });
const row = (o: Partial<Row> = {}): Row => {
  const day = o.day ?? DAY;
  const close = o.close ?? 40;
  return {
    cik: 1, ticker: "AAA", day, close, model: "claude-opus-5-6", prompt: "1", effort: "medium", why: ["first"], changed: [], items: ["news-1"], request_sha256: sha256(REQUEST), status: "forecast", reason: "", months3: horizon(0, close), months12: horizon(10, close), previous: null,
    formula3: close * 0.95, formula12: close * 0.9, formula_none: "", tokens: { input: 1, cacheWrite: 0, cacheRead: 0, output: 1 }, cost_usd: 0.1, answer: "{}", until: sessionsAfter(day, 252), results_from: { 63: sessionsAfter(day, 69), 252: sessionsAfter(day, 258) }, ...o,
  };
};

test("the migration only adds, and the rollback leaves the database as it was", async () => {
  const { pg, things, before } = await database();
  await pg.exec("delete from falcon.companies");
  await pg.exec(rollback(NAME));
  assert.deepEqual(await things(), before);
  await pg.exec(migration(NAME));
});

test("a forecast is saved with its lock and is never changed, deleted or put on another day", async () => {
  const { db, owner, as, clock } = await database();
  const store = dbStore(db, 15);
  await store.save(row(), REQUEST);
  await store.save(row({ cik: 2, ticker: "BBB", status: "rejected", reason: "a source that is not in the input", months3: null, months12: null, formula3: null, formula12: null, formula_none: "two years" }), REQUEST);
  const [one] = await db.query("select *, made_at::text as at from falcon.ai_forecasts where cik = 1");
  assert.deepEqual([one!.close, one!.months12.price, one!.formula12, one!.model, one!.at.slice(0, 16)], [40, 44, 36, "claude-opus-5-6", "2026-12-30 12:00"]);
  assert.deepEqual(await db.query("select forecasts::int, broken_at from falcon.verify_ai_forecasts()"), [{ forecasts: 2, broken_at: null }]);
  assert.deepEqual((await owner("select broken_at from falcon.verify_locks()"))[0].broken_at, null);
  for (const who of ["falcon_jobs", "service_role", ""])
    for (const sql of ["update falcon.ai_forecasts set close = 1", "delete from falcon.ai_forecasts", "truncate falcon.ai_forecasts cascade", "update falcon.ai_forecast_requests set request = ''", "delete from falcon.ai_forecast_requests"]) await assert.rejects(as(who, sql), /permission denied|never|not be changed|refuse|locked|append|cannot/i, `${who} ${sql}`);
  await assert.rejects(as("falcon_jobs", "insert into falcon.ai_forecasts select * from falcon.ai_forecasts"), /permission denied/);
  // Another answer for the same day, other words for the same hash, and an old or a coming day.
  await clock("2026-12-30T12:05:00Z");
  await assert.rejects(store.save(row(), REQUEST), /ai_forecasts_once/);
  await assert.rejects(store.save(row({ cik: 3, ticker: "CCC" }), `${REQUEST} `), /ai_forecast_requests|foreign key/);
  for (const day of ["2026-12-22", "2025-06-02", "2026-12-31"]) await assert.rejects(store.save(row({ cik: 3, ticker: "CCC", day }), REQUEST), /is not saved on/);
  await assert.rejects(store.save(row({ cik: 3, ticker: "CCC", results_from: {} }), REQUEST), /days of its results/);
  await assert.rejects(store.save(row({ cik: 3, ticker: "CCC", months3: null }), REQUEST), /check constraint/);
  assert.equal((await db.query("select 1 from falcon.locks where key like 'ai-forecast:%'")).length, 2, "what was refused left no lock");
  // What a person with every right changes is seen.
  await owner("alter table falcon.ai_forecasts disable trigger refuse_change");
  await owner("update falcon.ai_forecasts set close = 41 where cik = 1");
  assert.ok((await db.query("select broken_at from falcon.verify_ai_forecasts()"))[0]!.broken_at !== null);
  await clock("2026-12-31T12:00:00Z");
  assert.deepEqual((await store.newest(2)).shown, null);
  assert.deepEqual((await store.newest(2)).asked, { day: DAY, close: 40, items: ["news-1"] });
});

test("the reader reads forecasts and results and no request, and nobody of the data API reads anything", async () => {
  const { db, as } = await database();
  await dbStore(db, 15).save(row(), REQUEST);
  assert.equal((await as("falcon_reader", "select * from falcon.ai_forecasts")).length, 1);
  for (const t of ["ai_forecast_requests", "ai_spend", "ai_forecast_owner"]) await assert.rejects(as("falcon_reader", `select * from falcon.${t}`), /permission denied/);
  await assert.rejects(as("falcon_reader", "select falcon.save_ai_forecast('{}', '')"), /permission denied/);
  for (const who of ["anon", "authenticated", "service_role"]) for (const t of ["ai_forecasts", "ai_forecast_results", "ai_forecast_owner"]) await assert.rejects(as(who, `select * from falcon.${t}`), /permission denied/);
});

test("the month's money: reserved before, given back after, refused when it does not reach, new in a new month", async () => {
  const { db, as, clock } = await database();
  const store = dbStore(db, 1);
  const id = await store.reserve(0.6, "AAA");
  await assert.rejects(store.reserve(0.6, "BBB"), /the month has \$0\.60 of its \$1\.00 spent or reserved, and this may cost \$0\.60/);
  await store.settle(id, 0.1);
  await assert.rejects(store.settle(id, 0), /duplicate key/);
  await store.reserve(0.6, "BBB");
  assert.ok(Math.abs((await db.query("select falcon.ai_spent() as n"))[0]!.n - 0.7) < 1e-9);
  for (const usd of [0, -1, NaN]) await assert.rejects(store.reserve(usd, "x"));
  await assert.rejects(as("falcon_jobs", "insert into falcon.ai_spend (usd, what) values (0.01, 'by itself')"), /permission denied/);
  await clock("2027-01-01T00:00:01Z");
  await store.reserve(0.9, "CCC");
});

test("the jobs learn the companies that the owner follows, 50 at most, and nothing of anybody else", async () => {
  const { db, owner, as } = await database();
  assert.deepEqual(await db.query("select cik from falcon.ai_forecast_ciks()"), [], "no owner is written yet");
  for (let n = 100; n <= 180; n++) await owner(`insert into falcon.companies (cik, name, ticker, symbols, ticker_history) values ($1, $2, $2, array[$2::text], jsonb_build_array(jsonb_build_object('ticker', $2::text, 'from', null, 'to', null)))`, [n, `C${n}`]);
  await owner(`insert into demo_follows (user_id, cik, followed_at) values ('${B}', 1, now()), ('${A}', 2, '2026-01-02'), ('${A}', 3, '2026-01-01'), ('${A}', 999999, '2025-01-01')`);
  await owner(`insert into falcon.ai_forecast_owner (user_id) values ('${A}')`);
  assert.deepEqual((await db.query("select cik from falcon.ai_forecast_ciks()")).map((r) => r.cik), [3, 2], "the first one followed first, and only companies of Falcon");
  await owner(`insert into demo_follows (user_id, cik) select '${A}', n from generate_series(100, 180) n`);
  assert.equal((await db.query("select cik from falcon.ai_forecast_ciks()")).length, 50);
  await assert.rejects(owner(`insert into falcon.ai_forecast_owner (user_id) values ('${B}')`), /duplicate key/);
  await assert.rejects(as("falcon_jobs", "select * from public.demo_follows"), /permission denied/);
  await owner(`delete from auth.users where id = '${A}'`);
  assert.deepEqual(await db.query("select cik from falcon.ai_forecast_ciks()"), []);
});

/** Four invented stocks: one rises, one splits ten for one, one leaves the market, one has a day that cannot be compared. */
function market(last: string): Market {
  const days = sessions("2026-12-01", last);
  const at = days.indexOf(DAY);
  const rows: PriceRow[] = [];
  for (const [cik, close, change] of [[1, 40, 1.5], [2, 40, 1.2], [3, 40, 0.5], [4, 40, 1]] as const)
    days.forEach((date, d) => {
      if (cik === 3 && d > at + 20) return;
      const split = cik === 2 && d === at + 10 ? 10 : null;
      const price = (d <= at ? close : close * change) / (cik === 2 && d >= at + 10 ? 10 : 1);
      rows.push({ cik, date, open: price, close: price, volume: 1e6, split });
    });
  const { companies, blocks } = layOut(rows, new Set([`4 ${days[at + 5]}`]), [1, 2, 3, 4].map((cik) => ({ cik, ticker: `T${cik}`, name: `T${cik}`, sector: "Industrials", benchmark: false })), days);
  return { days, firms: companies.map((c): Firm => ({ cik: c.cik, ticker: c.ticker, name: c.name, sector: "Industrials", sic: null, first: c.first, length: c.length, start: c.start, splits: c.splits, breaks: c.breaks, left: null })), close: blocks.close, typical: blocks.typical, spy: -1 };
}

test("after 3 and 12 months all three are scored: with a split, a company that left, and a day that cannot be compared", async () => {
  const { db, owner } = await database();
  const store = dbStore(db, 15);
  for (const [cik, ticker] of [[1, "AAA"], [2, "BBB"], [3, "CCC"], [4, "DDD"]] as const) await store.save(row({ cik, ticker, months3: horizon(20, 40) }), REQUEST);
  const settle = async (last: string) => {
    const { settle } = await dueWork(db, last, Date.parse(`${last}T22:00:00Z`), AI_FORECASTS);
    for (const one of settle) await settleWeek(db, market(last), one, AI_FORECASTS);
    return settle.length;
  };
  assert.equal(await settle(sessionsAfter(DAY, 68)), 0, "not over yet");
  assert.equal(await settle(sessionsAfter(DAY, 69)), 4);
  assert.equal(await settle(sessionsAfter(DAY, 70)), 0, "written once");
  const got = await db.query("select cik, price::float8 as price, early, reason from falcon.ai_forecast_results where sessions = 63 order by cik");
  assert.deepEqual(got, [{ cik: 1, price: 60, early: false, reason: "" }, { cik: 2, price: 48, early: false, reason: "" }, { cik: 3, price: 20, early: true, reason: "" }, { cik: 4, price: null, early: false, reason: "unclear split" }]);
  const [r] = await db.query("select sessions, finished::int, compared::int, ai_error, formula_error, no_change_error, ai_said::int, ai_right::int, formula_right::int, rose::int, below::int, above::int, early::int, unknown::int from falcon.ai_forecast_record()");
  const round = (n: number) => Math.round(n * 1e4) / 1e4;
  // The AI said 48, the formula 38, and "no change" 40; 60, 48 and 20 came. The middle errors are 1 in 4, 18 in 38 and 1 in 2.
  assert.deepEqual([r!.sessions, r!.finished, r!.compared, round(r!.ai_error), round(r!.formula_error), round(r!.no_change_error)], [63, 3, 3, 0.25, round(18 / 38), 0.5]);
  assert.deepEqual([r!.ai_said, r!.ai_right, r!.formula_right, r!.rose, r!.below, r!.above, r!.early, r!.unknown], [3, 2, 1, 2, 1, 1, 1, 1]);
  assert.equal(await settle(sessionsAfter(DAY, 258)), 4);
  await assert.rejects(owner("update falcon.ai_forecast_results set price = 1"));
});

test("a stock without the formula's forecast is not in the comparison", async () => {
  const { db } = await database();
  const store = dbStore(db, 15);
  await store.save(row(), REQUEST);
  await store.save(row({ cik: 2, ticker: "BBB", formula3: null, formula12: null, formula_none: "a foreign company" }), REQUEST);
  const last = sessionsAfter(DAY, 69);
  for (const one of (await dueWork(db, last, Date.parse(`${last}T22:00:00Z`), AI_FORECASTS)).settle) await settleWeek(db, market(last), one, AI_FORECASTS);
  assert.deepEqual((await db.query("select finished::int, compared::int from falcon.ai_forecast_record()"))[0], { finished: 2, compared: 1 });
});

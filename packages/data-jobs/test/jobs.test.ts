import assert from "node:assert/strict";
import { test } from "node:test";
import { nyInstant } from "../src/calendar.ts";
import { runDaily, type Deps } from "../src/jobs.ts";
import { confirmSplits } from "../src/prices.ts";
import { buySession, newestPrices } from "../src/prices.ts";
import { paidClient } from "../src/raw.ts";
import { startRun } from "../src/runs.ts";
import { addCompanies, database, deps, fakeDatabento, memoryStore } from "./helpers.ts";

/** Tuesday 22 December 2026, 01:05 New York: Monday's prices are due. */
const NOW = nyInstant("2026-12-22", 65);
const noOptions: Partial<Deps> = { options: { calendar: (async () => ({ events: [], reports: [] })) as never } };
const runs = (owner: (q: string) => Promise<any[]>, job: string) => owner(`select due_for::text as d, status, rows_saved, cost_usd::float8 as cost, error, note from falcon.runs where job = '${job}' order by id`);

test("prices: catches up the open sessions, and a second run buys and saves nothing", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "SPY"]);
  const bento = fakeDatabento({ newest: "2026-12-21" });
  const d = deps(db, bento, { nowMs: NOW, ...noOptions });
  await runDaily(d);
  const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"];
  assert.deepEqual((await runs(owner, "prices")).map((r) => [r.d, r.status, r.rows_saved]), days.map((x) => [x, "ok", 3]));
  assert.equal(bento.bought.length, 6);
  assert.equal(d.store.files.size, 12, "each purchase kept: the file and its description");
  await runDaily(d);
  await runDaily(d);
  assert.equal(bento.bought.length, 6);
  assert.equal((await owner("select count(*)::int as n from falcon.prices"))[0].n, 18);
  assert.equal((await runs(owner, "results")).length, 1);
});

test("prices: goes on after the days that were copied, also when its first run fails, and never asks for those", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "SPY"]);
  await owner("insert into falcon.prices (cik, date, open, high, low, close, volume) select 1, d, 10, 10, 10, 10, 1 from unnest(array['2026-12-16', '2026-12-17']::date[]) d");
  const bento = fakeDatabento({ newest: "2026-12-21" });
  const d = deps(db, bento, { nowMs: NOW, ...noOptions });
  bento.fail = 400;
  await runDaily(d);
  bento.fail = 0;
  await runDaily(d);
  await runDaily(d);
  assert.deepEqual([...new Set(bento.bought.map((b) => b.start))], ["2026-12-18", "2026-12-21"]);
  assert.deepEqual((await runs(owner, "prices")).map((r) => [r.d, r.status]), [["2026-12-18", "failed"], ["2026-12-18", "ok"], ["2026-12-21", "ok"]]);
});

test("prices: first started weeks after the copy, it takes every session in between", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA"]);
  await owner("insert into falcon.prices (cik, date, open, high, low, close, volume) values (1, '2026-11-25', 10, 10, 10, 10, 1)");
  const bento = fakeDatabento({ newest: "2026-12-21" });
  await runDaily(deps(db, bento, { nowMs: NOW, ...noOptions }));
  const days = (await runs(owner, "prices")).map((r) => r.d);
  assert.deepEqual([days[0], days.at(-1), days.length], ["2026-11-27", "2026-12-21", 17]);
});

test("prices: a failed session is done by the next run, one message after the second failure", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB"]);
  const bento = fakeDatabento({ newest: "2026-12-21" });
  const d = deps(db, bento, { nowMs: NOW, ...noOptions });
  bento.fail = 400;
  await runDaily(d);
  assert.equal(d.sent.length, 0, "one failure is not told");
  await runDaily(d);
  await runDaily(d);
  await runDaily(d);
  const told = d.sent.filter((x) => x.includes("prices job failed twice"));
  assert.equal(told.length, 1, "told once, however long it lasts");
  assert.equal((await owner("select coalesce(sum(cost_usd), 0)::float8 as c from falcon.runs"))[0].c, 0, "a refused request is not billed");
  bento.fail = 0;
  await runDaily(d);
  assert.equal((await owner("select count(distinct date)::int as n from falcon.prices"))[0].n, 6);
  // A new problem after a good run is told again.
  await owner("delete from falcon.runs where job = 'prices' and due_for = '2026-12-21'");
  await owner("delete from falcon.prices where date = '2026-12-21' and cik = 1");
  d.store.files.clear();
  bento.fail = 500;
  await runDaily(d);
  await runDaily(d);
  assert.equal(d.sent.filter((x) => x.includes("prices job failed twice")).length, 2);
});

test("prices: a message Discord did not take is sent by the next run", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA"]);
  const bento = fakeDatabento({ newest: "2026-12-21" });
  bento.fail = 400;
  let down = true;
  const sent: string[] = [];
  const d = deps(db, bento, { nowMs: NOW, ...noOptions, send: async (t) => (down ? Promise.reject(new Error("Discord answered HTTP 500")) : void sent.push(t)) });
  await runDaily(d);
  await runDaily(d);
  down = false;
  await runDaily(d);
  await runDaily(d);
  assert.equal(sent.filter((x) => x.includes("prices")).length, 1);
});

test("prices: only the companies without a bar are asked for", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "CCC", "DDD", "EEE"]);
  for (const cik of [1, 2, 3, 4]) await owner("insert into falcon.prices values ($1, '2026-12-21', 1, 1, 1, 1, 1)", [cik]);
  const bento = fakeDatabento();
  const run = (await startRun(db, "prices", "2026-12-21"))!;
  const p = paidClient({ apiKey: "test", db, runId: run, store: memoryStore(), maxUsd: 1, http: bento.http });
  assert.equal(await newestPrices(p.client), "2099-01-01");
  assert.deepEqual(await buySession(db, p.client, "2026-12-21", () => undefined), { asked: 1, got: 1, saved: 1 });
  assert.deepEqual(bento.bought[0]!.symbols, ["EEE"]);
});

test("prices: far fewer companies than the session before is a failure, not a quiet success", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "CCC"]);
  const bento = fakeDatabento({ newest: "2026-12-21", bar: (s, d) => (d === "2026-12-21" && s !== "AAA" ? null : { open: 10, high: 11, low: 9, close: 10, volume: 1000 }) });
  await runDaily(deps(db, bento, { nowMs: NOW, ...noOptions }));
  const last = (await runs(owner, "prices")).at(-1);
  assert.equal(last.status, "failed");
  assert.match(last.error, /only 1 companies have a price for 2026-12-21, 3 had one/);
});

test("splits are found in the stored bars and marked on their day; bars of an earlier holder are cut off", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "CCC"]);
  const bar = (price: number, volume: number) => ({ open: price, high: price, low: price, close: price, volume });
  const bento = fakeDatabento({
    newest: "2026-12-21",
    // AAA splits 10 for 1 on the 21st. BBB halves on heavy trading: a crash, not a split.
    bar: (s, d) => (d < "2026-12-21" ? bar(100, 1000) : s === "AAA" ? bar(10.05, 10_500) : s === "BBB" ? bar(50, 90_000) : bar(100, 1000)),
  });
  // The others are up to date. CCC's last bar is from the summer, at another level.
  await owner("insert into falcon.prices values (3, '2026-07-01', 5, 5, 5, 5, 1000), (1, '2026-12-11', 100, 100, 100, 100, 1000)");
  await runDaily(deps(db, bento, { nowMs: NOW, ...noOptions }));
  assert.deepEqual((await owner("select cik::int, date::text, split_ratio from falcon.prices where split_ratio is not null")), [{ cik: 1, date: "2026-12-21", split_ratio: 10 }]);
  assert.equal((await owner("select ticker_history->-1->>'from' as f from falcon.companies where cik = 3"))[0].f, "2026-12-14");
});

test("a jump is settled by a filing, also one that comes days later; without one it is unclear and never a guess", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "CCC"]);
  const bar = (price: number, volume: number) => ({ open: price, high: price, low: price, close: price, volume });
  // AAA looks like 10 for 1. BBB opens at a ninth with ordinary trade. CCC falls by half on news.
  const bento = fakeDatabento({ newest: "2026-12-21", bar: (s, d) => (d < "2026-12-21" ? bar(100, 1000) : s === "AAA" ? bar(10.05, 10_500) : s === "BBB" ? bar(11.1, 9000) : bar(48, 90_000)) });
  const asked: string[] = [];
  const none = (async (cik, list) => list.map((s) => (asked.push(`${cik} ${s.date}`), { ...s, ratio: null, proof: null }))) as NonNullable<Deps["askSplits"]>;
  await runDaily(deps(db, bento, { nowMs: NOW, ...noOptions, askSplits: none }));
  const marks = () => owner("select cik::int, split_ratio as r, left(split_detail, 7) as d from falcon.prices where date = '2026-12-21' order by cik");
  assert.deepEqual(asked, ["1 2026-12-21", "2 2026-12-21", "3 2026-12-21"]);
  assert.deepEqual((await marks()).map((m) => [m.cik, m.r]), [[1, 10], [2, null], [3, null]]);
  assert.equal((await marks())[1].d, "unclear");
  assert.equal((await marks())[2].d, null);
  const filed = (async (cik, list) => list.map((s) => ({ ...s, ratio: cik === 2 ? 9 : null, proof: cik === 2 ? { accession: "1", form: "8-K", at: "", quote: "9-for-1" } : null }))) as NonNullable<Deps["askSplits"]>;
  const later = await confirmSplits(db, "2026-12-23", () => undefined, filed);
  assert.deepEqual(later, { confirmed: 1, unclear: 0 });
  assert.equal((await marks())[1].r, 9);
  asked.length = 0;
  await confirmSplits(db, "2026-12-23", () => undefined, none);
  assert.deepEqual(asked, ["1 2026-12-21", "3 2026-12-21"]);
});

test("the monthly limit: one message at 80%, one at 100%, then a full stop that survives a restart", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB"]);
  const bento = fakeDatabento({ newest: "2026-12-21", price: 0.9 });
  const make = () => deps(db, bento, { nowMs: NOW, store, ...noOptions });
  const store = memoryStore();
  await owner("insert into falcon.runs (job, status, cost_usd) values ('backfill', 'ok', 10.6)");
  const first = make();
  await runDaily(first);
  // 10.6 + 0.9 four times is 14.2; the fifth would pass 15.
  assert.equal(bento.bought.length, 4);
  assert.deepEqual(first.sent.filter((x) => x.includes("Databento")).map((x) => x.replace(/\$[\d.]+ of/, "$ of")), [
    "Falcon data: Databento spending is at $ of $15.00 this month.",
    "Falcon data: the Databento limit is reached ($ of $15.00 this month). Nothing more is bought until next month.",
  ]);
  const spent = (await db.query("select spent_usd::float8 as s from falcon.databento_month()"))[0]!.s;
  assert.ok(Math.abs(spent - 14.2) < 1e-6);
  const again = make();
  await runDaily(again);
  await runDaily(again);
  assert.equal(bento.bought.length, 4);
  assert.equal(again.sent.length, 0);
  // Next month it goes on by itself.
  await owner("update falcon.runs set started_at = started_at - interval '1 month'");
  await runDaily(make());
  assert.equal(bento.bought.length, 6);
});

test("paid files: a request bought before is answered from the saved file, for free", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA"]);
  const bento = fakeDatabento();
  const store = memoryStore();
  const one = (await startRun(db, "prices", "2026-12-21"))!;
  await buySession(db, paidClient({ apiKey: "test", db, runId: one, store, maxUsd: 1, http: bento.http }).client, "2026-12-21", () => undefined);
  // The rows are lost, as after a crash between the purchase and the save.
  await owner("delete from falcon.prices");
  await owner("update falcon.runs set status = 'failed'");
  const two = (await startRun(db, "prices", "2026-12-21"))!;
  const p = paidClient({ apiKey: "test", db, runId: two, store, maxUsd: 1, http: bento.http });
  assert.equal((await buySession(db, p.client, "2026-12-21", () => undefined)).saved, 1);
  assert.equal(bento.bought.length, 1);
  assert.equal(p.reused, 1);
  assert.deepEqual((await owner("select cost_usd::float8 as c from falcon.runs order by id")).map((r) => r.c), [0.01, 0]);
});

test("paid files: one that cannot be kept fails the run, but its rows are saved", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA"]);
  const d = deps(db, fakeDatabento({ newest: "2026-12-21" }), { nowMs: NOW, ...noOptions });
  d.store.broken = true;
  await runDaily(d);
  const r = (await runs(owner, "prices"))[0];
  assert.equal(r.status, "failed");
  assert.match(r.error, /1 paid file\(s\) could not be saved/);
  assert.equal((await owner("select count(*)::int as n from falcon.prices"))[0].n, 1);
});

test("a day past its deadline with nothing saved is told once", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA"]);
  const bento = fakeDatabento({ newest: "2026-12-17" });
  const d = deps(db, bento, { nowMs: nyInstant("2026-12-18", 65), ...noOptions });
  await runDaily(d);
  // Databento has nothing newer: no failure, only silence, until noon of the day after.
  await runDaily({ ...d, nowMs: nyInstant("2026-12-19", 11 * 60) });
  assert.deepEqual(d.sent.filter((x) => x.includes("prices")), []);
  for (const at of [nyInstant("2026-12-19", 13 * 60), nyInstant("2026-12-20", 60), nyInstant("2026-12-22", 13 * 60)]) await runDaily({ ...d, nowMs: at });
  assert.deepEqual(d.sent.filter((x) => x.includes("prices")), ["Falcon data: the prices job saved nothing for 2026-12-18. Its deadline has passed; the job keeps trying."]);
  assert.equal((await owner("select count(*)::int as n from falcon.runs where status = 'missed' and job = 'prices'"))[0].n, 2);
});

test("a job does not run twice at once, and a crashed run does not block the next", async () => {
  const { db, owner } = await database();
  assert.ok(await startRun(db, "events", "2026-12-22"));
  assert.equal(await startRun(db, "events", "2026-12-22"), null);
  await owner("update falcon.runs set started_at = now() - interval '2 hours'");
  assert.ok(await startRun(db, "events", "2026-12-22"));
  assert.match((await owner("select error from falcon.runs order by id limit 1"))[0].error, /crashed/);
});

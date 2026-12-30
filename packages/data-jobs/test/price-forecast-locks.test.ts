/** Weeks of price forecasts locked and settled on a database of its own. Prices, companies and figures are invented. */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { test } from "node:test";
import { addDays, closeMinute, nyInstant, sessions, sessionsAfter } from "../src/calendar.ts";
import { packed, type Figure, type Row } from "../src/financials.ts";
import { runDaily, runPriceForecast, type Deps } from "../src/jobs.ts";
import { layOut, type PriceRow } from "../src/pack.ts";
import type { PackStore } from "../src/pack-store.ts";
import { lockForecastWeek, placeOf, type Stock, type Week } from "../src/price-forecast-locks.ts";
import { dueWork } from "../src/projection-locks.ts";
import { dice } from "../scripts/projection/study.ts";
import { CATALOG, database, deps, fakeDatabento, memoryStore, migration, rollback } from "./helpers.ts";

const MIGRATION = "20261230180000_falcon_price_forecasts";
const DAYS = sessions("2026-08-03", "2028-04-28");
const DAY = "2027-02-08";
const D = DAYS.indexOf(DAY);
const [QUARTER, YEAR] = [sessionsAfter(DAY, 69), sessionsAfter(DAY, 258)];
const SPY = 884394;

type Made = { cik: number; kind?: "lender"; loss?: true; sector?: null; splits?: Record<number, number>; to?: number };
const COMPANIES: Made[] = [{ cik: SPY }, { cik: 1 }, { cik: 2, splits: { [D + 10]: 10 } }, { cik: 3, to: D + 20 }, { cik: 4, loss: true }, { cik: 5, sector: null }, { cik: 6, kind: "lender" }, ...Array.from({ length: 25 }, (_, k) => ({ cik: 100 + k }))];

function pricesOf(c: Made, last: string, change: (date: string) => number): PriceRow[] {
  const next = dice(c.cik);
  const out: PriceRow[] = [];
  let price = 60;
  for (let d = 0; d <= Math.min(c.to ?? Infinity, DAYS.indexOf(last)); d++) {
    price *= Math.exp(0.02 * (next() * 2 - 1) * 1.7);
    const split = c.splits?.[d] ?? null;
    if (split) price /= split;
    const close = Math.round(price * 100 * change(DAYS[d]!)) / 100;
    out.push({ cik: c.cik, date: DAYS[d]!, open: close, close, volume: 1e6, split });
  }
  return out;
}
const closeOf = (cik: number, date: string) => pricesOf(COMPANIES.find((c) => c.cik === cik)!, date, () => 1).at(-1)!.close;

/** Three years that end in September; the last one was told in November 2026. `wrong`: a year told after the day. */
function figures(through: string, o: { wrong?: boolean; written?: boolean } = {}): Buffer {
  const month = (y: number, m: number) => y * 12 + m - 1;
  const at = (y: number, m = 11) => Date.UTC(y, m - 1, 10, 21) / 1000;
  return packed(COMPANIES.filter((c) => c.cik !== SPY).map((c) => {
    const filings = [2024, 2025, 2026].map((y) => ({ accession: `${c.cik}-${y}`, form: "10-K", at: at(y), end: month(y, 9), currency: "USD" }));
    if (o.wrong) filings.push({ accession: `${c.cik}-w`, form: "10-Q", at: Date.parse(`${addDays(DAY, 1)}T21:00:00Z`) / 1000, end: month(2026, 12), currency: "USD" });
    const rows = filings.flatMap(({ end }, filing): Row[] => {
      const sales = 2e9 * (1 + (c.cik % 7) / 100) ** filing;
      const put = (figure: Figure, months: number, value: number): Row => ({ figure, end, months, value, filing, tag: "", worked: false });
      return [...(c.kind ? [] : [put("revenue", 12, sales)]), put("netIncome", 12, c.loss ? -1e8 : sales * 0.2), { ...put("shares", 0, 1e8), end: Date.UTC(2024 + filing, 9, 30) / 86_400_000 }, put("equity", 0, 5e9), ...(filing === 1 && o.written !== false ? [put("impairment", 12, 1e6)] : [])];
    });
    return { cik: c.cik, kind: c.kind ?? ("company" as const), foreign: false, filings, rows };
  }), { built: `${through}T00:00:00Z`, through, hidden: [] });
}

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
type Owner = Awaited<ReturnType<typeof database>>["owner"];
/** Puts the pack of a day where `daily` would have. */
async function publish(owner: Owner, store: PackStore, last: string, o: { financials?: Buffer | null; change?: (date: string) => number } = {}) {
  const days = DAYS.slice(0, DAYS.indexOf(last) + 1);
  const { companies, blocks } = layOut(COMPANIES.flatMap((c) => pricesOf(c, last, o.change ?? (() => 1))), new Set(), COMPANIES.map((c) => ({ cik: c.cik, ticker: `T${c.cik}`, name: c.cik === SPY ? "SPY" : "Invented Tools Inc.", sector: c.sector === undefined ? "Industrials" : c.sector, benchmark: c.cik === SPY })), days);
  const sectors = ["Industrials", "Unknown"];
  const column = (k: "cik" | "ticker" | "name" | "first" | "length" | "start" | "splits" | "breaks") => companies.map((c) => c[k]);
  const pack = { days, closes: days.map((day) => nyInstant(day, closeMinute(day)) / 1000), sectors, cells: blocks.cells, benchmark: 0, companies: { cik: column("cik"), ticker: column("ticker"), name: column("name"), sector: companies.map((c) => sectors.indexOf(c.sector ?? "Unknown")), first: column("first"), length: column("length"), start: column("start"), splits: column("splits"), breaks: column("breaks") } };
  const bin = o.financials === undefined ? figures(last) : o.financials;
  const files: Record<string, Buffer> = { "pack.json": Buffer.from(JSON.stringify(pack)), "prices.bin": Buffer.concat([blocks.open, blocks.close, blocks.volume, blocks.typical].map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength))), ...(bin && { "financials.bin": bin }) };
  for (const [name, body] of Object.entries(files)) await store.put(`packs/${last}/${name}.gz`, zlib.gzipSync(body));
  await owner(`insert into falcon.packs (built, last_day, through, folder, files) values ($1, $2, '{}', $3, $4)`, [`${last}T23:59:00Z`, last, `packs/${last}`, JSON.stringify(Object.entries(files).map(([name, body]) => ({ name, sha256: sha(body) })))]);
}

const night = (session: string) => nyInstant(addDays(session, 1), 90);
async function setup({ tables = true } = {}) {
  const { pg, db, owner, as } = await database();
  if (tables) await pg.exec(migration(MIGRATION));
  for (const c of COMPANIES) await owner(`insert into falcon.companies (cik, name, ticker) values ($1, 'x', $2)`, [c.cik, `T${c.cik}`]);
  const store = { ...memoryStore(), link: async () => "", remove: async () => undefined } as PackStore;
  const d = deps(db, fakeDatabento(), { pack: { store, build: async () => assert.fail("no pack is made here") } } as Partial<Deps>);
  const clock = (ms: number) => owner(`create or replace function falcon.price_forecast_now() returns timestamp language sql stable as $$ select timestamptz '${new Date(ms).toISOString()}' at time zone 'America/New_York' $$`);
  /** `daily`'s own step at a moment, and the database's clock with it. */
  const at = async (ms: number) => {
    await clock(ms);
    await runPriceForecast({ ...d, nowMs: ms });
  };
  return { pg, db, owner, as, store, d, at, clock };
}
const LOCKS = "select seq::int, key, payload from falcon.locks order by seq";
const STOCKS = "select * from falcon.price_forecasts order by lock_seq, cik";
const near = (a: number, b: number) => assert.ok(Math.abs(a / b - 1) < 1e-5, `${a} is not ${b}`);
const ABOUT = { name: "falcon-forecast", version: "1", inputs: ["a"], rows: { lender: ["Profit per share", "Price to profit"] }, results_from: { 63: QUARTER, 252: YEAR } };
const stock = (cik: number, more: Partial<Stock> = {}): Stock => ({ cik, close: 100, low: 80, mid: 110, high: 130, months3: 102.5, measured: "lender", cells: "1|2|3|4|5|6|7|8", one_time: false, inputs: [1], inputs_sha256: `\\x${"0".repeat(64)}`, reason: "", ...more });
const week = (stocks: Stock[], about: object = {}, day = DAY): Week => ({ day, about: { ...ABOUT, ...about }, stocks });

test("a week is locked once with its table, its inputs and the reasons for none, and nothing changes it later", async () => {
  const { owner, db, store, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  const locks = await owner(LOCKS);
  assert.equal(locks.length, 1);
  const { key, payload } = locks[0];
  assert.equal(key, "price-forecast:falcon-forecast:1:2027-W06");
  assert.deepEqual([payload.day, payload.late, payload.stocks, payload.projected, payload.until, payload.results_from], [DAY, false, 31, 30, sessionsAfter(DAY, 252), { 63: QUARTER, 252: YEAR }]);
  assert.equal(payload.reasons.takeover, "a signed takeover");
  const stocks = await owner(STOCKS);
  const by = new Map(stocks.map((s) => [s.cik, s]));
  const one = by.get(1);
  near(one.close, closeOf(1, DAY));
  assert.deepEqual([one.measured, by.get(4).measured, by.get(6).measured, by.get(5).reason, by.get(5).mid], ["profit", "sales", "lender", "no sector", null]);
  assert.ok(one.low < one.mid && one.mid < one.high && one.cells.split("|").length === 20 && one.inputs.length === payload.inputs.length);
  near(one.inputs[payload.inputs.indexOf("sales, last 12 months")], 2e9 * 1.01 ** 2);

  await at(night(DAY) + 3_600_000);
  assert.equal((await owner("select count(*)::int as n from falcon.price_forecast_runs"))[0].n, 1, "an hour later there is nothing to do");
  await publish(owner, store, addDays(DAY, 1), { change: (date) => (date === DAY ? 3 : 1) });
  await at(night(addDays(DAY, 1)));
  assert.deepEqual([await owner(LOCKS), await owner(STOCKS)], [locks, stocks]);
  assert.deepEqual((await db.query("select weeks::int, broken_at from falcon.verify_price_forecasts()"))[0], { weeks: 1, broken_at: null });
  assert.deepEqual((await db.query("select checked::int, broken_at from falcon.verify_locks()"))[0], { checked: 1, broken_at: null });
});

test("wrong prices and wrong figures after the day change nothing", async () => {
  const locked = async (last: string, o: Parameters<typeof publish>[3]) => {
    const { owner, store, at } = await setup();
    await publish(owner, store, last, o);
    await at(night(last));
    const [lock] = await owner(LOCKS);
    return { stocks: await owner(STOCKS), late: lock.payload.late, hash: lock.payload.rows_sha256 };
  };
  const right = await locked(DAY, {});
  const late = await locked("2027-02-12", { financials: figures("2027-02-12", { wrong: true }), change: (date) => (date > DAY ? 40 : 1) });
  assert.deepEqual([right.late, late.late], [false, true], "and it says that it came late");
  assert.deepEqual(late.stocks, right.stocks);
  assert.equal(late.hash, right.hash);
});

test("every change is refused, for the job and for the owner, and one that gets through is found", async () => {
  const { owner, db, as, store, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  await db.query("insert into falcon.price_forecast_results (lock_seq, cik, sessions, price, priced_on) values (1, 1, 63, 10, $1)", [QUARTER]);
  for (const [t, set] of [["price_forecasts", "mid = low"], ["price_forecast_results", "price = 1"]] as const) {
    for (const sql of [`update falcon.${t} set ${set}`, `delete from falcon.${t}`, `truncate falcon.${t}`]) await assert.rejects(db.query(sql), /permission denied/, sql);
    for (const setting of ["origin", "replica"]) {
      await owner(`set session_replication_role = ${setting}`);
      await assert.rejects(owner(`update falcon.${t} set ${set}`), /insert only: update refused/);
      await assert.rejects(owner(`delete from falcon.${t}`), /insert only: delete refused/);
      await assert.rejects(owner(`truncate falcon.${t} cascade`), /insert only: truncate refused/);
    }
    await owner("set session_replication_role = origin");
  }
  await assert.rejects(db.query("insert into falcon.price_forecasts (lock_seq, cik, inputs_sha256, reason) values (1, 101, sha256(''), 'fund')"), /permission denied/);
  await assert.rejects(as("falcon_reader", `select falcon.lock_price_forecasts('${DAY}', '{}', '[]')`), /permission denied/);
  for (const role of ["anon", "authenticated", "service_role"]) for (const t of ["price_forecasts", "price_forecast_results", "price_forecast_runs"]) await assert.rejects(as(role, `select 1 from falcon.${t}`), /permission denied/);
  const broken = async () => (await owner("select broken_at::int from falcon.verify_price_forecasts()"))[0].broken_at;
  assert.equal(await broken(), null);
  await owner("alter table falcon.price_forecasts disable trigger refuse_change");
  const [{ cells }] = await owner("select cells from falcon.price_forecasts where cik = 1");
  await owner("update falcon.price_forecasts set cells = cells || ' ' where cik = 1");
  assert.equal(await broken(), 1);
  await owner("update falcon.price_forecasts set cells = $1 where cik = 1", [cells]);
  assert.equal(await broken(), null);
  await owner("delete from falcon.price_forecasts where cik = 5");
  assert.equal(await broken(), 1);
});

test("another model is locked next to this one, in the same week, and never in its place", async () => {
  const { owner, db, clock } = await setup();
  await clock(night(DAY));
  assert.equal(await lockForecastWeek(db, week([stock(1)])), 1);
  assert.equal(await lockForecastWeek(db, week([stock(1, { mid: 120 })])), null, "the same week again");
  assert.equal(await lockForecastWeek(db, week([stock(1, { mid: 120 })], {}, addDays(DAY, 1))), null, "from another day of that week");
  assert.equal(await lockForecastWeek(db, week([stock(1, { mid: 125 }), stock(2)], { name: "falcon-ai" })), 2);
  assert.equal(await lockForecastWeek(db, week([stock(1, { mid: 90 })], { version: "2" })), 3);
  assert.deepEqual((await owner(STOCKS)).map((s) => [s.lock_seq, s.cik, s.mid]), [[1, 1, 110], [2, 1, 125], [2, 2, 110], [3, 1, 90]]);
  const due = (name: string, version: string) => dueWork(db, QUARTER, night(QUARTER), placeOf({ name, version }));
  assert.deepEqual((await due("falcon-ai", "1")).settle, [{ seq: 2, day: DAY, sessions: 63 }]);
  assert.deepEqual((await due("falcon-forecast", "1")).settle, [{ seq: 1, day: DAY, sessions: 63 }]);
  assert.throws(() => placeOf({ name: "x' or 1", version: "1" }), /cannot be the name/);
  for (const [what, bad] of [["cells", stock(1, { cells: "1|2|3" })], ["inputs", stock(1, { inputs: [1, 2] })], ["measured", stock(1, { measured: "profit" })]] as const) await assert.rejects(lockForecastWeek(db, week([bad], { version: "3" })), /do not fit/, what);
  await assert.rejects(lockForecastWeek(db, week([stock(1, { low: 111 })], { version: "3" })), /check constraint/);
  await assert.rejects(lockForecastWeek(db, { ...week([stock(1)]), about: { version: "1" } as never }), /name and the version/);
  await assert.rejects(lockForecastWeek(db, week([stock(1)], { version: "3" }, addDays(DAY, -7))), /is not this week/);
});

test("two runs at the same time lock a week once, and a missed week is written down", async () => {
  const { owner, d, store, at } = await setup();
  await publish(owner, store, DAY);
  await Promise.all([at(night(DAY)), at(night(DAY)), runPriceForecast({ ...d, nowMs: night(DAY) })]);
  assert.equal((await owner(LOCKS)).length, 1);
  await publish(owner, store, "2027-02-22");
  await at(night("2027-02-22"));
  const locks = await owner(LOCKS);
  assert.deepEqual(locks.map((l) => [l.payload.day, l.payload.missed ?? false]), [[DAY, false], ["2027-02-16", true], ["2027-02-22", false]]);
  assert.equal(d.sent.filter((s) => s.includes("forecast job saved nothing for 2027-02-16")).length, 1);
});

test("what came is written next to it, and the record counts from what was locked", async () => {
  const { owner, store, db, as, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  const before = [await owner(LOCKS), await owner(STOCKS)];
  // Without figures nothing can be locked that week; what came is written all the same.
  await publish(owner, store, QUARTER, { financials: null });
  await at(night(QUARTER));
  const results = (n: number) => owner("select cik, price, priced_on::text as on, early, reason from falcon.price_forecast_results where sessions = $1 order by cik", [n]);
  const by = new Map((await results(63)).map((r) => [r.cik, r]));
  assert.equal(by.size, 30);
  near(by.get(1).price, closeOf(1, DAYS[D + 63]!));
  near(by.get(2).price, closeOf(2, DAYS[D + 63]!) * 10);
  assert.deepEqual([by.get(3).early, by.get(3).on], [true, DAYS[D + 20]], "it left: its last price");
  near(by.get(3).price, closeOf(3, DAYS[D + 20]!));
  assert.match((await owner("select error from falcon.price_forecast_runs order by id desc limit 1"))[0].error, /no financials/);
  const said = before[1]!.filter((s) => s.reason === "");
  const right = said.filter((s: any) => Math.sign(s.mid - s.close) === Math.sign(by.get(s.cik).price - s.close) && s.mid !== s.close).length;
  const errors: number[] = said.map((s: any) => Math.abs(by.get(s.cik).price / s.months3 - 1)).sort((a, b) => a - b);
  const [r] = (await as("falcon_reader", "select * from falcon.price_forecast_record()")) as any[];
  assert.deepEqual([r.model, r.version, r.sessions, Number(r.weeks), Number(r.finished), Number(r.right), Number(r.early), Number(r.unknown)], ["falcon-forecast", "1", 63, 1, 30, right, 1, 0]);
  near(r.middle_error, (errors[14]! + errors[15]!) / 2);
  await publish(owner, store, YEAR);
  await at(night(YEAR));
  assert.equal((await results(252)).length, 30);
  const [locks, stocks] = [await owner(LOCKS), await owner(STOCKS)];
  assert.deepEqual([locks.slice(0, 1), stocks.filter((s) => s.lock_seq === 1)], before);
  assert.equal((await db.query("select broken_at from falcon.verify_price_forecasts()"))[0]!.broken_at, null);
});

test("the page reads the locked row, as falcon_reader", async () => {
  type Read = { forecastOf: (query: unknown, cik: number, o: object) => Promise<Record<string, any>> };
  const { forecastOf } = (await import(new URL("../../../apps/web/app/app/forecast/read.ts", import.meta.url).href)) as Read;
  const { owner, as, store, at } = await setup();
  const query = (sql: string, params?: unknown[]) => as("falcon_reader", sql, params);
  const asked = { env: { NODE_ENV: "production" }, now: night(DAY) };
  assert.deepEqual(await forecastOf(query, 1, asked), { none: "none is made yet" });
  await publish(owner, store, DAY);
  await at(night(DAY));
  const [row] = await owner("select * from falcon.price_forecasts where cik = 1");
  const got = await forecastOf(query, 1, asked);
  assert.deepEqual([got.day, got.close, got.low, got.mid, got.high, got.months3, got.record], [DAY, row.close, row.low, row.mid, row.high, row.months3, "Tested on the past: direction right in 51 of 100"]);
  assert.deepEqual(got.rows.map((r: { name: string }) => r.name), ["Sales", "Profit margin", "Shares", "Profit per share", "Price to profit"]);
  assert.equal(got.rows.flatMap((r: any) => [r.last, r.low, r.mid, r.high]).length, 20);
  assert.deepEqual(await forecastOf(query, 5, asked), { none: "its sector is not known" });
});

test("figures that are missing, old or without what was written off lock nothing, and that is told", async () => {
  for (const [financials, why] of [[null, "the pack has no financials"], [figures("2027-01-29"), "the financials end on 2027-01-29"], [figures(DAY, { written: false }), "the financials do not have what companies wrote off: see impairments.json in packages/data-jobs/PACK.md"]] as const) {
    const { owner, store, at, d } = await setup();
    await publish(owner, store, DAY, { financials });
    for (let i = 0; i < 3; i++) await at(night(DAY) + i * 3_600_000);
    assert.equal((await owner(LOCKS)).length, 0);
    assert.deepEqual(d.sent, [`Falcon data: the forecast job failed twice in a row. ${why}`]);
  }
});

test("without its tables `daily` goes on, and that is said once", async () => {
  const { owner, d } = await setup({ tables: false });
  const store = d.pack!.store;
  await publish(owner, store, DAY);
  await owner("insert into falcon.runs (job, due_for, status) values ('pack', $1, 'ok')", [DAY]);
  for (let i = 0; i < 2; i++) await runPriceForecast({ ...d, nowMs: night(DAY) });
  assert.deepEqual(d.sent, [`Falcon data: no price forecasts are locked yet. Their tables come with supabase/migrations/${MIGRATION}.sql, which is not applied.`]);
  assert.match(runDaily.toString(), /runPriceForecast/);
});

test("nothing that was there before changes, by the migration or by its rollback, and it can be applied again", async () => {
  const { pg, owner } = await database();
  await pg.exec(migration("20261230130000_falcon_projections"));
  await owner("insert into falcon.locks (kind, key, payload) values ('view', 'older', '{}')");
  const catalog = async () => (await owner(CATALOG)).map((r) => r.x as string);
  const [before, held] = [await catalog(), await owner("select * from falcon.locks")];
  await pg.exec(migration(MIGRATION));
  const after = new Set(await catalog());
  assert.deepEqual(before.filter((x) => !after.has(x)), [], "changed or gone");
  const old = new Set(before);
  const come = [...after].filter((x) => !old.has(x));
  assert.ok(come.length > 40);
  assert.deepEqual(come.filter((x) => !/price_forecast/.test(x)), [], "everything new has its name");
  await owner("insert into falcon.price_forecast_runs default values");
  await pg.exec(rollback(MIGRATION));
  assert.deepEqual(await catalog(), before);
  assert.deepEqual(await owner("select * from falcon.locks"), held);
  await pg.exec(migration(MIGRATION));
});

/** A week of projections locked and settled on a database of its own. Prices and companies are invented. */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { test } from "node:test";
import { addDays, firstOfWeek, nyInstant, sessions, sessionsAfter } from "../src/calendar.ts";
import { runDaily, runProjection, type Deps } from "../src/jobs.ts";
import { layOut, type PriceRow } from "../src/pack.ts";
import type { PackStore } from "../src/pack-store.ts";
import { packed, type Row } from "../src/financials.ts";
import { lockWeek, projectDay, type Stock, type Week } from "../src/projection-locks.ts";
import { startDays } from "../scripts/projection/guard.ts";
import { dice } from "../scripts/projection/study.ts";
import { database, deps, fakeDatabento, memoryStore, migration, rollback } from "./helpers.ts";

const MIGRATION = "20261230130000_falcon_projections";
const DAYS = sessions("2026-01-05", "2028-04-28");
/** A Monday with a year of prices before it. */
const DAY = "2027-02-08";
const D = DAYS.indexOf(DAY);
const [QUARTER, YEAR] = [sessionsAfter(DAY, 69), sessionsAfter(DAY, 258)];

type Made = { cik: number; name?: string; sector?: string | null; to?: number; splits?: Record<number, number>; breaks?: number[]; price?: number };
const SPY = 884394;
const PLAIN: Made[] = Array.from({ length: 25 }, (_, k) => ({ cik: 100 + k }));
const COMPANIES: Made[] = [{ cik: SPY, name: "SPY", price: 500 }, { cik: 1 }, { cik: 2, splits: { [D + 10]: 10, [D + 100]: 0.5 } }, { cik: 3, to: D + 20 }, { cik: 4, breaks: [D + 30] }, { cik: 5, sector: null }, ...PLAIN];
/** Each on its own dice, so that the same company has the same prices in every pack. `change` puts another price in. */
function rowsOf(c: Made, last: string, change: (date: string, close: number) => number = (_, p) => p): PriceRow[] {
  const next = dice(c.cik);
  const out: PriceRow[] = [];
  let price = c.price ?? 50;
  for (let d = 0; d <= Math.min(c.to ?? Infinity, DAYS.indexOf(last)); d++) {
    price *= Math.exp(0.02 * (next() * 2 - 1) * 1.7);
    const split = c.splits?.[d] ?? null;
    if (split) price /= split;
    const close = change(DAYS[d]!, Math.round(price * 100) / 100);
    out.push({ cik: c.cik, date: DAYS[d]!, open: close, close, volume: 1e6, split });
  }
  return out;
}
const closeOf = (cik: number, date: string) => rowsOf(COMPANIES.find((c) => c.cik === cik)!, date).at(-1)!.close;

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
type Owner = Awaited<ReturnType<typeof database>>["owner"];
/** What version 2 reads: sales that grew for some, a purchase by an insider, results two weeks before. `through`: how far the figures go. */
function signalFiles(through: string): Record<string, Buffer> {
  const at = (day: string) => Date.parse(`${day}T21:00:00Z`) / 1000;
  const month = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  const figures = COMPANIES.filter((c) => c.cik !== SPY).map((c) => {
    const row = (end: string, value: number): Row => ({ figure: "revenue", end: month(end), months: 12, value, filing: 0, tag: "Revenues", worked: false });
    return { cik: c.cik, kind: "company" as const, foreign: false, filings: [{ accession: `${c.cik}-1`, form: "10-K", at: at("2027-01-29"), end: month("2026-12-31"), currency: "USD" }], rows: [row("2025-12-31", 100), row("2026-12-31", 100 + c.cik)] };
  });
  const [company, days] = [COMPANIES.map((_, i) => i).slice(1, 9), ["2027-01-20", "2027-01-27"]];
  return {
    "financials.bin": packed(figures, { built: `${through}T00:00:00Z`, through, hidden: [] }),
    "insider.json": Buffer.from(JSON.stringify({ company, at: company.map(() => at(days[0]!)), side: company.map(() => 0), value: company.map((c) => c * 1e6) })),
    "upcoming.json": Buffer.from(JSON.stringify({ company, at: company.map(() => at(days[1]!)) })),
  };
}

/** Puts the pack of a day where `daily` would have. */
async function publish(owner: Owner, store: PackStore, last: string, o: { companies?: Made[]; change?: (cik: number, date: string, close: number) => number; more?: Record<string, Buffer> } = {}) {
  const made = o.companies ?? COMPANIES;
  const days = DAYS.slice(0, DAYS.indexOf(last) + 1);
  const { companies, blocks } = layOut(
    made.flatMap((c) => rowsOf(c, last, o.change && ((date, close) => o.change!(c.cik, date, close)))),
    new Set(made.flatMap((c) => (c.breaks ?? []).map((d) => `${c.cik} ${DAYS[d]}`))),
    made.map((c) => ({ cik: c.cik, ticker: `T${c.cik}`, name: c.name ?? "Invented Tools Inc.", sector: c.sector === undefined ? "Industrials" : c.sector, benchmark: c.cik === SPY })),
    days,
  );
  const sectors = ["Industrials", "Unknown"];
  const column = (k: "cik" | "ticker" | "name" | "first" | "length" | "start" | "splits" | "breaks") => companies.map((c) => c[k]);
  const pack = { days, closes: days.map((day) => nyInstant(day, 960) / 1000), sectors, cells: blocks.cells, benchmark: 0, companies: { cik: column("cik"), ticker: column("ticker"), name: column("name"), sector: companies.map((c) => sectors.indexOf(c.sector ?? "Unknown")), first: column("first"), length: column("length"), start: column("start"), splits: column("splits"), breaks: column("breaks") } };
  const files: Record<string, Buffer> = { ...o.more, "pack.json": Buffer.from(JSON.stringify(pack)), "prices.bin": Buffer.concat([blocks.open, blocks.close, blocks.volume, blocks.typical].map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength))) };
  for (const [name, body] of Object.entries(files)) await store.put(`packs/${last}/${name}.gz`, zlib.gzipSync(body));
  await owner(`insert into falcon.packs (built, last_day, through, folder, files) values ($1, $2, '{}', $3, $4)`, [`${last}T23:59:00Z`, last, `packs/${last}`, JSON.stringify(Object.entries(files).map(([name, body]) => ({ name, sha256: sha(body) })))]);
}

/** The night after a session, when its prices have come. */
const night = (session: string) => nyInstant(addDays(session, 1), 90);

async function setup({ tables = true } = {}) {
  const { pg, db, owner, as } = await database();
  if (tables) await pg.exec(migration(MIGRATION));
  for (const c of COMPANIES) await owner(`insert into falcon.companies (cik, name, ticker) values ($1, 'x', $2)`, [c.cik, `T${c.cik}`]);
  const store = { ...memoryStore(), link: async () => "", remove: async () => undefined } as PackStore;
  const shares = Buffer.from(JSON.stringify(COMPANIES.map((c) => [c.cik, "2026-09-30", 1e8])));
  await store.put(`cache/${sha(shares)}.gz`, zlib.gzipSync(shares));
  await store.put("cache/list.json", Buffer.from(JSON.stringify({ "shares/dei-2026q3.json": { sha256: sha(shares) }, "filings.ndjson": { sha256: "not asked for" } })));
  const d = deps(db, fakeDatabento(), { pack: { store, build: async () => assert.fail("no pack is made here") }, rates: async () => [{ day: "2027-01-01", months3: 0.04, year1: 0.04 }, ...DAYS.map((day) => ({ day, months3: 0.04, year1: 0.04 }))] } as Partial<Deps>);
  /** `daily`'s own step at a moment, and the database's clock with it. */
  const at = async (ms: number) => {
    await owner(`create or replace function falcon.projection_now() returns timestamp language sql stable as $$ select timestamptz '${new Date(ms).toISOString()}' at time zone 'America/New_York' $$`);
    await runProjection({ ...d, nowMs: ms });
  };
  return { pg, db, owner, as, store, d, at };
}
const LOCKS = "select seq::int, key, payload from falcon.locks order by seq";
const STOCKS = "select * from falcon.projections order by lock_seq, cik";
const EMPTY: Week = { day: DAY, about: { models: [{ name: "falcon-projection", version: "1" }], shown: "1" }, stocks: [] };
const near = (a: number, b: number) => assert.ok(Math.abs(a / b - 1) < 1e-5, `${a} is not ${b}`);

test("the first session of a week is the start day of the test", () => {
  assert.equal(firstOfWeek("2027-01-20"), "2027-01-19", "Monday was a holiday");
  assert.equal(firstOfWeek("2027-02-14"), DAY, "Sunday belongs to the week before");
  assert.deepEqual([...new Set(DAYS.map(firstOfWeek))], startDays(DAYS, DAYS[0]!, DAYS.at(-1)!));
});

test("a week is locked once, with its reasons for none, and a later correction of a price changes nothing", async () => {
  const { owner, db, store, at } = await setup();
  await publish(owner, store, addDays(DAY, -3));
  await at(night(addDays(DAY, -3)));
  assert.equal((await owner(LOCKS)).length, 1, "the week before, whose first session is there");
  await publish(owner, store, DAY);
  await at(night(DAY));
  const locks = await owner(LOCKS);
  assert.equal(locks.length, 2);
  const { payload, seq, key } = locks[1];
  assert.equal(key, "projection:2027-W06");
  assert.deepEqual([payload.models, payload.shown, payload.day, payload.late, payload.rows, payload.projected], [[{ name: "falcon-projection", version: "1" }], "1", DAY, false, 30, 29]);
  assert.deepEqual(payload.results_from, { 63: QUARTER, 252: YEAR });
  assert.equal(payload.reasons.fund, "It is a fund, or SEC lists no industry for it.");
  const stocks = (await owner(STOCKS)).filter((r) => r.lock_seq === seq);
  assert.equal(stocks.length, 30);
  const one = stocks.find((r) => r.cik === 1);
  near(one.close, closeOf(1, DAY));
  const [p10, , p50, , p90, above, ...year] = one.points;
  near(p50, one.close);
  assert.ok(one.points.length === 12 && year[0] < p10 && year[4] > p90 && above > 0.4 && above < 0.6 && one.own_width > 0.01 && one.inputs.length === 32);
  const fund = stocks.find((r) => r.cik === 5);
  assert.deepEqual([fund.reason, fund.points, fund.own_width], ["fund", null, null]);

  await at(night(DAY) + 3_600_000);
  assert.equal((await owner("select count(*)::int as n from falcon.projection_runs"))[0].n, 2, "an hour later there is nothing to do");
  await publish(owner, store, addDays(DAY, 1), { change: (_, date, close) => (date === DAY ? close * 3 : close) });
  await at(night(addDays(DAY, 1)));
  assert.deepEqual((await owner(STOCKS)).filter((r) => r.lock_seq === seq), stocks);
  assert.deepEqual(await owner(LOCKS), locks);
  assert.deepEqual((await db.query("select weeks::int, broken_at from falcon.verify_projections()"))[0], { weeks: 2, broken_at: null });
  assert.deepEqual((await db.query("select checked::int, broken_at from falcon.verify_locks()"))[0], { checked: 2, broken_at: null });
});

test("wrong prices after the day change nothing", async () => {
  const locked = async (last: string, change?: (cik: number, date: string, close: number) => number) => {
    const { owner, store, at } = await setup();
    // Late in the week: the pack knows more than the projection may.
    await publish(owner, store, last, { change, more: signalFiles(last) });
    await at(night(last));
    const [lock] = await owner(LOCKS);
    return { stocks: await owner(STOCKS), late: lock.payload.late, hash: lock.payload.rows_sha256 };
  };
  const right = await locked(DAY);
  const late = await locked("2027-02-12", (cik, date, close) => (date > DAY ? close * (cik % 2 ? 40 : 0.01) : close));
  assert.deepEqual([right.late, late.late], [false, true], "and it says that it came late");
  assert.deepEqual(late.stocks, right.stocks);
  assert.equal(late.hash, right.hash);
});

test("every change of a projection or a result is refused, for the job and for the owner, and one that gets through is found", async () => {
  const { owner, db, as, store, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  await db.query("insert into falcon.projection_results (lock_seq, cik, sessions, price, priced_on) values (1, 1, 63, 10, $1)", [QUARTER]);
  for (const [t, set] of [["projections", "own_width = 1"], ["projection_results", "price = 1"]] as const) {
    for (const sql of [`update falcon.${t} set ${set}`, `delete from falcon.${t}`, `truncate falcon.${t}`]) await assert.rejects(db.query(sql), /permission denied/, sql);
    for (const setting of ["origin", "replica"]) {
      await owner(`set session_replication_role = ${setting}`);
      await assert.rejects(owner(`update falcon.${t} set ${set}`), /insert only: update refused/);
      await assert.rejects(owner(`delete from falcon.${t}`), /insert only: delete refused/);
      await assert.rejects(owner(`truncate falcon.${t} cascade`), /insert only: truncate refused/);
    }
    await owner("set session_replication_role = origin");
  }
  await assert.rejects(db.query("insert into falcon.projections (lock_seq, cik, inputs, reason) values (1, 101, sha256(''), 'fund')"), /permission denied/, "nothing is added to a locked week");
  await assert.rejects(as("falcon_reader", `select falcon.lock_projections('${DAY}', '{}', '[]')`), /permission denied/);
  for (const role of ["anon", "authenticated", "service_role"]) for (const t of ["projections", "projection_results"]) await assert.rejects(as(role, `select 1 from falcon.${t}`), /permission denied/);
  assert.equal(((await as("falcon_reader", "select 1 from falcon.projections limit 1")) as unknown[]).length, 1);

  // Somebody who owns the database switches the protection off.
  const broken = async () => (await owner("select broken_at::int from falcon.verify_projections()"))[0].broken_at;
  assert.equal(await broken(), null);
  await owner("alter table falcon.projections disable trigger refuse_change");
  const [{ points }] = await owner("select points::text as points from falcon.projections where cik = 1");
  await owner("update falcon.projections set points[5] = points[5] * 1.001 where cik = 1");
  assert.equal(await broken(), 1);
  await owner("update falcon.projections set points = $1::real[] where cik = 1", [points]);
  assert.equal(await broken(), null);
  await owner("delete from falcon.projections where cik = 5");
  assert.equal(await broken(), 1);
});

test("both versions are locked from the same inputs; without good figures only the first, and that is said once a week", async () => {
  const locked = async (more: Record<string, Buffer>) => {
    const { owner, store, at, d } = await setup();
    await publish(owner, store, DAY, { more });
    await at(night(DAY));
    await at(night(DAY) + 3_600_000);
    const [lock] = await owner(LOCKS);
    return { models: lock.payload.models.map((m: { version: string }) => m.version), shown: lock.payload.shown, stocks: await owner(STOCKS), sent: d.sent };
  };
  const both = await locked(signalFiles("2027-02-07"));
  assert.deepEqual([both.models, both.shown, both.sent], [["1", "2"], "2", []]);
  const one = await locked({});
  assert.deepEqual([one.models, one.shown], [["1"], "1"]);
  assert.deepEqual(one.sent, [`Falcon data: only version 1 of the projections is locked for the week of ${DAY}, version 2 is not. the pack has no financials`]);
  const moved = both.stocks.filter((s, i) => {
    assert.deepEqual([s.close, s.own_width, s.reason, s.points?.slice(0, 12)], [one.stocks[i].close, one.stocks[i].own_width, one.stocks[i].reason, one.stocks[i].points ?? undefined], "version 1 is the same with and without version 2");
    return s.points && s.points[14] !== s.points[2];
  });
  assert.ok(moved.length > 20, `version 2 moves the middle: ${moved.length}`);
  const old = await locked(signalFiles("2027-01-31"));
  assert.deepEqual([old.models, old.sent.length, /the financials end on 2027-01-31$/.test(old.sent[0]!)], [["1"], 1, true]);
  const { "insider.json": _, ...rest } = signalFiles("2027-02-07");
  assert.deepEqual((await locked(rest)).models, ["1"], "nor without the insiders");
});

test("two runs at the same time lock a week once", async () => {
  const { owner, db, store, at, d } = await setup();
  await publish(owner, store, DAY);
  await Promise.all([at(night(DAY)), at(night(DAY)), runProjection({ ...d, nowMs: night(DAY) })]);
  assert.equal((await owner(LOCKS)).length, 1);
  assert.equal((await owner(STOCKS)).length, 30);
  // Also past the record of runs, and from another day of that week.
  assert.deepEqual(await Promise.all([DAY, addDays(DAY, 1)].map((day) => lockWeek(db, { ...EMPTY, day }))), [null, null]);
});

test("a missed week is written down and never made up for", async () => {
  const { owner, db, d, store, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  const [second, third] = ["2027-02-16", "2027-02-22"];
  // The next prices come when the second week is over. Its first session is a Tuesday.
  await publish(owner, store, third);
  await at(night(third));
  const locks = await owner(LOCKS);
  assert.deepEqual(locks.map((l) => [l.payload.day, l.payload.missed ?? false]), [[DAY, false], [second, true], [third, false]]);
  assert.equal(d.sent.filter((s) => s.includes(`projection job saved nothing for ${second}`)).length, 1);
  await at(night(third) + 3_600_000);
  assert.equal((await owner(LOCKS)).length, 3);
  await assert.rejects(lockWeek(db, { ...EMPTY, day: second }), /is not this week/, "the database refuses it too");
  await owner(`create or replace function falcon.projection_now() returns timestamp language sql stable as $$ select timestamp '2027-02-17 03:00' $$`);
  assert.equal(await lockWeek(db, { ...EMPTY, day: second }), null, "also when its clock says that it is still that week");
  assert.equal((await db.query("select weeks::int, broken_at from falcon.verify_projections()"))[0]!.weeks, 2);
});

test("what came is written next to it: a split, a company that left, an unclear split, and one without prices", async () => {
  const { owner, store, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  const before = [await owner(LOCKS), await owner(STOCKS)];
  const results = (n: number) => owner("select cik, price, priced_on::text as on, early, reason from falcon.projection_results where sessions = $1 order by cik", [n]);

  // Not a session too early. Other weeks in between do not matter here, so nobody runs in them.
  await publish(owner, store, DAYS[D + 68]!);
  await at(night(DAYS[D + 68]!));
  assert.equal((await results(63)).length, 0);
  const without = COMPANIES.filter((c) => c.cik !== 100);
  await publish(owner, store, QUARTER, { companies: without });
  await at(night(QUARTER));
  const end = DAYS[D + 63]!;
  const by = new Map((await results(63)).map((r) => [r.cik, r]));
  assert.equal(by.size, 28, "all but the one that the pack left out");
  near(by.get(1).price, closeOf(1, end));
  assert.equal(by.get(1).on, end);
  // Ten new shares for an old one: ten times the price in the shares of the first day.
  near(by.get(2).price, closeOf(2, end) * 10);
  assert.deepEqual([by.get(3).early, by.get(3).on], [true, DAYS[D + 20]]);
  near(by.get(3).price, closeOf(3, DAYS[D + 20]!));
  assert.deepEqual(by.get(4), { cik: 4, price: null, on: null, early: false, reason: "unclear split" });
  assert.ok(!by.has(5) && !by.has(100), "a stock without a projection has no result");

  await publish(owner, store, DAYS[D + 90]!, { companies: without });
  await at(night(DAYS[D + 90]!));
  assert.equal((await results(63)).find((r) => r.cik === 100).reason, "no prices", "and it is counted as not known a month later");

  await publish(owner, store, YEAR);
  await at(night(YEAR));
  const year = new Map((await results(252)).map((r) => [r.cik, r]));
  assert.equal(year.size, 29);
  near(year.get(2).price, closeOf(2, DAYS[D + 252]!) * 5);
  assert.equal(year.get(3).early, true);
  const [locks, stocks] = [await owner(LOCKS), await owner(STOCKS)];
  assert.deepEqual([locks.slice(0, 1), stocks.filter((s) => s.lock_seq === 1)], before);
  assert.equal((await owner("select broken_at from falcon.verify_projections()"))[0].broken_at, null);
});

test("the record counts from what was locked, and the simple method on the same stocks", async () => {
  const { owner, db } = await setup();
  await owner(`create or replace function falcon.projection_now() returns timestamp language sql stable as $$ select timestamp '${addDays(DAY, 1)} 01:30' $$`);
  const wide = [80, 90, 100, 110, 120, 0.5];
  // Of the second version, narrower.
  const narrow = [90, 95, 100, 105, 112, 0.5];
  // Its simple ranges: 100 times e to the power of the points of `b`, for a width of 1 over 63 sessions.
  const stock = (cik: number): Stock => ({ cik, close: 100, own_width: 1 / Math.sqrt(63), inputs: `\\x${"0".repeat(64)}`, reason: "", points: [...wide, ...wide, ...narrow, ...narrow] });
  const about = { models: [{ name: "m", version: "1" }, { name: "m", version: "2" }], b: [Math.log(0.7), Math.log(0.95), 0, Math.log(1.05), Math.log(1.3)] };
  await assert.rejects(lockWeek(db, { ...EMPTY, stocks: [stock(1)] }), /do not fit/);
  await db.query("select falcon.lock_projections($1, $2, $3)", [DAY, JSON.stringify(about), JSON.stringify([1, 2, 3, 4, 100, 101].map(stock))]);
  assert.deepEqual(await db.query("select * from falcon.projection_record()"), []);
  const came: Array<[number, number | null, boolean?]> = [[1, 110], [2, 92], [3, 75, true], [4, null], [100, 104], [101, 125]];
  for (const [cik, price, early] of came) await db.query("insert into falcon.projection_results (lock_seq, cik, sessions, price, priced_on, early, reason) values (1, $1, 63, $2, $3, $4, $5)", [cik, price, price && QUARTER, early ?? false, price ? "" : "unclear split"]);
  const [r, second] = await owner("select model, version, sessions, weeks::int, finished::int, in50::int, in80::int, simple50::int, simple80::int, early::int, unknown::int from falcon.projection_record()");
  assert.deepEqual(r, { model: "m", version: "1", sessions: 63, weeks: 1, finished: 5, in50: 3, in80: 3, simple50: 1, simple80: 5, early: 1, unknown: 1 });
  assert.deepEqual(second, { ...r, version: "2", in50: 1, in80: 3 });
});

test("the pages read the locked week and the record, as falcon_reader", async () => {
  type Read = { projectionOf: (cik: number, o: object) => Promise<Record<string, unknown> | null>; readRecord: (o: object) => Promise<{ weeks: number; missed: number; first: object; outcomes: Array<Record<string, unknown>> }> };
  const { projectionOf, readRecord } = (await import(new URL("../../../apps/web/app/app/projection/read.ts", import.meta.url).href)) as Read;
  const { owner, as, store, at } = await setup();
  const asked = { prices: true, query: (sql: string, params?: unknown[]) => as("falcon_reader", sql, params), env: { NODE_ENV: "production" }, now: night(DAY) };
  assert.deepEqual(await projectionOf(1, asked), { none: "No projections are locked yet." });
  assert.deepEqual(await readRecord(asked), { weeks: 0, missed: 0, since: null, first: null, outcomes: [] });
  await publish(owner, store, DAY, { more: signalFiles("2027-02-07") });
  await at(night(DAY));
  const [row] = await owner("select close, points from falcon.projections where cik = 1");
  const [p10, p25, p50, p75, p90] = row.points.slice(12);
  const got = (await projectionOf(1, asked))!;
  assert.deepEqual([got.version, got.day, got.close, got.months3], ["2", DAY, row.close, { p10, p25, p50, p75, p90 }]);
  assert.deepEqual(await projectionOf(5, asked), { none: "It is a fund, or SEC lists no industry for it." });
  await publish(owner, store, QUARTER);
  await at(night(QUARTER));
  const record = await readRecord(asked);
  assert.deepEqual([record.weeks, record.missed > 5, record.first, record.outcomes.map((o) => [o.version, o.sessions, o.finished, o.unknown])], [2, true, { 63: QUARTER, 252: YEAR }, [["1", 63, 28, 1], ["2", 63, 28, 1]]]);
});

test("a failure is a failed run, tried again and told after the second", async () => {
  const { owner, d, store, at } = await setup();
  await publish(owner, store, DAY);
  const rates = d.rates;
  d.rates = async () => Promise.reject(new Error("the Treasury answered 503"));
  for (let i = 0; i < 3; i++) await at(night(DAY) + i * 3_600_000);
  assert.deepEqual(d.sent, ["Falcon data: the projection job failed twice in a row. the Treasury answered 503"]);
  assert.equal((await owner(LOCKS)).length, 0);
  d.rates = rates;
  await at(night(DAY) + 10_800_000);
  assert.equal((await owner(LOCKS)).length, 1);
  assert.deepEqual(await owner("select status from falcon.projection_runs order by id"), ["failed", "failed", "failed", "ok"].map((status) => ({ status })));
  assert.equal((await owner("select count(*)::int as n from falcon.runs"))[0].n, 0, "the other jobs' runs know nothing of it");
});

test("without its tables the daily job goes on and says so once", async () => {
  const { owner, d } = await setup({ tables: false });
  const daily = { ...d, nowMs: night(DAY), pack: { ...d.pack!, build: async () => assert.fail("no prices, no pack") } };
  // Everything else of the day is done.
  await owner("insert into falcon.runs (job, due_for, status) select job, d::date, 'ok' from unnest(array['prices', 'options', 'results']) job, generate_series('2027-01-20'::date, '2027-02-08', '1 day') d");
  for (let i = 0; i < 3; i++) await runDaily(daily);
  assert.equal(d.sent.filter((s) => s.includes(MIGRATION)).length, 1);
  assert.ok(!d.sent.some((x) => /projection job/.test(x)));
});

/** Every table, column, check, index, trigger, policy, function and right there is, one line for each. */
const CATALOG = `
  select concat_ws(' ', 'table', c.oid, n.nspname, c.relname, c.relkind, c.relacl, c.relrowsecurity, c.relforcerowsecurity, c.relnatts, c.relowner, c.reloptions) as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'column', c.relname, a.attnum, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attacl, pg_get_expr(d.adbin, d.adrelid))
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname in ('public', 'falcon') and a.attnum > 0
  union all select concat_ws(' ', 'check', c.oid, conrelid::regclass, conname, convalidated, pg_get_constraintdef(c.oid)) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'index', indexrelid, pg_get_indexdef(indexrelid)) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'trigger', oid, pg_get_triggerdef(oid), tgenabled) from pg_trigger where not tgisinternal
  union all select concat_ws(' ', 'policy', oid, polname, polrelid::regclass, polcmd, polroles, pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) from pg_policy
  union all select concat_ws(' ', 'function', p.oid, pg_get_functiondef(p.oid), p.proacl) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'schema', nspname, nspacl) from pg_namespace where nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'role', rolname, rolsuper, rolbypassrls, rolconfig) from pg_roles
  order by 1`;

test("nothing that was there before changes, by the migration or by its rollback", async () => {
  const { pg, owner } = await database();
  await owner("insert into falcon.runs (job, due_for, status) values ('pack', '2027-02-08', 'ok')");
  await owner("insert into falcon.locks (kind, key, payload) values ('view', 'older', '{}')");
  const catalog = async () => (await owner(CATALOG)).map((r) => r.x as string);
  const rows = async () => [await owner("select * from falcon.runs"), await owner("select * from falcon.locks")];
  const [before, held] = [await catalog(), await rows()];
  assert.ok(before.length > 300 && before.some((x) => x.includes("runs_job_check")), String(before.length));
  await pg.exec(migration(MIGRATION));
  const after = new Set(await catalog());
  assert.deepEqual(before.filter((x) => !after.has(x)), [], "changed or gone");
  const old = new Set(before);
  const come = [...after].filter((x) => !old.has(x));
  assert.ok(come.length > 40);
  assert.deepEqual(come.filter((x) => !/projection/.test(x)), [], "everything new has its name");
  assert.deepEqual(await rows(), held);
  await owner("insert into falcon.projection_runs default values");
  await pg.exec(rollback(MIGRATION));
  assert.deepEqual(await catalog(), before);
  assert.deepEqual(await rows(), held);
});

test("the rollback takes away what the migration brought, keeps the locks, and it can be applied again", async () => {
  const { pg, owner, db, store, at } = await setup();
  await publish(owner, store, DAY);
  await at(night(DAY));
  const things = () => owner("select relname as name from pg_class where relnamespace = 'falcon'::regnamespace union select proname from pg_proc where pronamespace = 'falcon'::regnamespace order by 1");
  await owner("select 1");
  await pg.exec(rollback(MIGRATION));
  const after = await things();
  const fresh = await database();
  assert.deepEqual(after, await fresh.owner("select relname as name from pg_class where relnamespace = 'falcon'::regnamespace union select proname from pg_proc where pronamespace = 'falcon'::regnamespace order by 1"));
  assert.deepEqual((await db.query("select checked::int, broken_at from falcon.verify_locks()"))[0], { checked: 1, broken_at: null });
  await owner("select 1");
  await pg.exec(migration(MIGRATION));
});

test("every stock of the pack is in the week, and a day that the prices do not have is refused", () => {
  const rows = COMPANIES.flatMap((c) => rowsOf(c, DAY));
  const { companies, blocks } = layOut(rows, new Set(), COMPANIES.map((c) => ({ cik: c.cik, ticker: `T${c.cik}`, name: "Invented Tools Inc.", sector: "Industrials", benchmark: c.cik === SPY })), DAYS.slice(0, D + 1));
  const m = { days: DAYS.slice(0, D + 1), firms: companies.map((c) => ({ ...c, sector: c.sector!, sic: null, left: null })), close: blocks.close, typical: blocks.typical, spy: 0 };
  const rates = [{ day: addDays(DAY, -3), months3: 0.04, year1: 0.04 }];
  assert.equal(projectDay(m, DAY, new Map(), rates, null).stocks.length, COMPANIES.length - 1);
  assert.throws(() => projectDay(m, addDays(DAY, 1), new Map(), rates, null), /do not have/);
});

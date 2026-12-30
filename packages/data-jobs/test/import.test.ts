import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { companyRows } from "../src/companies.ts";
import { PLAN_SHARE, peak, readDisk, used, waitForRoom } from "../src/disk.ts";
import { backfill, copyPrices, copyReleases, dryRun, fillDays, fillHistory, plan } from "../src/import.ts";
import { lockForecasts } from "../src/forecast.ts";
import { addressFor, newLogin, verifier } from "../src/login.ts";
import { nyInstant, sessions } from "../src/calendar.ts";
import { addCompanies, database, deps, fakeDatabento } from "./helpers.ts";

const list = companyRows({ "1": ["Alpha Inc", ["AAA"]], "2": ["Berkshire", ["BRK.B"]], "3": ["New Inc", ["NEW"]], "4": ["Empty Inc", ["EEE"]] } as never, { generatedAt: "2026-12-06", companies: {} } as never);

const quick = { diskGb: "8", pauseMs: 0, sleep: async () => undefined, log: () => undefined };

/** The old site's three price tables, with a company's bars, a class share, a stranger, and a ticker somebody had before. */
async function old() {
  const d = await database();
  await d.pg.exec(`
    create table public.prices_daily (ticker text, date date, open float8, high float8, low float8, close float8, volume bigint, primary key (ticker, date));
    create table public.prices_splits (ticker text, date date, ratio float8, detail text);
    create table public.prices_listings (ticker text, listed_from date, status text);
    insert into public.prices_daily select t, d::date, c, c, c, c, 100 from (values ('AAA', '2024-07-02', 10), ('AAA', '2024-07-03', 5), ('AAA', '2024-07-08', 5), ('BRK-B', '2024-07-05', 2), ('BRK-B', '2024-07-08', 2), ('GONE', '2024-07-02', 3), ('NEW', '2024-07-03', 9), ('NEW', '2024-07-08', 1)) x(t, d, c);
    insert into public.prices_splits values ('AAA', '2024-07-03', 2, 'x'), ('GONE', '2024-07-03', 2, 'x'), ('BRK-B', '2024-07-08', 1, 'cancelled by hand');
    insert into public.prices_listings values ('NEW', '2024-07-08', 'cut'), ('AAA', '2024-07-08', 'review');
    -- The command runs as the owner. The jobs' role cannot read the old tables, so the test lets it.
    grant select on all tables in schema public to falcon_jobs; grant execute on function pg_catalog.pg_ls_waldir() to falcon_jobs;`);
  return d;
}

test("the dry run reports rows, companies and gaps, and writes nothing", async () => {
  const { db, owner } = await old();
  const r = await dryRun(db, list, () => undefined);
  assert.equal(r.rowsRead, 8);
  assert.equal(r.rowsKept, 6);
  assert.equal(r.otherHolders, 1);
  assert.equal(r.splits, 1);
  assert.deepEqual(r.withoutPrices, ["SPY", "EEE"]);
  assert.deepEqual(r.gaps.filter((g) => g.kind !== "no prices"), [
    { ticker: "BRK-B", kind: "starts late", from: "2024-07-02", to: "2024-07-04" },
    { ticker: "NEW", kind: "starts late", from: "2024-07-02", to: "2024-07-07" },
    { ticker: "AAA", kind: "missing day", from: "2024-07-05", to: "2024-07-05" },
  ]);
  assert.equal((await owner("select (select count(*) from falcon.companies)::int + (select count(*) from falcon.runs)::int as n"))[0].n, 0);
});

test("the copy: right rows, right company, splits marked; a second one adds only what is new", async () => {
  const { db, owner } = await old();
  const before = await owner("select * from public.prices_daily order by 1, 2");
  assert.equal(await copyPrices(db, list, quick), 6);
  assert.equal(await copyPrices(db, list, quick), 0);
  assert.deepEqual(await owner("select cik::int, date::text, close from falcon.prices order by 1, 2"), [
    { cik: 1, date: "2024-07-02", close: 10 }, { cik: 1, date: "2024-07-03", close: 5 }, { cik: 1, date: "2024-07-08", close: 5 },
    { cik: 2, date: "2024-07-05", close: 2 }, { cik: 2, date: "2024-07-08", close: 2 }, { cik: 3, date: "2024-07-08", close: 1 },
  ]);
  assert.deepEqual(await owner("select cik::int, date::text, split_ratio from falcon.prices where split_ratio is not null"), [{ cik: 1, date: "2024-07-03", split_ratio: 2 }]);
  assert.equal((await owner("select ticker_history->-1->>'from' as f from falcon.companies where ticker = 'NEW'"))[0].f, "2024-07-08");
  assert.deepEqual(await owner("select * from public.prices_daily order by 1, 2"), before);
  await owner("insert into public.prices_daily values ('AAA', '2024-08-01', 6, 6, 6, 6, 100)");
  assert.equal(await copyPrices(db, list, quick), 1);
});

test("the purchase asks only for the companies without any price, and buys nothing without --max-usd", async () => {
  const { db, owner } = await old();
  await copyPrices(db, list, quick);
  const bento = fakeDatabento();
  const said: string[] = [];
  const d = { ...deps(db, bento, { nowMs: nyInstant("2026-12-26", 600) }), log: (l: string) => void said.push(l) };
  await backfill(d, 0);
  assert.deepEqual(said.filter((l) => l.startsWith("  ")), ["  EEE  Empty Inc", "  SPY  SPDR S&P 500 ETF Trust"], "a quote names the companies");
  await assert.rejects(backfill(d, 1), /--symbols is needed to buy/);
  await assert.rejects(backfill(d, 1, ["EEE", "AAA"]), /nothing was bought: .*AAA$/, "AAA has prices");
  assert.equal(bento.bought.length, 0);
  await backfill(d, 1, ["EEE", "SPY"]);
  assert.ok(bento.bought.length > 0 && bento.bought.every((b) => [...b.symbols].sort().join() === "EEE,SPY"), JSON.stringify(bento.bought));
  assert.deepEqual(await owner("select ticker, max(date)::text as d from falcon.prices join falcon.companies using (cik) where ticker in ('SPY', 'EEE') group by 1 order by 1"), [{ ticker: "EEE", d: "2024-07-08" }, { ticker: "SPY", d: "2024-07-08" }]);
  const n = bento.bought.length;
  await backfill(d, 0);
  assert.match(said.at(-1)!, /every company has prices/);
  assert.equal(bento.bought.length, n);
});

test("the days before a late first price: priced by default, then only those days, and not those of an older company with the ticker", async () => {
  const { db, owner } = await old();
  await copyPrices(db, list, quick);
  // Heard of late: the job bought September 4 for CCC, DDD and FFF, though only FFF is new. DDD's ticker was another company's until July 19.
  await owner(`insert into falcon.companies (cik, name, ticker, symbols, ticker_history) select x.cik, x.t || ' Inc', x.t, array[x.t], jsonb_build_array(jsonb_build_object('ticker', x.t, 'from', x.f, 'to', null)) from (values (11, 'CCC', null), (12, 'DDD', null), (13, 'FFF', '2024-09-04')) x(cik, t, f)`);
  await owner(`insert into falcon.prices (cik, date, open, high, low, close, volume) select c, '2024-09-04', 10, 11, 9, 10, 1000 from unnest(array[11, 12, 13]) c`);
  const bento = fakeDatabento({ bar: (s, day) => (s === "DDD" && day > "2024-07-19" && day < "2024-08-28" ? null : sessions(day, day).length ? { open: 10, high: 11, low: 9, close: 10, volume: 1000 } : null) });
  const said: string[] = [];
  const d = { ...deps(db, bento, { nowMs: nyInstant("2026-12-26", 600) }), log: (l: string) => void said.push(l) };
  const stored = () => owner("select cik::int as cik, count(*)::int as n, min(date)::text as a from falcon.prices where cik > 10 and cik < 20 group by 1 order by 1");

  await assert.rejects(fillHistory(d, undefined, 0), /--from is needed/);
  await fillHistory(d, "2024-08-01", 0);
  assert.deepEqual(said.filter((l) => l.startsWith("  ")), ["  CCC  CCC Inc  first price 2024-09-04", "  DDD  DDD Inc  first price 2024-09-04"]);
  assert.match(said.at(-1)!, /of 2 companies would cost \$0\.0100/);
  await assert.rejects(fillHistory(d, "2024-08-01", 1), /--disk-gb is needed/);
  assert.equal(bento.bought.length, 0);

  await fillHistory(d, "2024-08-01", 1, "8");
  assert.deepEqual(bento.bought, [{ symbols: ["CCC", "DDD"], start: "2024-07-02", end: "2024-09-04" }]);
  assert.deepEqual(await stored(), [{ cik: 11, n: sessions("2024-07-02", "2024-09-04").length, a: "2024-07-02" }, { cik: 12, n: 5, a: "2024-08-28" }, { cik: 13, n: 1, a: "2024-09-04" }]);
  assert.equal((await owner("select ticker_history->-1->>'from' as f from falcon.companies where cik = 12"))[0].f, "2024-08-28");
  // Nothing is asked for a second time: CCC starts with the prices themselves, DDD where its ticker became its own.
  await fillHistory(d, "2024-08-01", 1, "8");
  assert.match(said.at(-1)!, /no company has its first price/);
  assert.equal(bento.bought.length, 1);
});

test("the reader's address and verifier", () => {
  assert.equal(addressFor("postgres://postgres.abc:old%21@aws-1-eu.pooler.supabase.com:5432/postgres?x=1", "falcon_reader", "pw"), "postgres://falcon_reader.abc:pw@aws-1-eu.pooler.supabase.com:6543/postgres?x=1");
  assert.equal(addressFor("postgres://postgres.abc:old%21@aws-1-eu.pooler.supabase.com:5432/postgres", "falcon_jobs", "pw"), "postgres://falcon_jobs.abc:pw@aws-1-eu.pooler.supabase.com:5432/postgres");
  assert.match(verifier("pencil", Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64")), /^SCRAM-SHA-256\$4096:W22ZaJ0SNY7soEsUEjb6gQ==\$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=$/);
});

test("a new login: one line in the env file, the rest of it untouched, and no password in the statement", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "falcon-login-")), "env");
  fs.writeFileSync(file, "A=1\nFALCON_JOBS_DATABASE_URL=old\nB=2");
  const said: string[] = [];
  const db = { query: async (sql: string) => (said.push(sql), []) };
  await newLogin(db, "falcon_jobs", "postgres://postgres.abc:x@h.pooler.supabase.com:5432/postgres", file);
  await newLogin(db, "falcon_reader", "postgres://postgres.abc:x@h.pooler.supabase.com:5432/postgres", file);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  assert.deepEqual(lines.map((l) => l.split("=")[0]), ["A", "FALCON_JOBS_DATABASE_URL", "B", "FALCON_READER_DATABASE_URL", ""]);
  const password = new URL(lines[1]!.slice("FALCON_JOBS_DATABASE_URL=".length)).password;
  assert.equal(password.length, 48);
  assert.match(said[0]!, /^alter role falcon_jobs login password 'SCRAM-SHA-256\$/);
  assert.ok(!said.join().includes(password));
});

test("missing days: asks only for those companies on those days, once", async () => {
  const { db, owner } = await old();
  await copyPrices(db, list, quick);
  const bento = fakeDatabento();
  const lines: string[] = [];
  const d = { ...deps(db, bento, { nowMs: nyInstant("2026-12-26", 600) }), log: (l: string) => void lines.push(l) };
  await fillDays(d, 0);
  assert.equal(bento.bought.length, 0);
  assert.match(lines.at(-1)!, /1 company days in 1 sessions would cost/);
  await fillDays(d, 1);
  assert.deepEqual(bento.bought.map((b) => b.symbols), [["AAA"]]);
  assert.equal((await owner("select count(*)::int as n from falcon.prices where cik = 1 and date = '2024-07-05'"))[0].n, 1);
  await fillDays(d, 1);
  assert.equal(bento.bought.length, 1);
});

test("a disk that is too small is refused before anything is written", async () => {
  const { db, owner } = await old();
  await assert.rejects(copyPrices(db, list, { ...quick, diskGb: undefined }), /--disk-gb is needed/);
  await assert.rejects(copyPrices(db, list, { ...quick, diskGb: "0.0001" }), /less than what is on the disk/);
  const d = await readDisk(db.query);
  const tight = String((used(d) / PLAN_SHARE - 1024 * 1024) / 1024 ** 3);
  await assert.rejects(copyPrices(db, list, { ...quick, diskGb: tight }), /the disk is too small/);
  assert.equal((await owner("select (select count(*) from falcon.prices)::int + (select count(*) from falcon.runs)::int as n"))[0].n, 0);
});

test("the plan counts the log, which grows to a limit", () => {
  const MB = 1024 * 1024;
  const d = { data: 944 * MB, wal: 576 * MB, maxWal: 1024 * MB };
  assert.equal(Math.round(peak(d, 0, 0) / MB), 944 + 576 + 256);
  assert.equal(Math.round(peak(d, 400 * MB, 100 * MB) / MB), 944 + 400 + 676 + 256);
  assert.equal(Math.round(peak(d, 400 * MB, 5000 * MB) / MB), 944 + 400 + 1229 + 256);
  // The copy that filled the real project's disk is refused on 2 GB, and so is 2026 alone; 8 GB is plenty.
  assert.equal(plan(d, 2_921_253, 2048 * MB, () => undefined), false);
  assert.equal(plan(d, 1_239_033, 2048 * MB, () => undefined), false);
  assert.equal(plan(d, 2_921_253, 8192 * MB, () => undefined), true);
});

/** A disk whose log shrinks after some looks. */
const disk = (data: number, logs: number[]) => {
  let looks = 0;
  const q = async (sql: string) => (sql === "checkpoint" ? Promise.reject(new Error("permission denied")) : [{ data, wal: logs[Math.min(looks++, logs.length - 1)], max_wal_mb: 1024 }]);
  return { q, looks: () => looks };
};

test("between two steps it waits for the log to be cleared, and stops when that cannot help", async () => {
  const GB = 1024 ** 3;
  let slept = 0;
  const sleep = async () => void slept++;
  const clears = disk(1 * GB, [1 * GB, 1 * GB, 0.1 * GB]);
  assert.equal(await waitForRoom(clears.q, 2 * GB, 0.05 * GB, sleep, () => undefined), true);
  assert.equal(slept, 2);
  assert.equal(await waitForRoom(disk(1 * GB, [1 * GB]).q, 2 * GB, 0.05 * GB, sleep, () => undefined, 3), false);
  slept = 0;
  assert.equal(await waitForRoom(disk(1.8 * GB, [0]).q, 2 * GB, 0.05 * GB, sleep, () => undefined), false);
  assert.equal(slept, 0, "the data alone is too much: no reason to wait");
});

test("a copy stopped half way keeps what it has, buys nothing, and goes on later", async () => {
  const { db, owner } = await old();
  const many = [...list, ...Array.from({ length: 200 }, (_, i) => ({ ...list[1]!, cik: 1000 + i, ticker: `Z${i}`, name: "Z", symbols: [`Z${i}`] }))];
  await owner("insert into public.prices_daily select 'Z' || i, '2026-01-05', 1, 1, 1, 1, 1 from generate_series(0, 199) i");
  // The first step fits; before the second one the disk is full.
  let looks = 0;
  const full: typeof db = { ...db, query: async (sql, p) => (sql.includes("pg_ls_waldir") && ++looks > 2 ? [{ data: 7.9 * 1024 ** 3, wal: 0, max_wal_mb: 1024 }] : db.query(sql, p)) };
  await assert.rejects(copyPrices(full, many, quick), /did not finish/);
  const half = (await owner("select count(*)::int as n from falcon.prices"))[0].n;
  assert.ok(half > 0 && half < 206, String(half));
  assert.match((await owner("select error from falcon.runs where job = 'import'"))[0].error, /stopped before the disk got too full/);
  const bento = fakeDatabento();
  await assert.rejects(backfill(deps(db, bento), 1, ["AAA"]), /copy the old prices first/);
  await assert.rejects(fillDays(deps(db, bento), 1), /copy the old prices first/);
  assert.equal(bento.bought.length, 0);
  assert.equal(await copyPrices(db, many, quick), 206 - half);
});

test("a copy from a later day on is marked as partial, and the rest can follow", async () => {
  const { db, owner } = await old();
  await owner("insert into public.prices_daily values ('AAA', '2026-01-05', 6, 6, 6, 6, 100)");
  assert.equal(await copyPrices(db, list, { ...quick, from: "2026-01-01" }), 1);
  await assert.rejects(backfill(deps(db, fakeDatabento()), 1, ["AAA"]), /copy the old prices first/);
  assert.equal(await copyPrices(db, list, quick), 6);
});

test("old releases: copied once, without a seen time, and only real results count for a forecast", async () => {
  const { db, owner, pg } = await old();
  await addCompanies(owner, ["AAA", "BBB", "SPY"]);
  await pg.exec(`
    create table public.historical_events (id bigserial primary key, ticker text, filed_at timestamptz, accession text, filing_url text, form text, flags text[] not null default '{}', event_kind text);
    grant select on public.historical_events to falcon_jobs;`);
  const add = (a: string, ticker: string, day: string, kind: string, form = "8-K", flags = "{}") =>
    owner("insert into public.historical_events (ticker, filed_at, accession, filing_url, form, flags, event_kind) values ($1, $2, $3, 'https://www.sec.gov/x', $4, $5, $6)", [ticker, new Date(nyInstant(day, 7 * 60)).toISOString(), a, form, flags, kind]);
  const quarters = ["2026-01-29", "2026-04-29", "2026-07-29", "2026-10-28"];
  for (const [i, d] of quarters.entries()) await add(`r${i}`, "AAA", d, "earnings");
  await add("early", "AAA", "2026-10-08", "preliminary");
  await add("strange", "AAA", "2026-05-05", "earnings", "8-K", "{cik_mismatch}");
  await add("before", "AAA", "2024-02-01", "earnings");
  await add("gone", "GONE", "2026-01-29", "earnings");
  await add("three", "BBB", "2026-01-29", "earnings");
  const o = { diskGb: "8", apply: true, log: () => undefined };

  assert.equal(await copyReleases(db, { ...o, apply: false }), 0);
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 0, "the dry run writes nothing");
  await assert.rejects(copyReleases(db, { ...o, diskGb: undefined }), /--disk-gb is needed/);
  await assert.rejects(copyReleases(db, { ...o, diskGb: "0.3" }), /the disk is too small/);
  assert.equal(await copyReleases(db, o), 6);
  assert.equal(await copyReleases(db, o), 0);
  assert.deepEqual((await owner("select distinct origin, seen_at, fresh, rules from falcon.events")), [{ origin: "import", seen_at: null, fresh: null, rules: null }]);
  assert.deepEqual((await owner("select accession from falcon.events where type <> 'earnings'")).map((r) => r.accession), ["early"]);

  // Releases move AAA 5%, the early numbers 20%: those are not a past reaction.
  let price = 100;
  const rows = sessions("2026-01-05", "2026-12-24").map((date, i) => ({ date, close: (price *= quarters.includes(date) ? 1.05 : date === "2026-10-08" ? 1.2 : i % 2 ? 1.01 : 1 / 1.01) }));
  await owner("insert into falcon.prices (cik, date, open, high, low, close, volume) select c, x.date, x.close, x.close, x.close, x.close, 1 from unnest(array[1, 2]) c, jsonb_to_recordset($1::jsonb) as x(date date, close float8)", [JSON.stringify(rows)]);
  await owner("insert into falcon.option_snapshots (cik, session, ticker, as_of, earnings_date, earnings_time, implied_move, expiry, strike, call_mid, put_mid, spot, sessions_to_expiry) select c, '2026-12-24', t, now(), '2026-12-29', 'before_open', 0.08, '2027-01-15', 100, 4, 4, 100, 15 from (values (1, 'AAA'), (2, 'BBB')) x(c, t)");
  assert.deepEqual(await lockForecasts(db, "2026-12-24", nyInstant("2026-12-28", 845)), { due: 2, locked: 1, reasons: { "fewer than 4 past reactions": 1 } });
  const p = (await owner("select payload from falcon.locks"))[0].payload;
  assert.equal(p.naive_n, 4);
  assert.ok(Math.abs(p.naive - 0.05) < 1e-9);
});

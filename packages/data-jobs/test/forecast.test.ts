import assert from "node:assert/strict";
import { test } from "node:test";
import type { OptionsRow } from "@falcon/collectors";
import { nyInstant, prevSession, sessions } from "../src/calendar.ts";
import { ACCURACY_NOTE, lockForecasts, lockSession, measureForecasts, releaseFrom } from "../src/forecast.ts";
import { runDaily, type Deps } from "../src/jobs.ts";
import { snapshotOf } from "../src/options.ts";
import { addCompanies, database, deps, fakeDatabento } from "./helpers.ts";

const straddle = (ticker: string, session: string, date: string, time = "before_open") => ({
  implied_move: 0.08, expiry: "2027-01-15", strike: 100, call_mid: 4, put_mid: 4, spot: 100, as_of: new Date(nyInstant(session, 945)).toISOString(), dte: 20, source_minute: "", earnings_date: date, earnings_time: time, reaction_day: date, source: "OPRA", session, t1: 15, ticker,
});

/** A year of ordinary days and four releases for company 1, each moving it 5%. */
async function seed(owner: (q: string, p?: unknown[]) => Promise<any[]>, last: string) {
  const releases = ["2026-01-29", "2026-04-29", "2026-07-29", "2026-10-28"];
  const rows: unknown[] = [];
  const ciks = (await owner("select cik::int from falcon.companies where cik in (1, 2, 884394)")).map((r) => r.cik);
  let price = 100;
  for (const [i, d] of sessions("2026-01-05", last).entries()) {
    price *= releases.includes(d) ? 1.05 : i % 2 ? 1.01 : 1 / 1.01;
    for (const cik of ciks) rows.push({ cik, date: d, open: price, high: price, low: price, close: price, volume: 1000 });
  }
  await owner(`insert into falcon.prices (cik, date, open, high, low, close, volume) select * from jsonb_to_recordset($1::jsonb) as x(cik bigint, date date, open float8, high float8, low float8, close float8, volume bigint)`, [JSON.stringify(rows)]);
  for (const [i, d] of releases.entries()) await release(owner, i, d);
}
const release = (owner: (q: string, p?: unknown[]) => Promise<any[]>, i: number, day: string) =>
  owner(`insert into falcon.events (accession, cik, ticker, company, form, items, type, strength, rule, reason, url, accepted_at, seen_at, fresh) values ($1, 1, 'AAA', 'A', '8-K', '{2.02}', 'earnings', 'earnings', 'r', 'r', 'u', $2, $2, false)`, [`e${i}`, new Date(nyInstant(day, 7 * 60)).toISOString()]);

/** Monday 28 December 2026, 14:05 New York: Thursday's snapshot is there. */
const NOW = nyInstant("2026-12-28", 14 * 60 + 5);

function market(session: string, dates: Record<string, { date: string; time: string; status?: string }>) {
  const asked: string[][] = [];
  const o: Partial<Deps>["options"] = {
    market: null,
    calendar: (async () => ({ events: Object.entries(dates).map(([ticker, r]) => ({ type: "earnings", ticker, date: r.date, status: r.status ?? "confirmed", details: { time: r.time } })), reports: [] })) as never,
    options: (async (opts: any) => {
      assert.deepEqual(opts.tickers, [], "never the whole market");
      const { releases } = await opts.earnings([], session, "2027-01-15");
      asked.push([...releases.keys()]);
      const rows = [...releases].map(([ticker, [r]]: any) => ({ ticker, date: session, metrics: ticker === "BBB" ? null : { earnings_straddle_daily: straddle(ticker, session, r.date, r.time) }, skip: ticker === "BBB" ? "no options listed" : null }));
      await opts.onRows(rows);
      return { stopped: null, skipped: [], wanted: rows.length, pricedUsd: 0, line: "" };
    }) as never,
  };
  return { asked, o };
}

test("the lock session is two sessions before the reaction, and always before the release", () => {
  assert.equal(lockSession("2026-12-29", "before_open"), "2026-12-24");
  assert.equal(lockSession("2026-12-28", "after_close"), "2026-12-24");
  assert.equal(lockSession("2026-12-29", "unknown"), null);
  for (const d of sessions("2026-01-05", "2027-12-31"))
    for (const time of ["before_open", "during", "after_close"] as const) {
      const lock = lockSession(d, time)!;
      // The snapshot of a session comes around noon the next day; 14:20 is the latest seen.
      const next = sessions(lock, "2028-01-31")[1]!;
      if (time !== "during") assert.ok(nyInstant(next, 14 * 60 + 20) < releaseFrom(d, time) || nyInstant(next, 11 * 60) < releaseFrom(d, time), `${d} ${time}`);
    }
});

test("only what the forecast needs is kept of a snapshot", () => {
  const row = snapshotOf({ ticker: "AAA", date: "2026-12-24", metrics: { earnings_straddle_daily: straddle("AAA", "2026-12-24", "2026-12-29") }, skip: null } as unknown as OptionsRow);
  assert.deepEqual(Object.keys(row).sort(), ["as_of", "call_mid", "earnings_date", "earnings_time", "expiry", "implied_move", "put_mid", "session", "sessions_to_expiry", "skip", "spot", "strike", "ticker"]);
});

test("options: only confirmed names, once a day, and the forecast is locked on time with its warning", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "CCC", "SPY"]);
  await seed(owner, "2026-12-24");
  await owner("insert into falcon.runs (job, due_for, status) select 'prices', d::date, 'ok' from generate_series('2026-12-10'::date, '2026-12-24', '1 day') d");
  await owner("insert into falcon.runs (job, due_for, status) values ('options', '2026-12-22', 'ok'), ('options', '2026-12-23', 'ok')");
  const m = market("2026-12-24", { AAA: { date: "2026-12-29", time: "before_open" }, BBB: { date: "2026-12-29", time: "before_open" }, CCC: { date: "2027-01-05", time: "before_open", status: "estimated" } });
  const d = deps(db, fakeDatabento({ newest: "2026-12-24" }), { nowMs: NOW, options: m.o });
  await runDaily(d);
  await runDaily(d);
  assert.deepEqual(m.asked, [["AAA", "BBB"]]);
  assert.deepEqual(await owner("select ticker, skip from falcon.option_snapshots order by ticker"), [{ ticker: "AAA", skip: null }, { ticker: "BBB", skip: "no options listed" }]);
  const locks = await owner("select seq::int, ticker, kind, payload from falcon.locks");
  assert.equal(locks.length, 1);
  assert.equal(locks[0].payload.accuracy, ACCURACY_NOTE);
  assert.equal(locks[0].payload.snapshot_session, "2026-12-24");
  assert.equal(locks[0].payload.react_earliest, "2026-12-29");
  assert.ok(Math.abs(locks[0].payload.naive - 0.05) < 1e-9, "the median of its four past reactions");
  assert.ok(locks[0].payload.lo80 < locks[0].payload.forecast && locks[0].payload.forecast < locks[0].payload.hi80);
  assert.deepEqual(await lockForecasts(db, "2026-12-24", NOW), { due: 1, locked: 0, reasons: {} }, "again: nothing new");
  // The day's last hash goes to Discord once.
  assert.equal(d.sent.filter((x) => x.startsWith("Falcon locks: 1 so far")).length, 1);
});

test("options: a session whose names were partly saved asks only for the rest", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "SPY"]);
  await owner("insert into falcon.option_snapshots (cik, session, ticker, skip) values (1, '2026-12-24', 'AAA', 'x')");
  await owner("insert into falcon.runs (job, due_for, status) values ('options', '2026-12-22', 'ok'), ('options', '2026-12-23', 'ok')");
  const m = market("2026-12-24", { AAA: { date: "2026-12-30", time: "before_open" }, BBB: { date: "2026-12-30", time: "before_open" } });
  await runDaily(deps(db, fakeDatabento({ newest: "2026-12-24" }), { nowMs: NOW, options: m.o }));
  assert.deepEqual(m.asked, [["BBB"]]);
});

test("a forecast is never locked once the release may be out", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "SPY"]);
  await seed(owner, "2026-12-24");
  await owner("insert into falcon.option_snapshots (cik, session, ticker, as_of, earnings_date, earnings_time, implied_move, expiry, strike, call_mid, put_mid, spot, sessions_to_expiry) values (1, '2026-12-24', 'AAA', now(), '2026-12-29', 'before_open', 0.08, '2027-01-15', 100, 4, 4, 100, 15)");
  const late = await lockForecasts(db, "2026-12-24", nyInstant("2026-12-29", 1));
  assert.deepEqual(late, { due: 1, locked: 0, reasons: { "too late: the release may be out": 1 } });
  assert.equal((await lockForecasts(db, "2026-12-23", NOW)).due, 0, "another session's snapshot locks nothing");
});

test("results: measured after the reaction, in a new row; the lock is not touched", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "BBB", "SPY"]);
  await seed(owner, "2026-12-28");
  await owner("insert into falcon.option_snapshots (cik, session, ticker, as_of, earnings_date, earnings_time, implied_move, expiry, strike, call_mid, put_mid, spot, sessions_to_expiry) values (1, '2026-12-24', 'AAA', now(), '2026-12-29', 'before_open', 0.08, '2027-01-15', 100, 4, 4, 100, 15)");
  assert.equal((await lockForecasts(db, "2026-12-24", NOW)).locked, 1);
  const before = (await owner("select * from falcon.locks"))[0];
  assert.equal((await measureForecasts(db, nyInstant("2026-12-28", 1000))).open, 0, "not due yet");
  const evening = nyInstant("2026-12-29", 1000);
  assert.deepEqual(await measureForecasts(db, evening), { open: 1, saved: 0, waiting: 1 }, "no price and no release yet");
  const base = (await owner("select close from falcon.prices where cik = 1 and date = '2026-12-28'"))[0].close;
  await owner("insert into falcon.prices (cik, date, open, high, low, close, volume) values (1, '2026-12-29', 1, 1, 1, $1, 1000), (884394, '2026-12-29', 1, 1, 1, $2, 1000)", [base * 0.96, base]);
  await release(owner, 9, "2026-12-29");
  assert.equal((await measureForecasts(db, evening)).saved, 1);
  assert.equal((await measureForecasts(db, evening)).open, 0);
  const r = (await owner("select lock_seq::int as s, status, payload from falcon.lock_results"))[0];
  assert.equal(r.s, 1);
  assert.equal(r.status, "ok");
  assert.ok(Math.abs(r.payload.realized_raw + 0.04) < 1e-9);
  assert.ok(Math.abs(r.payload.realized_abn + 0.04) < 1e-9);
  assert.deepEqual((await owner("select * from falcon.locks"))[0], before);
});

test("results: a release that never came is closed as excluded, not scored", async () => {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA", "SPY"]);
  await seed(owner, "2027-01-05");
  await db.query("insert into falcon.locks (kind, key, cik, ticker, payload) values ('earnings_forecast', 'k', 1, 'AAA', $1)", [JSON.stringify({ react_earliest: "2026-12-29", react_latest: "2026-12-29" })]);
  assert.equal((await measureForecasts(db, nyInstant("2026-12-31", 1000))).waiting, 1);
  await measureForecasts(db, nyInstant("2027-01-04", 1000));
  assert.match((await owner("select status from falcon.lock_results"))[0].status, /excluded: no earnings release was filed/);
  assert.equal(prevSession("2026-12-29"), "2026-12-28");
});

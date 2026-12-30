/**
 * What runs when. Railway starts two services from the same image; each does what is due and exits.
 *
 *   events   every 15 minutes: filings, only while SEC takes them; then the emails (emails.ts), day and night
 *   daily    every hour: prices, results and options of every session that is still open, the Workflows page's data
 *            with the new day in it, the week's projections and price forecasts and what came of older ones, then the overdue check; it also
 *            deletes what the web app keeps for 90 days, and what emails told
 *
 * Nothing depends on the hour a run starts in. A session stays open until it has a finished run, so a missed or
 * failed one is done by the next.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabentoClient } from "@falcon/collectors";
import { alertBudget, alertFailures, alertMissed, sendFor, type Send } from "./alerts.ts";
import { addDays, filingsOpen, isFilingDay, lastClosedSession, newYork, nyInstant, sessions } from "./calendar.ts";
import type { Db } from "./db.ts";
import { deleteOldEmails, emailsJob } from "./emails.ts";
import { eventsJob, type EventsDeps } from "./events.ts";
import { lockForecasts, measureForecasts } from "./forecast.ts";
import { FINANCIALS } from "./financials.ts";
import type { Built, PackOptions } from "./pack.ts";
import { fetchCache, fetchPack, keepCache, publishPack, type PackFile, type PackStore } from "./pack-store.ts";
import { buySnapshots, snapshotReady, type OptionsDeps } from "./options.ts";
import { readShares } from "./buyback.ts";
import { readMarket } from "./market.ts";
import { AI_FORECASTS } from "./ai-forecast/store.ts";
import { forecastDay, lockForecastWeek, modelsOf, placeOf, sourcesIn } from "./price-forecast-locks.ts";
import { readParams as readForecastParams } from "./price-forecast.ts";
import { buySession, confirmSplits, markSplits, newestPrices } from "./prices.ts";
import { dueWork, lockWeek, projectDay, settleWeek, SIGNAL_FILES, signalsIn, writeMissed } from "./projection-locks.ts";
import { assertKept, paidClient, type Purchases, type RawStore } from "./raw.ts";
import { openDays, runsOf, withRun, type Job, type RunCounts } from "./runs.ts";
import { readRates, type Rates } from "./treasury.ts";

/** Prices are looked for again this many calendar days back, options three sessions back (a later forecast is worthless). */
const PRICE_DAYS_BACK = 45;
const OPTION_SESSIONS_BACK = 3;
/** The most one run may spend, on top of the monthly limit in the database. An ordinary run costs cents. */
const RUN_CAP_USD = { prices: 1, options: 3 };

export type Deps = {
  db: Db;
  send: Send;
  store: RawStore;
  databentoKey: string;
  finnhubKey?: string | null;
  nowMs?: number;
  log: (line: string) => void;
  /** Tests replace these. */
  http?: Parameters<typeof paidClient>[0]["http"];
  sleep?: (ms: number) => Promise<void>;
  events?: Partial<EventsDeps>;
  options?: Partial<OptionsDeps>;
  emails?: Pick<Parameters<typeof emailsJob>[0], "env" | "pack" | "sender">;
  askSplits?: Parameters<typeof confirmSplits>[3];
  /** Without it no pack is made. */
  pack?: { store: PackStore; build: (o: Pick<PackOptions, "out" | "nowMs" | "log">) => Promise<Built>; /** Counts what the company pages show of all stocks, and puts it beside a finished pack (numbers.ts). */ numbers?: (folder: string, log: Deps["log"]) => Promise<string> };
  rates?: (dir: string, from: number, day: string) => Promise<Rates>;
};

/** An alert that cannot be sent never stops a job; it is tried again after the next run. */
async function tell(d: Pick<Deps, "log">, work: () => Promise<void>): Promise<void> {
  await work().catch((err) => d.log(`alert: ${err instanceof Error ? err.message : String(err)}`));
}

export async function runEvents(d: Deps): Promise<void> {
  // A failure to read the filings keeps nobody's emails back.
  try {
    await runFilings(d);
  } finally {
    await emailsJob({ db: d.db, send: d.send, log: d.log, nowMs: d.nowMs, ...d.emails });
  }
}

async function runFilings(d: Deps): Promise<void> {
  const now = d.nowMs ?? Date.now();
  if (!filingsOpen(now)) return d.log("events: SEC takes no filings now");
  await eventsJob(d.db, { finnhubKey: d.finnhubKey, nowMs: now, log: d.log, ...d.events });
  await tell(d, () => alertFailures(d.db, "companies", d.send));
  await tell(d, () => alertFailures(d.db, "events", d.send));
}

/** A run that may buy: the monthly limit, the kept files and the budget messages around `work`. */
export async function paidRun(d: Deps, job: Job, dueFor: string | null, maxUsd: number, work: (client: DatabentoClient, counts: RunCounts) => Promise<void>): Promise<boolean> {
  let runId = 0;
  let p: Purchases | null = null;
  const ok = await withRun(d.db, job, dueFor, async ({ id, counts }) => {
    runId = id;
    p = paidClient({ apiKey: d.databentoKey, db: d.db, runId: id, store: d.store, maxUsd, http: d.http, sleep: d.sleep });
    try {
      await work(p.client, counts);
    } catch (err) {
      if (p.refused) throw new Error("the monthly Databento limit is reached, nothing more is bought");
      throw err;
    } finally {
      const files = `${p.bought} files bought, ${p.reused} answered from saved files`;
      counts.note = counts.note ? `${counts.note}; ${files}` : files;
    }
    assertKept(p);
  }, d.log);
  if (runId) await tell(d, () => alertBudget(d.db, runId, (p as Purchases | null)?.refused ?? false, d.send));
  return ok;
}

/** True once a purchase was refused this month: from then on nothing is asked for until the next month. */
export async function budgetStopped(db: Db): Promise<boolean> {
  return (await db.query(`select 1 from falcon.runs r, falcon.databento_month() m where r.started_at >= m.month::timestamp at time zone 'utc' and 'budget-100' = any(r.alerts) limit 1`)).length > 0;
}

export async function runDaily(d: Deps): Promise<void> {
  const now = d.nowMs ?? Date.now();
  const today = newYork(now).date;
  const last = lastClosedSession(now);
  // First, for nothing else may keep it from being done.
  await deleteOldSiteRows(d);
  await deleteOldEmails(d);

  // A client without a budget: it can only ask what is there, which is free.
  const free = paidClient({ apiKey: d.databentoKey, db: d.db, runId: 0, store: d.store, maxUsd: 0, http: d.http, sleep: d.sleep }).client;
  if (await budgetStopped(d.db)) d.log("Databento: the monthly limit is reached, nothing is bought");
  else {
    // A failure to look is a failed run, so it is counted and told like any other.
    const look = async <T>(job: Job, day: string, ask: () => Promise<T>): Promise<T | null> => {
      let got: T | null = null;
      await withRunOnError(d, job, day, async () => {
        got = await ask();
      });
      return got;
    };

    // The table starts with a copy of the old one. This job's own days begin after the copy's last day, and stay so.
    const { since, own } = (await d.db.query(
      `select coalesce(max(due_for) filter (where status = 'ok'), (select max(date) from falcon.prices))::text as since,
         coalesce(min(due_for), (select max(date) + 1 from falcon.prices))::text as own from falcon.runs where job = 'prices'`,
    ))[0]! as { since: string | null; own: string | null };
    const from = [addDays(today, -PRICE_DAYS_BACK), since && since < addDays(today, -10) ? since : addDays(today, -10), own ?? ""].sort()[2]!;
    const priceDays = await openDays(d.db, "prices", sessions(from, last));
    if (priceDays.length) {
      const newest = await look("prices", priceDays.at(-1)!, () => newestPrices(free));
      for (const day of priceDays.filter((x) => newest !== null && x <= newest)) {
        const ok = await paidRun(d, "prices", day, RUN_CAP_USD.prices, async (client, counts) => {
          const got = await buySession(d.db, client, day, d.log);
          counts.rowsIn = got.got;
          counts.rowsSaved = got.saved;
          const marks = await markSplits(d.db, day, d.log);
          counts.note = `${marks.splits} splits${marks.restarts ? `, ${marks.restarts} reused tickers` : ""}`;
        });
        if (!ok) break;
      }
      // SEC not answering is no reason to call the bought prices a failure: it is asked again the next day.
      await confirmSplits(d.db, last, d.log, d.askSplits).catch((err) => d.log(`splits: ${err instanceof Error ? err.message : String(err)}`));
    }

    for (const day of await openDays(d.db, "options", sessions(addDays(last, -10), last).slice(-OPTION_SESSIONS_BACK))) {
      if (newYork(now).date <= day) continue;
      if (!(await look("options", day, () => snapshotReady(free, day)))) break;
      const ok = await paidRun(d, "options", day, RUN_CAP_USD.options, async (client, counts) => {
        const got = await buySnapshots(d.db, client, day, today, { log: d.log, ...d.options });
        counts.rowsIn = got.asked;
        counts.rowsSaved = got.saved;
        const locks = await lockForecasts(d.db, day, d.nowMs ?? Date.now());
        const why = Object.entries(locks.reasons).map(([k, n]) => `${n} ${k}`).join(", ");
        counts.note = `${locks.locked} of ${locks.due} forecasts locked${why ? ` (${why})` : ""}`;
      });
      if (!ok) break;
    }
  }

  // Results of the last session, once its prices are there.
  const priced = await openDays(d.db, "prices", [last]);
  if (!priced.length && (await openDays(d.db, "results", [last])).length) {
    await withRun(d.db, "results", last, async ({ counts }) => {
      const got = await measureForecasts(d.db, now);
      counts.rowsIn = got.open;
      counts.rowsSaved = got.saved;
      counts.note = `${got.waiting} still waiting`;
      await postLastHash(d);
    }, d.log);
  }

  // Last, for it takes the longest. A failure to begin is no reason to skip the messages.
  await runPack(d).catch((err) => d.log(`pack: ${err instanceof Error ? err.message : String(err)}`));
  // From the pack that is there now, also when today's could not be made.
  await runProjection(d).catch((err) => d.log(`projection: ${err instanceof Error ? err.message : String(err)}`));
  await runPriceForecast(d).catch((err) => d.log(`forecast: ${err instanceof Error ? err.message : String(err)}`));
  await runAiScores(d).catch((err) => d.log(`AI forecasts: ${err instanceof Error ? err.message : String(err)}`));

  for (const job of ["prices", "options", "results", "pack"] as const) await tell(d, () => alertFailures(d.db, job, d.send));
  await tell(d, () => alertOverdue(d, now));
}

/** A failure of the deletion is told in the run of this hour only (New York), as nothing keeps what was said. The log has every one. */
const TELL_HOUR = 9;

/**
 * What testers did and said in the web app is kept for 90 days, and older rows go in every run. The function that
 * deletes them, and nothing else, comes with the web app's own migration; a database without it has nothing to delete.
 */
export async function deleteOldSiteRows(d: Pick<Deps, "db" | "send" | "log" | "nowMs">): Promise<void> {
  try {
    if (!(await d.db.query(`select to_regprocedure('falcon.delete_old_site_rows()') is not null as there`))[0]!.there) return;
    const gone = (await d.db.query(`select falcon.delete_old_site_rows() as n`))[0]!.n as number;
    if (gone) d.log(`web app: ${gone} rows older than 90 days deleted`);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    d.log(`web app: deleting rows older than 90 days failed: ${why}`);
    if (Math.floor(newYork(d.nowMs ?? Date.now()).minute / 60) === TELL_HOUR) await tell(d, () => d.send(`Falcon data: what the web app keeps for 90 days could not be deleted. ${why.slice(0, 300)}`));
  }
}

/** Each try fetches some 150 MB: after so many for one day the next day's run does the rest. */
const PACK_TRIES = 8;

/**
 * The Workflows page's data with the newest day in it. A pack with a kind that is behind is published too, as its files
 * say how far they go; the run then counts as failed, so the next hour tries again and somebody hears of it.
 */
export async function runPack(d: Deps): Promise<void> {
  if (!d.pack) return;
  const day = (await d.db.query(`select max(date)::text as d from falcon.prices`))[0]!.d as string | null;
  if (!day || !(await openDays(d.db, "pack", [day])).length) return;
  if ((await d.db.query(`select count(*)::int as n from falcon.runs where job = 'pack' and due_for = $1 and status = 'failed'`, [day]))[0]!.n >= PACK_TRIES) return;
  const { store, build, numbers } = d.pack;
  await withRun(d.db, "pack", day, async ({ counts }) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "pack-"));
    try {
      if (!(await fetchCache(store, path.join(out, "cache")))) throw new Error("nothing to build on: the first pack is made and sent by hand (pack-seed)");
      let made: Built;
      try {
        made = await build({ out, nowMs: d.nowMs, log: d.log });
      } finally {
        // What SEC has answered is kept, also when the build failed later.
        const kept = await keepCache(store, path.join(out, "cache"));
        d.log(`pack: ${kept.files} changed files kept, ${Math.round(kept.bytes / 1e6)} MB`);
      }
      if (made.last !== day) throw new Error(`built up to ${made.last}, the prices go to ${day}`);
      // Without them the pack is as good as before: it goes out, and the run says what is missing.
      if (numbers) {
        const { through, problems } = made;
        made = await numbers(out, d.log).then(
          (counted) => ({ ...made, through: { ...through, numbers: counted } }),
          (err) => ({ ...made, through: { ...through, numbers: null }, problems: [...problems, `numbers: ${err instanceof Error ? err.message : String(err)}`] }),
        );
      }
      const behind = Object.entries(made.through).filter(([, t]) => t === null || t < day).map(([kind, t]) => `${kind} ${t === null ? "is missing" : `ends on ${t}`}`);
      const last = (await d.db.query(`select last_day::text as day, through from falcon.packs order by built desc limit 1`))[0];
      const same = last?.day === day && Object.entries(made.through).every(([k, t]) => last.through[k] === t);
      if (!same) counts.note = `${Math.round((await publishPack(d.db, store, out, made)).bytes / 1e6)} MB sent`;
      counts.rowsSaved = same ? 0 : 1;
      if (behind.length || made.problems.length) throw new Error([...behind, ...made.problems].join("; "));
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }, d.log);
}

/** Each try fetches some 30 MB: after so many in a day the next day goes on. */
const PROJECTION_TRIES = 8;

/**
 * Locks this week's projections, and writes what came of those whose time is over (projection-locks.ts). It reads the
 * pack from where it is kept, so it does not matter which run made it. Nothing due: nothing is fetched or recorded.
 */
export async function runProjection(d: Deps): Promise<void> {
  if (!d.pack) return;
  const now = d.nowMs ?? Date.now();
  if (!(await d.db.query(`select to_regclass('falcon.projection_runs') is not null as there`))[0]!.there) return sayNotThere(d, "projection", "20261230130000_falcon_projections");
  const pack = await newestPack(d);
  if (!pack) return;
  const due = await dueWork(d.db, pack.day, now);
  for (const day of due.missed) {
    await writeMissed(d.db, day);
    await tell(d, () => alertMissed(d.db, "projection", day, "Its week is over, so it stays without projections.", d.send));
  }
  // Once for each pack: a stock without a price today has none an hour later.
  if ((!due.lock && !due.settle.length) || !(await openDays(d.db, "projection", [pack.day])).length) return;
  if ((await d.db.query(`select count(*)::int as n from falcon.projection_runs where status = 'failed' and started_at > now() - interval '20 hours'`))[0]!.n >= PROJECTION_TRIES) return;
  await withRun(d.db, "projection", pack.day, async ({ id, counts }) => {
    const { store } = d.pack!;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "projection-"));
    const note = (text: string) => (counts.note = counts.note ? `${counts.note}; ${text}` : text);
    try {
      await fetchPack(store, pack, ["pack.json", "prices.bin"], dir);
      const market = readMarket(dir);
      if (due.lock) {
        const day = due.lock;
        await fetchCache(store, path.join(dir, "cache"), (name) => name.startsWith("shares/"));
        const shares = await readShares(path.join(dir, "cache", "shares"), day, false);
        if (!shares.size) throw new Error("the numbers of shares are not among the kept files");
        const rates = await (d.rates ?? readRates)(path.join(dir, "rates"), Number(addDays(day, -10).slice(0, 4)), day);
        await fetchPack(store, pack, SIGNAL_FILES.filter((name) => pack.files.some((f) => f.name === name)), dir);
        const signals = await signalsIn(dir, day);
        const week = projectDay(market, day, shares, rates, typeof signals === "string" ? null : signals);
        const seq = await lockWeek(d.db, week);
        if (seq !== null) counts.rowsSaved += week.stocks.length;
        note(seq === null ? `${day} was locked already` : `${week.stocks.filter((s) => !s.reason).length} of ${week.stocks.length} stocks with a projection locked for ${day}`);
        // A week is locked once, so this is said once for each.
        if (seq !== null && typeof signals === "string") await tell(d, () => sendFor(d.db, id, "projection-v1-only", `Falcon data: only version 1 of the projections is locked for the week of ${day}, version 2 is not. ${signals}`, d.send, runsOf("projection")));
      }
      for (const week of due.settle) {
        const { saved, waiting } = await settleWeek(d.db, market, week);
        counts.rowsSaved += saved;
        note(`${saved} results of ${week.day} after ${week.sessions} sessions${waiting ? `, ${waiting} still without a price` : ""}`);
      }
      const broken = (await d.db.query(`select broken_at::float8 as broken from falcon.verify_projections()`))[0]!.broken;
      if (broken !== null) throw new Error(`the projections of lock ${broken} are not what was locked`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, d.log);
  await tell(d, () => alertFailures(d.db, "projection", d.send));
}

const newestPack = async (d: Deps) => (await d.db.query(`select last_day::text as day, folder, files from falcon.packs order by built desc limit 1`))[0] as { day: string; folder: string; files: PackFile[] } | undefined;

/** The same for the price forecasts (price-forecast-locks.ts), for every model that is locked. */
export async function runPriceForecast(d: Deps): Promise<void> {
  if (!d.pack) return;
  if (!(await d.db.query(`select to_regclass('falcon.price_forecast_runs') is not null as there`))[0]!.there) return sayNotThere(d, "forecast", "20261230180000_falcon_price_forecasts");
  const pack = await newestPack(d);
  if (!pack) return;
  const params = readForecastParams();
  const all: Array<{ model: ReturnType<typeof modelsOf>[number]; due: Awaited<ReturnType<typeof dueWork>> }> = [];
  for (const model of modelsOf(params)) {
    const due = await dueWork(d.db, pack.day, d.nowMs ?? Date.now(), placeOf(model));
    for (const day of due.missed) {
      await writeMissed(d.db, day, placeOf(model));
      await tell(d, () => alertMissed(d.db, "forecast", day, "Its week is over, so it stays without price forecasts.", d.send));
    }
    if (due.lock || due.settle.length) all.push({ model, due });
  }
  if (!all.length || !(await openDays(d.db, "forecast", [pack.day])).length) return;
  if ((await d.db.query(`select count(*)::int as n from falcon.price_forecast_runs where status = 'failed' and started_at > now() - interval '20 hours'`))[0]!.n >= PROJECTION_TRIES) return;
  await withRun(d.db, "forecast", pack.day, async ({ counts }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forecast-"));
    const note = (text: string) => (counts.note = counts.note ? `${counts.note}; ${text}` : text);
    try {
      await fetchPack(d.pack!.store, pack, ["pack.json", "prices.bin"], dir);
      const market = readMarket(dir);
      // What came is written first: it needs no figures of the companies.
      for (const { model, due } of all)
        for (const week of due.settle) {
          const { saved, waiting } = await settleWeek(d.db, market, week, placeOf(model));
          counts.rowsSaved += saved;
          note(`${saved} results of ${week.day} after ${week.sessions} sessions${waiting ? `, ${waiting} still without a price` : ""}`);
        }
      const locking = all.filter(({ due }) => due.lock);
      if (locking.length) {
        const day = locking[0]!.due.lock!;
        await fetchPack(d.pack!.store, pack, [FINANCIALS].filter((name) => pack.files.some((f) => f.name === name)), dir);
        for (const week of forecastDay(market, day, await sourcesIn(dir, day, market), params, locking.map(({ model }) => model))) {
          const seq = await lockForecastWeek(d.db, week);
          if (seq !== null) counts.rowsSaved += week.stocks.length;
          note(seq === null ? `${day} was locked already` : `${week.stocks.filter((s) => !s.reason).length} of ${week.stocks.length} stocks with a forecast of ${week.about.name} ${week.about.version} locked for ${day}`);
        }
      }
      const broken = (await d.db.query(`select broken_at::float8 as broken from falcon.verify_price_forecasts()`))[0]!.broken;
      if (broken !== null) throw new Error(`the price forecasts of lock ${broken} are not what was locked`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, d.log);
  await tell(d, () => alertFailures(d.db, "forecast", d.send));
}

/**
 * Writes what the price did 63 and 252 sessions after each forecast of the AI (ai-forecast/), next to the formula's and to "no
 * change". It never asks the AI. What could not be written stays due and is tried by the next run.
 */
export async function runAiScores(d: Deps): Promise<void> {
  if (!d.pack || !(await d.db.query(`select to_regclass('falcon.ai_forecasts') is not null as there`))[0]!.there) return;
  const pack = await newestPack(d);
  if (!pack) return;
  const { settle } = await dueWork(d.db, pack.day, d.nowMs ?? Date.now(), AI_FORECASTS);
  if (!settle.length) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-forecast-"));
  try {
    await fetchPack(d.pack.store, pack, ["pack.json", "prices.bin"], dir);
    const market = readMarket(dir);
    let saved = 0;
    for (const one of settle) saved += (await settleWeek(d.db, market, one, AI_FORECASTS)).saved;
    d.log(`AI forecasts: ${saved} results of ${settle.length} that are due`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Said once: on the first good run after which it was noticed. The migration is applied by hand. */
async function sayNotThere(d: Deps, job: "projection" | "forecast", migration: string): Promise<void> {
  const what = `${job}-tables`;
  d.log(`${job}: its tables are not there yet, nothing is locked`);
  if ((await d.db.query(`select 1 from falcon.runs where $1 = any(alerts) limit 1`, [what])).length) return;
  const run = (await d.db.query(`select id from falcon.runs where status = 'ok' order by id desc limit 1`))[0];
  if (run) await tell(d, () => sendFor(d.db, run.id, what, `Falcon data: no ${job === "forecast" ? "price forecasts" : "projections"} are locked yet. Their tables come with supabase/migrations/${migration}.sql, which is not applied.`, d.send));
}

/** Runs `work` and records it as a run of `job` only when it fails. */
async function withRunOnError(d: Deps, job: Job, day: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (err) {
    await withRun(d.db, job, day, async () => {
      throw err;
    }, d.log);
  }
}

/**
 * Checks the chain and posts its last hash on days with new locks. Somebody who owns the database could rewrite the
 * chain; they could not rewrite what Discord already has.
 */
async function postLastHash(d: Deps): Promise<void> {
  const v = (await d.db.query(`select broken_at::float8 as broken, last_seq::float8 as seq, last_hash as hash from falcon.verify_locks()`))[0]!;
  if (v.broken !== null) throw new Error(`the lock chain is broken at lock ${v.broken}`);
  if (v.seq === null) return;
  const added = await d.db.query(`select 1 from falcon.locks where seq = $1 and locked_at > coalesce((select max(started_at) from falcon.runs where job = 'results' and status = 'ok'), '-infinity')`, [v.seq]);
  if (added.length) await d.send(`Falcon locks: ${v.seq} so far, last hash ${v.hash}`);
}

/** The instant by which a day should have data, per job. */
export function deadline(job: "events" | "prices" | "options", day: string): number {
  if (job === "events") return nyInstant(day, 23 * 60);
  if (job === "prices") return nyInstant(addDays(day, 1), 12 * 60);
  // The next session's evening: whether Friday's snapshot comes on Saturday is not known.
  return nyInstant(sessions(addDays(day, 1), addDays(day, 10))[0]!, 20 * 60);
}

/** Days that passed their deadline with nothing saved, from the job's first good run on. */
async function alertOverdue(d: Deps, now: number): Promise<void> {
  const today = newYork(now).date;
  const stopped = await budgetStopped(d.db);
  for (const job of ["events", "prices", "options"] as const) {
    if (stopped && job !== "events") continue;
    const first = (await d.db.query(`select min(due_for)::text as d from falcon.runs where job = $1 and status = 'ok'`, [job]))[0]!.d as string | null;
    if (!first) continue;
    const week = Array.from({ length: 8 }, (_, i) => addDays(today, i - 7)).filter((x) => x >= first);
    const days = (job === "events" ? week.filter(isFilingDay) : week.length ? sessions(week[0]!, today) : []).filter((x) => deadline(job, x) <= now);
    if (!days.length) continue;
    const good = new Set((await d.db.query(`select distinct due_for::text as d from falcon.runs where job = $1 and due_for = any($2::date[]) and (status = 'missed' or (status = 'ok' and ($1 <> 'events' or rows_saved > 0)))`, [job, days])).map((r) => r.d as string));
    for (const day of days.filter((x) => !good.has(x))) await alertMissed(d.db, job, day, "Its deadline has passed; the job keeps trying.", d.send);
  }
}

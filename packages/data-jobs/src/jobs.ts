/**
 * What runs when. Railway starts two services from the same image; each does what is due and exits.
 *
 *   events   every 15 minutes: only while SEC takes filings
 *   daily    every hour: prices, results and options of every session that is still open, then the overdue check
 *
 * Nothing depends on the hour a run starts in. A session stays open until it has a finished run, so a missed or
 * failed one is done by the next.
 */

import type { DatabentoClient } from "@falcon/collectors";
import { alertBudget, alertFailures, alertMissed, type Send } from "./alerts.ts";
import { addDays, filingsOpen, isFilingDay, lastClosedSession, newYork, nyInstant, sessions } from "./calendar.ts";
import type { Db } from "./db.ts";
import { eventsJob, type EventsDeps } from "./events.ts";
import { lockForecasts, measureForecasts } from "./forecast.ts";
import { buySnapshots, snapshotReady, type OptionsDeps } from "./options.ts";
import { buySession, confirmSplits, markSplits, newestPrices } from "./prices.ts";
import { assertKept, paidClient, type Purchases, type RawStore } from "./raw.ts";
import { openDays, withRun, type Job, type RunCounts } from "./runs.ts";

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
  askSplits?: Parameters<typeof confirmSplits>[3];
};

/** An alert that cannot be sent never stops a job; it is tried again after the next run. */
async function tell(d: Deps, work: () => Promise<void>): Promise<void> {
  await work().catch((err) => d.log(`alert: ${err instanceof Error ? err.message : String(err)}`));
}

export async function runEvents(d: Deps): Promise<void> {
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

  for (const job of ["prices", "options", "results"] as const) await tell(d, () => alertFailures(d.db, job, d.send));
  await tell(d, () => alertOverdue(d, now));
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

/** Every job's record in falcon.runs: start, end, rows, cost, error. */

import type { Db, Query, Row } from "./db.ts";

export type Job = "companies" | "events" | "prices" | "options" | "results" | "pack" | "projection" | "forecast" | "import" | "backfill";

/** A run still 'running' after this long has crashed: the next one closes it and goes on. */
const STALE_MINUTES: Record<Job, number> = { companies: 15, events: 15, prices: 120, options: 180, results: 60, pack: 150, projection: 30, forecast: 30, import: 60, backfill: 600 };

/** Where a job's runs are. The projections and the price forecasts have tables of their own: falcon.runs is from before them and refuses other names. */
export const runsOf = (job: Job) => (job === "projection" ? "falcon.projection_runs" : job === "forecast" ? "falcon.price_forecast_runs" : "falcon.runs");

export type RunCounts = { rowsIn: number; rowsSaved: number; note?: string };

/** Opens a run, or returns null when the same job is running now. */
export async function startRun(db: Db, job: Job, dueFor: string | null): Promise<number | null> {
  return db.tx(async (q) => {
    await q(
      `update ${runsOf(job)} set status = 'failed', ended_at = now(), error = 'crashed or was stopped: no end was recorded'
       where job = $1 and status = 'running' and started_at < now() - make_interval(mins => $2)`,
      [job, STALE_MINUTES[job]],
    );
    const got = await q(`insert into ${runsOf(job)} (job, due_for) values ($1, $2) on conflict (job) where status = 'running' do nothing returning id`, [job, dueFor]);
    return got[0] ? Number(got[0].id) : null;
  });
}

export async function finishRun(q: Query, id: number, c: RunCounts, error: string | null = null, runs = "falcon.runs"): Promise<void> {
  await q(`update ${runs} set status = $2, ended_at = now(), rows_in = $3, rows_saved = $4, note = $5, error = $6 where id = $1`, [
    id, error === null ? "ok" : "failed", c.rowsIn, c.rowsSaved, c.note?.slice(0, 1000) ?? null, error?.slice(0, 1000) ?? null,
  ]);
}

/**
 * One run of a job. `work` updates `counts` as it goes, so a failed run still says how far it came. Returns whether
 * it finished; a job already running is left alone and counts as finished.
 */
export async function withRun(db: Db, job: Job, dueFor: string | null, work: (run: { id: number; counts: RunCounts }) => Promise<void>, log: (line: string) => void): Promise<boolean> {
  const id = await startRun(db, job, dueFor);
  if (id === null) {
    log(`${job}: already running, left alone`);
    return true;
  }
  const counts: RunCounts = { rowsIn: 0, rowsSaved: 0 };
  try {
    await work({ id, counts });
    await finishRun(db.query, id, counts, null, runsOf(job));
    log(`${job}${dueFor ? ` ${dueFor}` : ""}: ok, ${counts.rowsSaved} rows saved${counts.note ? `; ${counts.note}` : ""}`);
    return true;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    log(`${job}${dueFor ? ` ${dueFor}` : ""}: failed, ${why}`);
    await finishRun(db.query, id, counts, why, runsOf(job));
    return false;
  }
}

/** The days of `days` without a finished run of `job`, in the order given. */
export async function openDays(db: Db, job: Job, days: readonly string[]): Promise<string[]> {
  if (!days.length) return [];
  const done = new Set((await db.query(`select distinct due_for::text as d from ${runsOf(job)} where job = $1 and status = 'ok' and due_for = any($2::date[])`, [job, days])).map((r: Row) => r.d as string));
  return days.filter((d) => !done.has(d));
}

/**
 * Discord messages, one per problem. What was already said is in falcon.runs.alerts, so a restart does not repeat it.
 *
 *   failed      a job failed twice in a row
 *   missed      a day passed its deadline with nothing saved
 *   budget-80   the month's Databento spending reached 80% of the limit; budget-100: a purchase was refused
 *
 * 'failed' and 'missed' are the same problem until the job has a good run again.
 */

import type { Db } from "./db.ts";
import { runsOf, type Job } from "./runs.ts";

export type Send = (text: string) => Promise<void>;

/** Posts to a Discord webhook. The address is a secret: it is never part of an error. */
export function discord(webhook: string, http: typeof fetch = fetch): Send {
  return async (text) => {
    let status: number;
    try {
      status = (await http(webhook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(15_000) })).status;
    } catch {
      throw new Error("Discord could not be reached");
    }
    if (status < 200 || status >= 300) throw new Error(`Discord answered HTTP ${status}`);
  };
}

/** Sends, then notes it on the run. A message Discord did not take is not noted, so the next run tries again. */
export async function sendFor(db: Db, runId: number, alert: string, text: string, send: Send, runs = "falcon.runs"): Promise<void> {
  await send(text);
  await db.query(`update ${runs} set alerts = array_append(alerts, $2) where id = $1`, [runId, alert]);
}

/** After a run of `job`: a message when its last two runs failed and nothing was said since the last good one. */
export async function alertFailures(db: Db, job: Job, send: Send): Promise<void> {
  const since = await db.query(
    `select id, status, error, alerts from ${runsOf(job)} where job = $1 and status in ('failed', 'missed')
       and id > coalesce((select max(id) from ${runsOf(job)} where job = $1 and status = 'ok'), 0) order by id desc`,
    [job],
  );
  const failed = since.filter((r) => r.status === "failed");
  // A refused purchase fails the run too, and has its own message.
  if (failed.length < 2 || since.some((r) => r.alerts.some((a: string) => a !== "budget-80"))) return;
  await sendFor(db, failed[0]!.id, "failed", `Falcon data: the ${job} job failed twice in a row. ${String(failed[0]!.error ?? "").slice(0, 300)}`, send, runsOf(job));
}

/** Records that `day` passed its deadline without a finished run of `job`, and says so once. */
export async function alertMissed(db: Db, job: Job, day: string, why: string, send: Send): Promise<void> {
  const had = await db.query(`select id from ${runsOf(job)} where job = $1 and due_for = $2 and status = 'missed'`, [job, day]);
  const id = had[0]?.id ?? (await db.query(`insert into ${runsOf(job)} (job, due_for, status, ended_at, error) values ($1, $2, 'missed', now(), $3) returning id`, [job, day, why]))[0]!.id;
  const said = await db.query(
    `select 1 from ${runsOf(job)} where job = $1 and alerts && array['failed', 'missed']
       and id > coalesce((select max(id) from ${runsOf(job)} where job = $1 and status = 'ok'), 0) limit 1`,
    [job],
  );
  if (!said.length) await sendFor(db, id, "missed", `Falcon data: the ${job} job saved nothing for ${day}. ${why}`, send, runsOf(job));
}

/** One message a month at 80% of the Databento limit, one when a purchase was refused. */
export async function alertBudget(db: Db, runId: number, refused: boolean, send: Send): Promise<void> {
  const m = (await db.query(`select month::text as month, spent_usd::float8 as spent, limit_usd::float8 as cap from falcon.databento_month()`))[0]!;
  const alert = refused ? "budget-100" : m.spent >= 0.8 * m.cap ? "budget-80" : null;
  if (!alert) return;
  // At the limit, a late 80% message would say nothing new.
  const said = await db.query(`select 1 from falcon.runs where started_at >= $1::date::timestamp at time zone 'utc' and alerts && $2::text[] limit 1`, [m.month, alert === "budget-80" ? ["budget-80", "budget-100"] : ["budget-100"]]);
  if (said.length) return;
  const text = refused
    ? `Falcon data: the Databento limit is reached ($${m.spent.toFixed(2)} of $${m.cap.toFixed(2)} this month). Nothing more is bought until next month.`
    : `Falcon data: Databento spending is at $${m.spent.toFixed(2)} of $${m.cap.toFixed(2)} this month.`;
  await sendFor(db, runId, alert, text, send);
}

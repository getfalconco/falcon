/**
 * The interim runner (README.md, "Two runners, one step API"): the chat's job
 * card drives a job one step per request until a worker exists. A request
 * claims the job by id (office_job_claim: lease, FOR UPDATE SKIP LOCKED, so
 * two tabs or a worker never run the same step twice), runs one step of its
 * handler (packages/engine/src/office/handlers) and writes it.
 *
 * When the job the card shows is finished, the same request drives its
 * follow-ups (the Quant test a research job queues), so one card carries
 * flow D to the end; then, unseen, the thesis checks and Twin rounds its
 * documents set off (eventJobsOf); `pending` says whether anything is left
 * to drive.
 *
 * Who may drive or read a job: its member (the one who started it; follow-ups
 * carry the same member), an admin (ADMIN_EMAILS) any job, and any signed-in
 * member a shared member-started job nobody has moved for STALE_MS (the
 * second member who asked the same question was given the first one's job;
 * driving it spends nothing extra). Reading: also any shared job's card
 * (no owner, question or cost in it). Server only.
 */

import { isAdminEmail } from "../admin/session";
import { advanceJob, getJob, isTerminal, jobView, workerId, type Db, type Job, type JobView } from "./server";
import { officeHandlers } from "../../../../packages/engine/src/office/handlers/index.ts";
import { jobFromRow, type Row } from "../../../../packages/engine/src/office/rows.ts";
import { officeSettings } from "./server";
import { installWebDeps } from "./web-deps";

/** A step's time (Netlify's synchronous limit is 60 s; claim and write take the rest). */
export const STEP_MS = 45_000;
/** The lease a step holds: longer than the step, shorter than the next card poll's patience. */
export const LEASE_SECONDS = 58;
/** A shared member-started job untouched this long may be driven by any signed-in member. */
export const STALE_MS = 90_000;

export async function isAdminMember(db: Db, userId: string): Promise<boolean> {
  const r = await db.query<{ email: string | null }>("select email from auth.users where id = $1", [userId]);
  return isAdminEmail(r.rows[0]?.email ?? null);
}

/** Jobs a job set off (parent_job_id), oldest first. */
export async function followUpsOf(db: Db, jobId: string): Promise<Job[]> {
  const r = await db.query<{ r: Row }>("select to_jsonb(j) as r from public.office_jobs j where parent_job_id = $1 order by created_at limit 10", [jobId]);
  return r.rows.map((x) => jobFromRow(x.r));
}

export type Access = { read: boolean; drive: boolean };

/** What a member may do with a job. Pure. */
export function accessTo(job: Pick<Job, "userId" | "layer" | "source" | "state" | "updatedAt">, userId: string, admin: boolean, nowMs = Date.now()): Access {
  if (admin || job.userId === userId) return { read: true, drive: true };
  const shared = job.layer !== "user";
  const stale = shared && job.source === "user" && !isTerminal(job) && nowMs - Date.parse(job.updatedAt) > STALE_MS;
  return { read: shared, drive: stale };
}

export type RunnerView = {
  job: JobView;
  followUps: JobView[];
  /** Something is left to drive: post the step again. */
  pending: boolean;
  /** The next step waits for a retry: wait this long before posting again. */
  retryInMs: number | null;
  /** What this request did: ran a step, found the job busy (another runner holds it), or nothing was left. */
  outcome: "stepped" | "busy" | "waiting" | "idle";
};

/**
 * The card's view of a job and its follow-ups. Pure. `hidden`: event-driven
 * jobs its documents set off (eventJobsOf) that this card also drives but
 * never shows: they keep `pending` true until they end.
 */
export function runnerView(root: Job, children: readonly Job[], outcome: RunnerView["outcome"], nowMs = Date.now(), hidden: readonly Job[] = []): RunnerView {
  const live = [root, ...children, ...hidden].filter((j) => !isTerminal(j));
  const wait = live.map((j) => Date.parse(j.runAfter) - nowMs).filter((ms) => ms > 0);
  return {
    job: jobView(root),
    followUps: children.map(jobView),
    pending: live.length > 0,
    retryInMs: live.length && wait.length === live.length ? Math.min(...wait) : null,
    outcome,
  };
}

/** The job a step request should advance: the card's job while it is live, else its first live follow-up, else the first due hidden job. Pure. */
export function targetOf(root: Job, children: readonly Job[], hidden: readonly Job[] = [], nowMs = Date.now()): Job | null {
  if (!isTerminal(root)) return root;
  return children.find((j) => !isTerminal(j)) ?? hidden.find((j) => !isTerminal(j) && Date.parse(j.runAfter) <= nowMs) ?? hidden.find((j) => !isTerminal(j)) ?? null;
}

/**
 * Live jobs the card's documents set off without being its follow-ups: the
 * thesis checks and Twin rounds of other members (and their own) on a note
 * or test this job wrote (handlers/triggers.ts), and what those set off. With
 * no worker and OFFICE_SCHEDULES off, the card that wrote the document drives
 * them once its own work is done; they never appear on it (they are other
 * members' jobs) and cost the member nothing (user-layer jobs, the user cap).
 */
export async function eventJobsOf(db: Db, jobs: readonly Job[]): Promise<Job[]> {
  const docIds = [...new Set(jobs.flatMap((j) => [...j.docIds, ...(j.resultDocId ? [j.resultDocId] : [])]))];
  if (!docIds.length) return [];
  const r = await db.query<{ r: Row }>(
    `with recursive ev as (
       select j.id, j.state, j.created_at, 0 as depth from public.office_jobs j
        where j.event_ref = any($1::text[]) and j.queue in ('thesis', 'twin') and j.parent_job_id is null and j.day >= $2::date - 1
       union all
       select c.id, c.state, c.created_at, ev.depth + 1 from public.office_jobs c join ev on c.parent_job_id = ev.id where ev.depth < 3
     )
     select to_jsonb(j) as r from public.office_jobs j join ev on ev.id = j.id
      where ev.state in ('queued', 'running') order by ev.created_at limit 20`,
    [docIds, jobs[0]!.day],
  );
  return r.rows.map((x) => jobFromRow(x.r));
}

/** Runs one step of the card's job (or of its next follow-up, then of a hidden event job) and returns the view after it. */
export async function driveOneStep(db: Db, root: Job): Promise<RunnerView> {
  installWebDeps();
  let children = await followUpsOf(db, root.id);
  let hidden = !isTerminal(root) || children.some((j) => !isTerminal(j)) ? [] : await eventJobsOf(db, [root, ...children]);
  const target = targetOf(root, children, hidden);
  if (!target) return runnerView(root, children, "idle", Date.now(), hidden);
  if (target.state === "queued" && Date.parse(target.runAfter) > Date.now()) return runnerView(root, children, "waiting", Date.now(), hidden);
  const r = await advanceJob(db, {
    worker: workerId("web"),
    handlers: officeHandlers(),
    jobId: target.id,
    leaseSeconds: LEASE_SECONDS,
    stepMs: STEP_MS,
    concurrency: officeSettings().concurrency,
  });
  const after = (await getJob(db, root.id)) ?? root;
  children = await followUpsOf(db, root.id);
  hidden = isTerminal(after) && children.every((j) => isTerminal(j)) ? await eventJobsOf(db, [after, ...children]) : [];
  return runnerView(after, children, r.ran ? "stepped" : "busy", Date.now(), hidden);
}

/**
 * The interim runner (README.md, "Two runners, one step API"): the chat's job
 * card drives a job one step per request until a worker exists. A request
 * claims the job by id (office_job_claim: lease, FOR UPDATE SKIP LOCKED, so
 * two tabs or a worker never run the same step twice), runs one step of its
 * handler (packages/engine/src/office/handlers) and writes it.
 *
 * When the job the card shows is finished, the same request drives its
 * follow-ups (the Quant test a research job queues), so one card carries
 * flow D to the end; `pending` says whether anything is left to drive.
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
import { officeHandlers, setOfficeDeps, type GraphEdge } from "../../../../packages/engine/src/office/handlers/index.ts";
import { jobFromRow, type Row } from "../../../../packages/engine/src/office/rows.ts";
import { officeSettings } from "./server";

/** A step's time (Netlify's synchronous limit is 60 s; claim and write take the rest). */
export const STEP_MS = 45_000;
/** The lease a step holds: longer than the step, shorter than the next card poll's patience. */
export const LEASE_SECONDS = 58;
/** A shared member-started job untouched this long may be driven by any signed-in member. */
export const STALE_MS = 90_000;

let depsReady = false;

/** The bundled filing graph for the risk handler's shared-supplier check (the engine reads it from disk; a function cannot). */
function installWebDeps(): void {
  if (depsReady) return;
  depsReady = true;
  let edges: readonly GraphEdge[] | null = null;
  setOfficeDeps({
    async graphEdges() {
      if (!edges) {
        try {
          const g = (await import("../../../../packages/engine/data/graph-pit.json")) as unknown as { default?: { edges?: GraphEdge[] }; edges?: GraphEdge[] };
          edges = g.default?.edges ?? g.edges ?? [];
        } catch {
          edges = [];
        }
      }
      return edges;
    },
  });
}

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

/** The card's view of a job and its follow-ups. Pure. */
export function runnerView(root: Job, children: readonly Job[], outcome: RunnerView["outcome"], nowMs = Date.now()): RunnerView {
  const live = [root, ...children].filter((j) => !isTerminal(j));
  const wait = live.map((j) => Date.parse(j.runAfter) - nowMs).filter((ms) => ms > 0);
  return {
    job: jobView(root),
    followUps: children.map(jobView),
    pending: live.length > 0,
    retryInMs: live.length && wait.length === live.length ? Math.min(...wait) : null,
    outcome,
  };
}

/** The job a step request should advance: the card's job while it is live, else its first live follow-up. Pure. */
export function targetOf(root: Job, children: readonly Job[]): Job | null {
  if (!isTerminal(root)) return root;
  return children.find((j) => !isTerminal(j)) ?? null;
}

/** Runs one step of the card's job (or of its next follow-up) and returns the view after it. */
export async function driveOneStep(db: Db, root: Job): Promise<RunnerView> {
  installWebDeps();
  let children = await followUpsOf(db, root.id);
  const target = targetOf(root, children);
  if (!target) return runnerView(root, children, "idle");
  if (target.state === "queued" && Date.parse(target.runAfter) > Date.now()) return runnerView(root, children, "waiting");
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
  return runnerView(after, children, r.ran ? "stepped" : "busy");
}

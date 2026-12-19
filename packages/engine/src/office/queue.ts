/**
 * The job queue: a plain Postgres table (office_jobs) moved by the
 * migration's SQL functions, so one step API serves both runners:
 *
 *   - the interim runner: a short serverless request claims one job (by id,
 *     the one its page is driving), runs one step well inside Netlify's 60 s
 *     limit, writes it and releases the lease; the page asks again for the
 *     next step (like the office setup run);
 *   - the worker (packages/engine, Railway later): runWorker loops
 *     advanceJob over every queue with per-queue concurrency.
 *
 * Priority: member-started (1), alerts (2), the schedule (3). Dedupe: one
 * live or finished job per key (keys.ts jobDedupeKey); a repeat returns
 * that job, free. Failures: at most 2 retries with backoff; no model credit
 * ends the job as failed_no_credit, never retried.
 */

import { hostname } from "node:os";
import { estimateJobUsd, isNoCreditError, retryDelaySeconds, type EstimateOptions, type MemberPlan, type OfficeConfig } from "./budget.ts";
import { callFn, type Db } from "./db.ts";
import { duoMasterOn, loadDuoConfig, type DuoConfig } from "./duo-config.ts";
import { cleanTickers, jobDedupeKey, nyDay } from "./keys.ts";
import { jobFromRow, type Row } from "./rows.ts";
import { TERMINAL_STATES, type EnqueueOutcome, type EnqueueRequest, type Job, type JobStep, type JobView, type Queue } from "./types.ts";

/* ------------------------------------------------------------------ enqueue */

export type EnqueueOptions = {
  config: OfficeConfig;
  /** The member's plan; counts a member-started job (layer "requested", no parent) against their daily limit. */
  plan?: MemberPlan;
  /** Overrides the estimate (estimateJobUsd(queue) otherwise). */
  estimateUsd?: number;
  estimate?: EstimateOptions;
  nowMs?: number;
  /** Falcon Duo's settings for a twin job's master switch (loaded with loadDuoConfig when absent). */
  duo?: DuoConfig;
};

/** The enqueue function's argument for a request. Pure. */
export function enqueueParams(req: EnqueueRequest, o: EnqueueOptions): Record<string, unknown> {
  const day = req.day ?? nyDay(o.nowMs ?? Date.now());
  const tickers = cleanTickers(req.tickers);
  const question = req.question?.trim().slice(0, 2000) || null;
  const userId = req.userId ?? null;
  if (req.layer === "user" && !userId) throw new Error("a user-layer job needs its member");
  const p: Record<string, unknown> = {
    queue: req.queue,
    source: req.source,
    layer: req.layer,
    user_id: userId,
    tickers,
    question,
    event_ref: req.eventRef ?? null,
    day,
    dedupe_key: req.dedupeKey ?? jobDedupeKey({ queue: req.queue, layer: req.layer, userId, tickers, eventRef: req.eventRef, day, question }),
    steps: req.steps ?? [],
    payload: req.payload ?? {},
    max_attempts: req.maxAttempts ?? 3,
    estimate_usd: o.estimateUsd ?? estimateJobUsd(req.queue, o.estimate),
    parent_job_id: req.parentJobId ?? null,
    system_cap_usd: o.config.capsUsd[req.layer],
  };
  if (req.layer === "requested" && userId && !req.parentJobId && o.plan) p.member_limit = o.config.memberLimits[o.plan];
  return p;
}

/**
 * Queues a job, or returns the same work already queued, running or done
 * (free), or refuses it (logged as a refused row) when the member's limit or
 * the layer's cap would be passed. Scheduled work is refused, unlogged,
 * while OFFICE_SCHEDULES is off, member-started work while
 * OFFICE_REQUESTED_DISABLED is on, and twin jobs while Falcon Duo is off
 * (its settings' master switch over OFFICE_TWIN, duo-config.ts duoMasterOn).
 */
export async function enqueueJob(db: Db, req: EnqueueRequest, o: EnqueueOptions): Promise<EnqueueOutcome> {
  const disabled = { outcome: "refused", reason: "disabled", job: null, used: null, spentUsd: null } as const;
  if ((req.source === "schedule" && !o.config.schedulesOn) || (req.layer === "requested" && !o.config.requestedOn)) return disabled;
  if (req.queue === "twin" && !duoMasterOn(o.duo ?? (await loadDuoConfig(db)).config, o.config.twinOn)) return disabled;
  const r = await callFn<{ outcome: string; reason: string | null; job: Row; used: number | null; spent_usd: number | null }>(db, "office_job_enqueue", enqueueParams(req, o));
  if (!r) throw new Error("office_job_enqueue returned nothing");
  const job = jobFromRow(r.job);
  if (r.outcome === "refused") {
    // No member data in logs: queue, layer, reason only.
    console.info("[office/queue]", JSON.stringify({ refused: r.reason, queue: job.queue, layer: job.layer, day: job.day }));
    return { outcome: "refused", reason: r.reason === "member_limit" ? "member_limit" : "system_cap", job, used: r.used, spentUsd: r.spent_usd };
  }
  return { outcome: r.outcome === "existing" ? "existing" : "queued", job };
}

/* ------------------------------------------------------------------ claim, step, finish, fail */

export type ClaimOptions = {
  worker: string;
  /** Seconds a step may hold the job (default 120; the interim runner uses ~55). */
  leaseSeconds?: number;
  queues?: readonly Queue[];
  concurrency?: Partial<Record<Queue, number>>;
  /** Claim only this job (the interim runner's page drives one job). */
  jobId?: string;
};

export async function claimJob(db: Db, o: ClaimOptions): Promise<Job | null> {
  const r = await callFn<Row>(db, "office_job_claim", {
    worker: o.worker,
    lease_seconds: o.leaseSeconds ?? 120,
    queues: o.queues ?? null,
    concurrency: o.concurrency ?? null,
    job_id: o.jobId ?? null,
  });
  return r ? jobFromRow(r) : null;
}

export type StepWrite = {
  /** Index of the next step to run. */
  step: number;
  steps?: JobStep[];
  payload?: Record<string, unknown>;
  costUsd?: number;
  docIds?: string[];
  /** Hold the lease for the next step (the worker running steps back to back). Default: release it. */
  keepLease?: boolean;
  leaseSeconds?: number;
};

/** Records a finished step; null when the lease was lost (another runner took the job). */
export async function stepJob(db: Db, jobId: string, worker: string, w: StepWrite): Promise<Job | null> {
  const r = await callFn<Row>(db, "office_job_step", {
    id: jobId,
    worker,
    step: w.step,
    steps: w.steps ?? null,
    payload: w.payload ?? null,
    cost_usd: w.costUsd ?? 0,
    doc_ids: w.docIds ?? [],
    keep_lease: w.keepLease ?? false,
    lease_seconds: w.leaseSeconds ?? 120,
  });
  return r ? jobFromRow(r) : null;
}

export async function finishJob(db: Db, jobId: string, worker: string, w: { resultDocId?: string | null; docIds?: string[]; steps?: JobStep[]; costUsd?: number } = {}): Promise<Job | null> {
  const r = await callFn<Row>(db, "office_job_finish", { id: jobId, worker, result_doc_id: w.resultDocId ?? null, doc_ids: w.docIds ?? [], steps: w.steps ?? null, cost_usd: w.costUsd ?? 0 });
  return r ? jobFromRow(r) : null;
}

export type FailWrite = { error: string; noCredit?: boolean; retryable?: boolean; steps?: JobStep[]; costUsd?: number };

/** Fails an attempt: queued again after a backoff while retries are left, else failed; no credit ends it at once. */
export async function failJob(db: Db, job: Pick<Job, "id" | "attempts">, worker: string, w: FailWrite): Promise<Job | null> {
  const r = await callFn<Row>(db, "office_job_fail", {
    id: job.id,
    worker,
    error: w.error,
    no_credit: w.noCredit ?? false,
    retryable: w.retryable ?? true,
    retry_delay_seconds: retryDelaySeconds(job.attempts + 1),
    steps: w.steps ?? null,
    cost_usd: w.costUsd ?? 0,
  });
  return r ? jobFromRow(r) : null;
}

/* ------------------------------------------------------------------ reads */

export async function getJob(db: Db, jobId: string): Promise<Job | null> {
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return null;
  const r = await db.query<{ r: Row }>("select to_jsonb(j) as r from public.office_jobs j where id = $1", [jobId]);
  return r.rows[0] ? jobFromRow(r.rows[0].r) : null;
}

/** A member's jobs today (or on `day`), newest first. */
export async function listMemberJobs(db: Db, userId: string, day: string = nyDay(Date.now()), limit = 20): Promise<Job[]> {
  const r = await db.query<{ r: Row }>("select to_jsonb(j) as r from public.office_jobs j where user_id = $1 and day = $2 order by created_at desc limit $3", [userId, day, limit]);
  return r.rows.map((x) => jobFromRow(x.r));
}

export type MemberUsage = { day: string; plan: MemberPlan; used: number; limit: number; remaining: number };

/** How many member-started jobs the member has used today: what Falcon says before office_run. */
export async function memberUsage(db: Db, userId: string, plan: MemberPlan, config: OfficeConfig, nowMs = Date.now()): Promise<MemberUsage> {
  const day = nyDay(nowMs);
  const r = await db.query<{ n: number }>(
    "select count(*)::int as n from public.office_jobs where user_id = $1 and layer = 'requested' and day = $2 and state in ('queued','running','done') and parent_job_id is null",
    [userId, day],
  );
  const used = r.rows[0]?.n ?? 0;
  const limit = config.memberLimits[plan];
  return { day, plan, used, limit, remaining: Math.max(0, limit - used) };
}

/** Dollars a layer has committed today (spent, or estimated for live jobs), as the cap counts it. */
export async function layerSpend(db: Db, layer: Job["layer"], day: string = nyDay(Date.now())): Promise<number> {
  const r = await db.query<{ usd: number }>(
    `select coalesce(sum(case when state in ('failed','failed_no_credit','cancelled') then cost_usd else greatest(cost_usd, estimate_usd) end), 0)::float8 as usd
     from public.office_jobs where layer = $1 and day = $2 and state <> 'refused'`,
    [layer, day],
  );
  return r.rows[0]?.usd ?? 0;
}

/** What a member's job card may show: no owner, payload, attempts or cost. Pure. */
export function jobView(j: Job): JobView {
  const state: JobView["state"] = j.state === "failed_no_credit" ? "no_credit" : j.state === "cancelled" ? "failed" : j.state;
  const note =
    j.state === "failed_no_credit"
      ? "The office is out of model credit right now. Nothing was charged to your daily limit; try again later."
      : j.state === "failed"
        ? "This job did not finish. Falcon can try it again."
        : j.state === "refused"
          ? j.error === "member_limit"
            ? "You have used today's research jobs. They reset at midnight New York time."
            : "The office has reached today's limit for this kind of work. Try again tomorrow."
          : null;
  return { id: j.id, queue: j.queue, tickers: j.tickers, state, steps: j.steps, resultDocId: j.resultDocId, docIds: j.docIds, note, createdAt: j.createdAt, finishedAt: j.finishedAt };
}

export function isTerminal(j: Pick<Job, "state">): boolean {
  return TERMINAL_STATES.includes(j.state);
}

/** A step list for the card, all pending. Pure. */
export function plannedSteps(items: readonly { key: string; label: string }[]): JobStep[] {
  return items.map((s) => ({ key: s.key, label: s.label, state: "pending", at: null }));
}

/** The card's list with step `key` moved to `state` (stamped now). Pure. */
export function markStep(steps: readonly JobStep[], key: string, state: JobStep["state"], at: string = new Date().toISOString()): JobStep[] {
  return steps.map((s) => (s.key === key ? { ...s, state, at } : s));
}

/* ------------------------------------------------------------------ handlers and runners */

export type JobStepContext = {
  db: Db;
  job: Job;
  worker: string;
  signal: AbortSignal;
  /** Epoch ms by which the step must have returned (leave room to write it). */
  deadlineMs: number;
};

/** What one step did. Steps are re-run whole after a crash, so a step should be safe to repeat (check for its document first). */
export type JobStepResult =
  | { kind: "continue"; step: number; steps?: JobStep[]; payload?: Record<string, unknown>; costUsd?: number; docIds?: string[] }
  | { kind: "done"; resultDocId?: string | null; docIds?: string[]; steps?: JobStep[]; costUsd?: number }
  | { kind: "fail"; error: string; noCredit?: boolean; retryable?: boolean; steps?: JobStep[]; costUsd?: number };

/** One queue's agent work, split into steps that each fit one short request. */
export type JobHandler = {
  queue: Queue;
  step(ctx: JobStepContext): Promise<JobStepResult>;
};

export type AdvanceOptions = ClaimOptions & {
  handlers: Partial<Record<Queue, JobHandler>>;
  /** Time a step may take (default 40 s, inside Netlify's 60 s). */
  stepMs?: number;
  signal?: AbortSignal;
};

export type AdvanceResult = { job: Job | null; ran: boolean; outcome: "idle" | "continued" | "done" | "failed" | "lost_lease" };

/** A stable worker id for logs and leases: host and pid. */
export function workerId(prefix = "worker"): string {
  return `${prefix}:${hostname()}:${process.pid}`;
}

/**
 * Claims one job and runs one step of it: the shared step API of both
 * runners. A thrown error fails the attempt (no credit: terminal); a step
 * that overruns its lease is retried by the next claim.
 */
export async function advanceJob(db: Db, o: AdvanceOptions): Promise<AdvanceResult> {
  const queues = o.queues ?? (Object.keys(o.handlers) as Queue[]);
  const job = await claimJob(db, { ...o, queues });
  if (!job) return { job: null, ran: false, outcome: "idle" };
  const handler = o.handlers[job.queue];
  if (!handler) {
    const j = await failJob(db, job, o.worker, { error: `no handler for queue ${job.queue}`, retryable: false });
    return { job: j, ran: false, outcome: "failed" };
  }
  const stepMs = o.stepMs ?? 40_000;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener("abort", onAbort);
  const timer = setTimeout(() => ctrl.abort(), stepMs);
  let res: JobStepResult;
  try {
    res = await handler.step({ db, job, worker: o.worker, signal: ctrl.signal, deadlineMs: Date.now() + stepMs });
  } catch (err) {
    res = { kind: "fail", error: err instanceof Error ? err.message.slice(0, 300) : "step failed", noCredit: isNoCreditError(err) };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
  }
  let after: Job | null;
  if (res.kind === "continue") after = await stepJob(db, job.id, o.worker, { step: res.step, steps: res.steps, payload: res.payload, costUsd: res.costUsd, docIds: res.docIds });
  else if (res.kind === "done") after = await finishJob(db, job.id, o.worker, res);
  else after = await failJob(db, job, o.worker, res);
  if (!after) return { job, ran: true, outcome: "lost_lease" };
  return { job: after, ran: true, outcome: res.kind === "continue" ? "continued" : res.kind === "done" ? "done" : "failed" };
}

/**
 * The long-running worker (Railway later): advances jobs until `signal`
 * aborts, sleeping `idleMs` when nothing is due. Several copies can share
 * the queue; claims are serialized in the database.
 */
export async function runWorker(db: Db, o: Omit<AdvanceOptions, "jobId"> & { idleMs?: number; onResult?: (r: AdvanceResult) => void }): Promise<void> {
  const idle = o.idleMs ?? 2_000;
  while (!o.signal?.aborted) {
    let r: AdvanceResult;
    try {
      r = await advanceJob(db, o);
    } catch (err) {
      console.error("[office/worker]", err instanceof Error ? err.message : "advance failed");
      r = { job: null, ran: false, outcome: "idle" };
    }
    o.onResult?.(r);
    if (!r.ran) await new Promise((resolve) => setTimeout(resolve, idle));
  }
}

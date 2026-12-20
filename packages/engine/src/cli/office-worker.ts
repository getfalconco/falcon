/**
 * The Analyst Office worker: claims office jobs and runs their steps with the
 * handler registry (src/office/handlers), the long-running half of "two
 * runners, one step API" (apps/web/lib/office/README.md). Several copies can
 * share the queue: claims are serialized in the database, per-queue
 * concurrency is exact.
 *
 *   pnpm --filter @falcon/engine run office-worker                       run until stopped (SIGINT or SIGTERM)
 *   pnpm --filter @falcon/engine run office-worker -- --parallel 4      four steps at a time in this process
 *   pnpm --filter @falcon/engine run office-worker -- --queues research,quant
 *   pnpm --filter @falcon/engine run office-worker -- --job <uuid>      drive one job and its follow-ups to the end, then exit
 *   pnpm --filter @falcon/engine run office-worker -- --once            one step of the most urgent job, then exit
 *   pnpm --filter @falcon/engine run office-worker -- --max-minutes 12 --exit-idle-ms 90000
 *                                                                        stop after 12 minutes, or after 90 s with no work (scheduled runs)
 *   pnpm --filter @falcon/engine run office-worker -- --dry-run         mocked model (no API calls, nothing spent)
 *                                                                        (--mock or OFFICE_MOCK_MODEL=1 do the same)
 *
 * Stopping: the first SIGINT or SIGTERM lets the steps in flight finish
 * (a step is at most --step-ms, 45 s by default) and takes no new ones; a
 * second signal exits at once (an interrupted step's lease runs out and the
 * next claim retries it).
 *
 * Env: DATABASE_URL (Supabase pooler), ANTHROPIC_API_KEY (required: without
 * it the worker refuses to start unless the mock is asked for); the office's
 * switches and caps (OFFICE_*, README "Env"). Secrets come from the
 * environment or apps/web/.env.local and are never printed. Job logs carry
 * queue, state and cost only: no member, question or holdings.
 */

import { env } from "../env.ts";
import { officeConfig } from "../office/budget.ts";
import { openOfficeDb } from "../office/db.ts";
import { advanceJob, getJob, isTerminal, workerId, type AdvanceResult } from "../office/queue.ts";
import { officeHandlers, setOfficeDeps, mockOfficeModel } from "../office/handlers/index.ts";
import { closeOfficeDeps } from "../office/handlers/deps.ts";
import { QUEUES, type Job, type Queue } from "../office/types.ts";
import type { Db } from "../office/db.ts";
import { jobFromRow, type Row } from "../office/rows.ts";

type Args = { parallel: number; queues: Queue[] | undefined; job: string | null; once: boolean; dryRun: boolean; stepMs: number; idleMs: number; maxMs: number | null; exitIdleMs: number | null };

export function parseArgs(argv: readonly string[]): Args {
  const val = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] ?? null : null;
  };
  const queues = val("--queues")
    ?.split(",")
    .map((q) => q.trim())
    .filter((q): q is Queue => (QUEUES as readonly string[]).includes(q));
  return {
    parallel: Math.max(1, Math.min(16, Number(val("--parallel") ?? 2) || 2)),
    queues: queues?.length ? queues : undefined,
    job: val("--job"),
    once: argv.includes("--once"),
    dryRun: argv.includes("--dry-run") || argv.includes("--mock"),
    stepMs: Math.max(10_000, Number(val("--step-ms") ?? 45_000) || 45_000),
    idleMs: Math.max(500, Number(val("--idle-ms") ?? 2_000) || 2_000),
    maxMs: val("--max-minutes") ? Math.max(1, Number(val("--max-minutes")) || 1) * 60_000 : null,
    exitIdleMs: val("--exit-idle-ms") ? Math.max(1_000, Number(val("--exit-idle-ms")) || 1_000) : null,
  };
}

/** Why the worker must not start (null when it may): no model key and no mock asked for. Pure. */
export function startProblem(a: Pick<Args, "dryRun">, e: { ANTHROPIC_API_KEY: string | null; OFFICE_MOCK_MODEL?: string | undefined }): string | null {
  if (a.dryRun || e.OFFICE_MOCK_MODEL === "1") return null;
  return e.ANTHROPIC_API_KEY ? null : "ANTHROPIC_API_KEY is not set";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function logResult(r: AdvanceResult): void {
  if (!r.ran || !r.job) return;
  const j = r.job;
  console.log(JSON.stringify({ at: new Date().toISOString(), queue: j.queue, job: j.id, outcome: r.outcome, state: j.state, step: j.step, costUsd: Number(j.costUsd.toFixed(4)), ...(r.outcome === "failed" && j.error ? { error: j.error.slice(0, 160) } : {}) }));
}

async function followUps(db: Db, id: string): Promise<Job[]> {
  const r = await db.query<{ r: Row }>("select to_jsonb(j) as r from public.office_jobs j where parent_job_id = $1 order by created_at", [id]);
  return r.rows.map((x) => jobFromRow(x.r));
}

/** Drives one job, then its follow-ups, step by step until all are finished. */
async function driveJob(db: Db, rootId: string, a: Args, worker: string): Promise<void> {
  const handlers = officeHandlers(a.queues);
  const config = officeConfig(process.env);
  for (let guard = 0; guard < 200; guard++) {
    const root = await getJob(db, rootId);
    if (!root) throw new Error(`no job ${rootId}`);
    const target = !isTerminal(root) ? root : (await followUps(db, root.id)).find((j) => !isTerminal(j));
    if (!target) {
      const all = [root, ...(await followUps(db, root.id))];
      for (const j of all) console.log(JSON.stringify({ queue: j.queue, job: j.id, state: j.state, resultDocId: j.resultDocId, costUsd: Number(j.costUsd.toFixed(4)), error: j.error }));
      return;
    }
    const wait = Date.parse(target.runAfter) - Date.now();
    if (target.state === "queued" && wait > 0) {
      await sleep(Math.min(wait + 200, 130_000));
      continue;
    }
    const r = await advanceJob(db, { worker, handlers, jobId: target.id, leaseSeconds: Math.ceil(a.stepMs / 1000) + 15, stepMs: a.stepMs, concurrency: config.concurrency });
    logResult(r);
    if (!r.ran) await sleep(a.idleMs);
  }
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const problem = startProblem(a, { ANTHROPIC_API_KEY: env("ANTHROPIC_API_KEY"), OFFICE_MOCK_MODEL: process.env.OFFICE_MOCK_MODEL });
  if (problem) throw new Error(problem);
  if (process.env.OFFICE_MOCK_MODEL === "1") a.dryRun = true;
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set");
  if (a.dryRun) setOfficeDeps({ model: mockOfficeModel() });
  const db = openOfficeDb(url, a.parallel + 2);
  const worker = workerId("office-worker");
  try {
    if (a.job) return await driveJob(db, a.job, a, worker);
    const handlers = officeHandlers(a.queues);
    const config = officeConfig(process.env);
    const step = () => advanceJob(db, { worker, handlers, queues: a.queues, leaseSeconds: Math.ceil(a.stepMs / 1000) + 15, stepMs: a.stepMs, concurrency: config.concurrency });
    if (a.once) {
      logResult(await step());
      return;
    }
    let stopping = false;
    const onSignal = () => {
      if (stopping) {
        console.error("[office-worker] second signal: exiting now");
        process.exit(1);
      }
      stopping = true;
      console.error("[office-worker] stopping: finishing the steps in flight");
    };
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
    console.error(`[office-worker] ${worker} running ${a.parallel} at a time on ${a.queues?.join(", ") ?? Object.keys(handlers).join(", ")}${a.dryRun ? " (dry run)" : ""}`);
    // --max-minutes: take no new step once the time is up (a step in flight finishes, at most --step-ms more).
    // --exit-idle-ms: stop once no runner of this process found work for that long (a scheduled run, e.g. GitHub Actions).
    const startedAt = Date.now();
    let lastWork = Date.now();
    const timeUp = () => (a.maxMs !== null && Date.now() - startedAt >= a.maxMs) || (a.exitIdleMs !== null && Date.now() - lastWork >= a.exitIdleMs);
    const loop = async () => {
      while (!stopping && !timeUp()) {
        let r: AdvanceResult;
        try {
          r = await step();
        } catch (err) {
          console.error("[office-worker]", err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200) : "advance failed");
          r = { job: null, ran: false, outcome: "idle" };
        }
        logResult(r);
        if (r.ran) lastWork = Date.now();
        else if (!stopping) await sleep(a.idleMs);
      }
    };
    await Promise.all(Array.from({ length: a.parallel }, loop));
  } finally {
    await db.end().catch(() => undefined);
    await closeOfficeDeps();
  }
}

if (process.argv[1] && /office-worker\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error("[office-worker]", err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***") : err);
    process.exit(1);
  });
}

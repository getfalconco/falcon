/** Asks the server for runs. Every flow is asked for once; the same one again gets the answer it had. */
import { track } from "../usage/track";
import type { Run } from "./evidence";
import { markOf } from "./flow";
import type { Flow } from "./model";

/** Why there is no answer. */
export type Problem = "signed-out" | "no-data" | "too-long" | "failed";
export const PROBLEMS: Record<Problem, string> = {
  "signed-out": "You are signed out. Reload the page to sign in again. Your workflows stay in this browser.",
  "no-data": "The market data is not there right now, so nothing can be counted.",
  "too-long": "This workflow takes too long to count. A condition right after the event makes it shorter.",
  failed: "The server could not be reached, so this is not counted. Reload the page to try again.",
};
export class NotCounted extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

/** Reads whatever was thrown while waiting for a run. */
export const problemOf = (e: unknown): Problem => (e instanceof NotCounted ? e.problem : "failed");

/** Which part of the time to count, as the server takes it (run/answer.ts). Left out: all of it. */
export type Which = { before: string } | { since: string; until?: string; shown?: string };

/** How far the server's clock is ahead of this one, as of its last answer. */
let ahead = 0;
/** The time by the server's clock: this one can be wrong, and a workflow is followed from the moment it is turned on. */
export const timeNow = () => new Date(Date.now() + ahead).toISOString();

type Job = { flow: Flow; which?: Which; /** Who waits for it. With nobody left it is taken back. */ waiting: number; stop: AbortController; run: Promise<Run>; start: () => void; done: boolean };

/** By data and mark, the latest used last. */
const jobs = new Map<string, Job>();
const KEPT = 40;
/** The server takes two at a time from one person. */
const AT_ONCE = 2;
const queue: Job[] = [];
let running = 0;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask({ flow, which, stop: { signal } }: Job): Promise<Run> {
  for (let tries = 0; ; tries++) {
    const response = await fetch("/workflows/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ flow, ...which }), signal });
    // It comes in whole seconds and took its time, so a small difference says nothing.
    const off = Date.parse(response.headers.get("date") ?? "") - Date.now();
    if (!Number.isNaN(off)) ahead = Math.abs(off) > 5_000 ? off : 0;
    // The one before may not have noticed yet that it was taken back, or another tab is counting.
    if (response.status === 429 && tries < 40) {
      await pause(250);
      signal.throwIfAborted();
      continue;
    }
    if (response.ok) return track("workflow-counted"), (await response.json()) as Run;
    throw new NotCounted(response.status === 401 ? "signed-out" : response.status === 504 ? "too-long" : response.status === 503 ? "no-data" : "failed");
  }
}

function next() {
  while (running < AT_ONCE && queue.length > 0) {
    running++;
    queue.shift()!.start();
  }
}

function newJob(flow: Flow, which: Which | undefined, key: string): Job {
  const job = { flow, which, waiting: 0, stop: new AbortController(), done: false } as Job;
  job.run = new Promise<void>((start) => (job.start = start)).then(async () => {
    try {
      job.stop.signal.throwIfAborted();
      return await ask(job);
    } catch (e) {
      // To be asked again, and not kept as an answer.
      if (jobs.get(key) === job) jobs.delete(key);
      throw e;
    } finally {
      job.done = true;
      running--;
      next();
    }
  });
  job.run.catch(() => {});
  queue.push(job);
  return job;
}

/** `built` names the data it is counted on. Whoever no longer needs the answer calls `leave`; the last one ends the counting. */
export function runOf(flow: Flow, built: string, which?: Which): { run: Promise<Run>; leave: () => void } {
  const key = `${built} ${markOf(flow)} ${JSON.stringify(which ?? {})}`;
  let job = jobs.get(key);
  // Without the notes: they change nothing, and are nobody else's business.
  job ??= newJob({ boxes: flow.boxes.filter((b) => b.kind !== "note"), lines: flow.lines }, which, key);
  const { run } = job;
  const mine = job;
  mine.waiting++;
  jobs.delete(key);
  jobs.set(key, mine);
  if (jobs.size > KEPT) jobs.delete(jobs.keys().next().value!);
  next();
  let left = false;
  return {
    run,
    leave: () => {
      if (left) return;
      left = true;
      if (--mine.waiting > 0 || mine.done) return;
      if (jobs.get(key) === mine) jobs.delete(key);
      mine.stop.abort();
    },
  };
}

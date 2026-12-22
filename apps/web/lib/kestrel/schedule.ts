/**
 * Which runs were due, which happened, which were missed. Pure: the New York
 * clock and NYSE calendar come from clock.ts.
 */

import { addDays, isNyseSession, nyDay, nyInstantMs } from "./clock";
import { GRACE_MINUTES, JOB_SCHEDULE } from "./config";
import type { ArmId, Experiment, JobId, RunRecord, RunRow, RunStatus, StatusEvent } from "./types";

export type Slot = { job: JobId; day: string; at: string };

export { nyDay };

/** Monday of the ISO week of a date (the week key). */
export function weekStart(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return addDays(ymd, -((d + 6) % 7));
}

/** The experiment's last calendar day (start + duration - 1). */
export function endDate(exp: Pick<Experiment, "startDate" | "durationDays">): string {
  return addDays(exp.startDate, exp.durationDays - 1);
}

/** Day N of the experiment at an instant (1 on the start date); 0 before it starts. */
export function dayNumber(exp: Pick<Experiment, "startDate" | "durationDays">, nowMs: number): number {
  const today = nyDay(nowMs);
  if (today < exp.startDate) return 0;
  const n = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${exp.startDate}T12:00:00Z`)) / 86_400_000) + 1;
  return Math.min(n, exp.durationDays);
}

/** Every slot of a job from the start date to `to` (inclusive), oldest first. */
export function jobSlots(job: JobId, from: string, to: string): Slot[] {
  const out: Slot[] = [];
  let lastWeek = "";
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (!isNyseSession(d)) continue;
    if (job === "weekly_decision") {
      const wk = weekStart(d);
      if (wk === lastWeek) continue;
      lastWeek = wk;
    }
    out.push({ job, day: d, at: new Date(nyInstantMs(d, JOB_SCHEDULE[job].minutes)).toISOString() });
  }
  return out;
}

/** Whether the experiment was paused at an instant (status events, any order). */
export function pausedAt(events: readonly StatusEvent[], iso: string): boolean {
  let status: "running" | "paused" = "running";
  const t = Date.parse(iso);
  for (const e of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (Date.parse(e.at) > t) break;
    status = e.status;
  }
  return status === "paused";
}

/** The current status: the newest status event's, else running. */
export function currentStatus(events: readonly StatusEvent[]): { status: "running" | "paused"; since: string | null; reason: string | null } {
  const last = [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  return last ? { status: last.status, since: last.at, reason: last.reason } : { status: "running", since: null, reason: null };
}

const slotKey = (job: JobId, arm: ArmId, at: string) => `${job}|${arm}|${Date.parse(at)}`;

/**
 * The Runs table: every run record, plus one flagged row for each slot and
 * arm that was due (GRACE_MINUTES past, inside the experiment, not paused)
 * and has no record with that job, arm and scheduled time. Newest first.
 */
export function runRows(input: {
  experiment: Pick<Experiment, "startDate" | "durationDays" | "arms" | "portfoliosPerArm">;
  records: readonly RunRecord[];
  statusEvents: readonly StatusEvent[];
  nowMs: number;
  graceMinutes?: number;
}): RunRow[] {
  const { experiment, records, statusEvents, nowMs } = input;
  const grace = (input.graceMinutes ?? GRACE_MINUTES) * 60_000;
  const seen = new Set(records.map((r) => slotKey(r.job, r.arm, r.scheduledFor)));
  const rows: RunRow[] = records.map((r) => ({
    key: r.id,
    runId: r.id,
    job: r.job,
    arm: r.arm,
    scheduledFor: r.scheduledFor,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    status: r.status,
    portfoliosExpected: r.portfoliosExpected,
    portfoliosProcessed: r.portfoliosProcessed,
    retries: r.retries,
    error: r.error,
  }));
  const last = [endDate(experiment), nyDay(nowMs)].sort()[0]!;
  for (const job of ["weekly_decision", "daily_nav"] as const) {
    for (const slot of jobSlots(job, experiment.startDate, last)) {
      if (Date.parse(slot.at) + grace > nowMs) continue;
      if (pausedAt(statusEvents, slot.at)) continue;
      for (const arm of experiment.arms) {
        if (seen.has(slotKey(job, arm, slot.at))) continue;
        rows.push({
          key: `missed|${slotKey(job, arm, slot.at)}`,
          runId: null,
          job,
          arm,
          scheduledFor: slot.at,
          startedAt: null,
          finishedAt: null,
          status: "missed",
          portfoliosExpected: experiment.portfoliosPerArm,
          portfoliosProcessed: null,
          retries: null,
          error: "Scheduled, but no run was recorded.",
        });
      }
    }
  }
  return rows.sort((a, b) => Date.parse(b.scheduledFor) - Date.parse(a.scheduledFor) || a.arm.localeCompare(b.arm));
}

export type JobHealth = {
  job: JobId;
  lastSlot: string | null;
  result: RunStatus | "missed" | "none";
  processed: number;
  expected: number;
  nextSlot: string | null;
};

/**
 * The Overview's health strip: for each job, its latest slot that has rows
 * (all arms together: failed or missed if any arm is, then partial, then
 * running, else ok), and the next slot after now inside the experiment.
 */
export function jobHealth(rows: readonly RunRow[], experiment: Pick<Experiment, "startDate" | "durationDays">, nowMs: number): JobHealth[] {
  return (["weekly_decision", "daily_nav"] as const).map((job) => {
    const mine = rows.filter((r) => r.job === job && Date.parse(r.scheduledFor) <= nowMs);
    const lastSlot = mine.length ? mine.reduce((a, r) => (Date.parse(r.scheduledFor) > Date.parse(a) ? r.scheduledFor : a), mine[0]!.scheduledFor) : null;
    const atLast = lastSlot ? mine.filter((r) => Date.parse(r.scheduledFor) === Date.parse(lastSlot)) : [];
    const has = (s: RunRow["status"]) => atLast.some((r) => r.status === s);
    const result: JobHealth["result"] = !atLast.length ? "none" : has("failed") ? "failed" : has("missed") ? "missed" : has("partial") ? "partial" : has("running") ? "running" : "ok";
    const from = [experiment.startDate, nyDay(nowMs)].sort()[1]!;
    const next = jobSlots(job, from, endDate(experiment)).find((s) => Date.parse(s.at) > nowMs) ?? null;
    return {
      job,
      lastSlot,
      result,
      processed: atLast.reduce((n, r) => n + (r.portfoliosProcessed ?? 0), 0),
      expected: atLast.reduce((n, r) => n + r.portfoliosExpected, 0),
      nextSlot: next?.at ?? null,
    };
  });
}

/**
 * System Health (admin): the scheduled jobs, when each runs next and whether
 * its last run looks right. Pure: the instant is always a parameter.
 *
 * The GitHub Actions data workflows are started by the Ticker workflow
 * (.github/scripts/ticker.mjs, a copy of its TABLE is below; schedule.test.ts
 * checks the two agree), the Ticker itself by its own cron, deploy-web by
 * pushes to main. news-sweep is a Netlify scheduled function (every minute);
 * its logs need a Netlify token, so its health is read from the data it
 * writes (news_items, news_filings).
 */

import type { Level } from "./rules";

/** .github/scripts/ticker.mjs TABLE: the workflows the Ticker starts, cron in UTC. */
export const TICKER_TABLE: { workflow: string; cron: string }[] = [
  { workflow: "news-classify.yml", cron: "7,22,37,52 * * * *" },
  { workflow: "chokepoint-ais.yml", cron: "23 * * * *" },
  { workflow: "news-watch.yml", cron: "17 */2 * * *" },
  { workflow: "power-passengers.yml", cron: "25 */3 * * *" },
  { workflow: "calendar-daily.yml", cron: "15 10 * * *" },
  { workflow: "short-interest.yml", cron: "30 11 9-13,24-28 * *" },
  { workflow: "options-daily.yml", cron: "3 22 * * 1-5" },
  { workflow: "options-daily.yml", cron: "30 1 * * 2-6" },
  { workflow: "options-daily.yml", cron: "30 5 * * 2-6" },
  { workflow: "options-daily.yml", cron: "30 12 * * 1-5" },
  { workflow: "news-score.yml", cron: "45 22 * * 1-5" },
  { workflow: "news-score.yml", cron: "20 2 * * 2-6" },
];

/** ticker.yml's own cron (restarts the chain) and how long one Ticker run keeps the clock (TICKER_RUN_MINUTES). */
export const TICKER_CRON = "11,41 * * * *";
export const TICKER_RUN_MINUTES = 340;

export type JobDef = {
  id: string;
  label: string;
  /** The workflow file under .github/workflows, or null for news-sweep (Netlify). */
  workflow: string | null;
  /** UTC crons the job runs on (the Ticker's table, or the workflow's own). */
  crons: string[];
  trigger: "ticker" | "cron" | "push" | "netlify";
  /** Plain words for the schedule. */
  schedule: string;
};

const cronsOf = (workflow: string) => TICKER_TABLE.filter((r) => r.workflow === workflow).map((r) => r.cron);

export const JOBS: JobDef[] = [
  { id: "ticker", label: "Ticker", workflow: "ticker.yml", crons: [TICKER_CRON], trigger: "cron", schedule: "One run keeps the clock ~5h40m, then starts its successor" },
  { id: "news-classify", label: "News classify", workflow: "news-classify.yml", crons: cronsOf("news-classify.yml"), trigger: "ticker", schedule: "Every 15 minutes" },
  { id: "chokepoint-ais", label: "Chokepoint AIS", workflow: "chokepoint-ais.yml", crons: cronsOf("chokepoint-ais.yml"), trigger: "ticker", schedule: "Hourly at :23" },
  { id: "power-passengers", label: "Power and travel", workflow: "power-passengers.yml", crons: cronsOf("power-passengers.yml"), trigger: "ticker", schedule: "Every 3 hours at :25" },
  { id: "calendar-daily", label: "Calendar daily", workflow: "calendar-daily.yml", crons: cronsOf("calendar-daily.yml"), trigger: "ticker", schedule: "Daily 10:15 UTC" },
  { id: "short-interest", label: "Short interest", workflow: "short-interest.yml", crons: cronsOf("short-interest.yml"), trigger: "ticker", schedule: "11:30 UTC on the 9th to 13th and 24th to 28th" },
  { id: "options-daily", label: "Options daily", workflow: "options-daily.yml", crons: cronsOf("options-daily.yml"), trigger: "ticker", schedule: "22:03 weekdays, 01:30 and 05:30 Tue to Sat, 12:30 weekdays (UTC)" },
  { id: "news-score", label: "News score", workflow: "news-score.yml", crons: cronsOf("news-score.yml"), trigger: "ticker", schedule: "22:45 weekdays, 02:20 Tue to Sat fallback (UTC)" },
  { id: "news-watch", label: "News watch", workflow: "news-watch.yml", crons: cronsOf("news-watch.yml"), trigger: "ticker", schedule: "Every 2 hours at :17" },
  { id: "deploy-web", label: "Deploy web", workflow: "deploy-web.yml", crons: [], trigger: "push", schedule: "On push to main" },
  { id: "news-sweep", label: "news-sweep (Netlify)", workflow: null, crons: ["* * * * *"], trigger: "netlify", schedule: "Every minute" },
];

const MINUTE = 60_000;

function field(spec: string, value: number, min: number, max: number): boolean {
  return spec.split(",").some((part) => {
    const [range, stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    let lo = min;
    let hi = max;
    if (range !== "*") {
      const [a, b] = range!.split("-").map(Number);
      lo = a!;
      hi = b ?? (stepText ? max : a!);
    }
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}

/** Whether a five-field cron matches the UTC minute `at` (ms); ticker.mjs's rule (day of month and day of week must both match). */
export function cronMatches(cron: string, at: number): boolean {
  const d = new Date(at);
  const [mi, h, dom, mon, dow] = cron.trim().split(/\s+/) as [string, string, string, string, string];
  return field(mi, d.getUTCMinutes(), 0, 59) && field(h, d.getUTCHours(), 0, 23) && field(dom, d.getUTCDate(), 1, 31) && field(mon, d.getUTCMonth() + 1, 1, 12) && field(dow, d.getUTCDay(), 0, 6);
}

const floorMinute = (t: number) => Math.floor(t / MINUTE) * MINUTE;

/** The first minute after `fromMs` any of `crons` matches, within `days` days; null if none. */
export function nextCronMs(crons: string[], fromMs: number, days = 40): number | null {
  if (!crons.length) return null;
  const end = fromMs + days * 1440 * MINUTE;
  for (let m = floorMinute(fromMs) + MINUTE; m <= end; m += MINUTE) if (crons.some((c) => cronMatches(c, m))) return m;
  return null;
}

/** Scheduled minutes in (fromMs, toMs], counted up to `cap`. */
export function slotsBetween(crons: string[], fromMs: number, toMs: number, cap = 10): number {
  if (!crons.length || toMs <= fromMs) return 0;
  let n = 0;
  // Never walk more than 8 days of minutes.
  const start = Math.max(floorMinute(fromMs), floorMinute(toMs) - 8 * 1440 * MINUTE);
  for (let m = start + MINUTE; m <= toMs && n < cap; m += MINUTE) if (crons.some((c) => cronMatches(c, m))) n++;
  return n;
}

/** The fields of a GitHub workflow run the page uses. */
export type RunInfo = {
  id: number;
  status: string;
  conclusion: string | null;
  event: string;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  url: string;
  runNumber: number;
};

/** A slot counts as missed once it is this old with no run started after it (runs start a minute or two late). */
export const SLOT_GRACE_MIN = 12;

/**
 * A GitHub job's level from its latest run: a failed run is red, a cancelled
 * one amber; a finished job that missed scheduled slots since is amber (1 or
 * 2) or red (3 or more). The Ticker is red whenever no run of it is going
 * (nothing starts the other jobs then), but for a few minutes at a handoff.
 */
export function jobVerdict(job: JobDef, run: RunInfo | null, nowMs: number): { level: Level; reason: string } {
  if (!run) return { level: job.trigger === "push" ? "ok" : "warn", reason: "No runs found" };
  const running = run.status !== "completed";
  if (job.id === "ticker") {
    if (running) return { level: "ok", reason: "Running" };
    const ended = Date.parse(run.updatedAt);
    if (run.conclusion === "success" && nowMs - ended < 10 * MINUTE) return { level: "ok", reason: "Handing over to its successor" };
    return { level: "red", reason: `Not running since ${new Date(ended).toISOString().slice(11, 16)} UTC (last run: ${run.conclusion ?? "unknown"}); jobs fall back to GitHub's own cron` };
  }
  if (running) return { level: "ok", reason: "Running" };
  if (run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "startup_failure") return { level: "red", reason: "Last run failed" };
  if (run.conclusion === "cancelled") return { level: "warn", reason: "Last run was cancelled" };
  if (job.trigger === "ticker" || job.trigger === "cron") {
    const missed = slotsBetween(job.crons, Date.parse(run.createdAt) + 2 * MINUTE, nowMs - SLOT_GRACE_MIN * MINUTE, 3);
    if (missed >= 3) return { level: "red", reason: "Missed 3 or more scheduled runs" };
    if (missed > 0) return { level: "warn", reason: `Missed ${missed} scheduled run${missed === 1 ? "" : "s"}` };
  }
  return { level: "ok", reason: run.conclusion === "success" ? "Last run succeeded" : `Last run: ${run.conclusion ?? "unknown"}` };
}

/** When the job runs next (epoch ms), or null when it has no schedule (deploy-web). */
export function nextRunMs(job: JobDef, run: RunInfo | null, nowMs: number): number | null {
  if (job.id === "ticker" && run && run.status !== "completed") {
    // The running Ticker starts its successor after TICKER_RUN_MINUTES.
    const started = Date.parse(run.startedAt ?? run.createdAt);
    return started + TICKER_RUN_MINUTES * MINUTE;
  }
  return nextCronMs(job.crons, nowMs);
}

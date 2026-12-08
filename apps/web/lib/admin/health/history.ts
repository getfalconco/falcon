/**
 * System Health (admin): the daily status bars (last 90 New York days) and
 * the sparklines. Pure: every instant is a parameter.
 *
 * Sources are judged hour by hour with the same rule as the live verdict
 * (rules.ts evaluate()):
 *   - timestamp sources (news, filings, runs): rows grouped per hour with
 *     their first and last arrival; each hour takes the worst level seen at
 *     its end and just before its first row (which catches a gap), so a day
 *     is the share of its hours that were fresh, late or down;
 *   - date sources (options, prices, FINRA...): when each date was first
 *     stored (or, for tables without an arrival time, when it was due, so only
 *     missing dates show); each hour is judged on the newest date stored by
 *     then.
 * Hours before a source's first row are not judged (shown as no data).
 *
 * Jobs are judged on their GitHub Actions runs: a failed run counts red, a
 * cancelled run or a scheduled slot with no run amber, a finished run green.
 * The Ticker is judged per hour on whether a run of it was going.
 */

import { addDays, nyInstantMs } from "../../../../../packages/engine/src/study/abnormal.ts";
import { evaluate, nyDate, worse, type Level, type Rule } from "./rules";
import { SLOT_GRACE_MIN, type JobDef, type RunInfo } from "./schedule";

export const HISTORY_DAYS = 90;

const MIN = 60_000;
const HOUR = 3_600_000;

export type DayEvent = {
  id: string;
  name: string;
  /** incident: red; report: amber. */
  type: "incident" | "report";
  from: string;
  to: string | null;
  aggregated?: boolean;
};

/** One day of a status bar: how many hours (sources) or runs (jobs) were ok, amber or red. */
export type HealthDay = {
  day: string;
  ok: number;
  warn: number;
  red: number;
  /** Why the day has nothing to show (before the first data, older runs not read). */
  note?: string;
  events: DayEvent[];
};

/** Rows of one hour: how many, their first and last arrival, and the newest value judged (often the arrival itself). */
export type HourBucket = { hourMs: number; n: number; firstMs: number; lastMs: number; valueMs: number };

/** When a stored date first arrived (ms). */
export type DayArrival = { day: string; arrivalMs: number; n: number };

/** The last `count` New York dates (HISTORY_DAYS), oldest first, ending with today. */
export function historyDays(nowMs: number, count = HISTORY_DAYS): string[] {
  const today = nyDate(nowMs);
  return Array.from({ length: count }, (_, i) => addDays(today, i - count + 1));
}

/** New York midnight of a date (ms). */
export const dayStartMs = (day: string) => nyInstantMs(day, 0);

function emptyDays(days: string[], note?: string): Map<string, HealthDay> {
  return new Map(days.map((day) => [day, { day, ok: 0, warn: 0, red: 0, note, events: [] }]));
}

function tally(map: Map<string, HealthDay>, hourStart: number, level: Level) {
  const cell = map.get(nyDate(hourStart));
  if (!cell) return;
  cell[level] += 1;
  cell.note = undefined;
}

/** Hour by hour levels of a timestamp source over `days`. */
export function timestampHistory(rule: Rule, buckets: HourBucket[], nowMs: number, days: string[]): HealthDay[] {
  const map = emptyDays(days, "No data yet");
  const sorted = [...buckets].sort((a, b) => a.hourMs - b.hourMs);
  const start = dayStartMs(days[0]!);
  let i = 0;
  let latest: number | null = null;
  const include = (t: number) => {
    while (i < sorted.length && sorted[i]!.hourMs + HOUR <= t) {
      latest = latest === null ? sorted[i]!.valueMs : Math.max(latest, sorted[i]!.valueMs);
      i++;
    }
  };
  include(start);
  for (let h = start; h < nowMs; h += HOUR) {
    const end = Math.min(h + HOUR, nowMs);
    let level: Level | null = null;
    // Just before this hour's first row: the gap since the previous one.
    const here = sorted[i];
    if (here && here.hourMs === h && latest !== null) {
      level = evaluate(rule, { at: latest }, here.firstMs - 1).level;
    }
    if (end === nowMs) {
      // The current hour: everything that has arrived so far.
      for (const b of sorted.slice(i)) if (b.firstMs <= nowMs) latest = latest === null ? b.valueMs : Math.max(latest, b.valueMs);
    } else include(end);
    if (latest === null) continue;
    const atEnd = evaluate(rule, { at: latest }, end).level;
    level = level ? worse(level, atEnd) : atEnd;
    tally(map, h, level);
  }
  return days.map((d) => map.get(d)!);
}

/** Hour by hour levels of a date source over `days`. */
export function dateHistory(rule: Rule, arrivals: DayArrival[], nowMs: number, days: string[]): HealthDay[] {
  const map = emptyDays(days, "No data yet");
  const sorted = [...arrivals].sort((a, b) => a.arrivalMs - b.arrivalMs);
  const start = dayStartMs(days[0]!);
  let i = 0;
  let latest: string | null = null;
  for (let h = start; h < nowMs; h += HOUR) {
    const end = Math.min(h + HOUR, nowMs);
    while (i < sorted.length && sorted[i]!.arrivalMs <= end) {
      if (!latest || sorted[i]!.day > latest) latest = sorted[i]!.day;
      i++;
    }
    if (!latest) continue;
    tally(map, h, evaluate(rule, { day: latest }, end).level);
  }
  return days.map((d) => map.get(d)!);
}

/** A source without a history: today's live level, earlier days without data. */
export function todayOnly(level: Level, nowMs: number, days: string[]): HealthDay[] {
  const map = emptyDays(days, "History not recorded");
  const today = map.get(nyDate(nowMs));
  if (today) {
    today[level] = 1;
    today.note = undefined;
  }
  return days.map((d) => map.get(d)!);
}

/** Events added to the days they fall on (New York dates). */
export function attachEvents(days: HealthDay[], events: DayEvent[]): HealthDay[] {
  const byDay = new Map(days.map((d) => [d.day, d]));
  for (const e of events) byDay.get(nyDate(Date.parse(e.from)))?.events.push(e);
  for (const d of days) d.events.sort((a, b) => Date.parse(b.from) - Date.parse(a.from));
  return days;
}

/** The worst level of a day, or null when it has nothing. */
export function dayLevel(d: HealthDay): Level | null {
  if (d.red) return "red";
  if (d.warn) return "warn";
  return d.ok ? "ok" : null;
}

// ---- jobs ----------------------------------------------------------------

type Cron = { mi: number[]; h: Set<number>; dom: Set<number>; mon: Set<number>; dow: Set<number> };

function expand(spec: string, min: number, max: number): number[] {
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const [range, stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    let lo = min;
    let hi = max;
    if (range !== "*") {
      const [a, b] = range!.split("-").map(Number);
      lo = a!;
      hi = b ?? (stepText ? max : a!);
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

function parseCron(cron: string): Cron {
  const [mi, h, dom, mon, dow] = cron.trim().split(/\s+/) as [string, string, string, string, string];
  return { mi: expand(mi, 0, 59), h: new Set(expand(h, 0, 23)), dom: new Set(expand(dom, 1, 31)), mon: new Set(expand(mon, 1, 12)), dow: new Set(expand(dow, 0, 6)) };
}

/** Scheduled minutes (ms) of `crons` in [fromMs, toMs), sorted. Same matching as schedule.ts cronMatches. */
export function cronSlots(crons: string[], fromMs: number, toMs: number): number[] {
  const parsed = crons.map(parseCron);
  const out: number[] = [];
  for (let h = Math.floor(fromMs / HOUR) * HOUR; h < toMs; h += HOUR) {
    const d = new Date(h);
    for (const c of parsed) {
      if (!c.h.has(d.getUTCHours()) || !c.dom.has(d.getUTCDate()) || !c.mon.has(d.getUTCMonth() + 1) || !c.dow.has(d.getUTCDay())) continue;
      for (const m of c.mi) {
        const t = h + m * MIN;
        if (t >= fromMs && t < toMs) out.push(t);
      }
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
const startOf = (r: RunInfo) => Date.parse(r.startedAt ?? r.createdAt);

/**
 * A job's days from its runs. `fromMs` is where the runs read start to be
 * complete (older runs were not read): days before it say so. Missed slots
 * count from `slotsFromMs` on (the Ticker's first run: the slots of its table
 * did not apply before it dispatched the job).
 */
export function jobHistory(job: JobDef, runs: RunInfo[], fromMs: number | null, nowMs: number, days: string[], slotsFromMs: number | null = null): HealthDay[] {
  const map = emptyDays(days, job.trigger === "push" ? "No deploys" : "No runs");
  const sorted = [...runs].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  // Judged from where the runs read are complete; with every run read, from the first one (the job did not run before).
  const first = sorted.length ? Date.parse(sorted[0]!.createdAt) - 2 * MIN : nowMs;
  const covered = fromMs ?? (job.trigger === "push" ? dayStartMs(days[0]!) : Math.max(dayStartMs(days[0]!), first));
  for (const d of days) if (dayStartMs(addDays(d, 1)) <= covered) map.get(d)!.note = fromMs !== null ? "Older runs not read" : "No runs yet";
  const events: DayEvent[] = [];
  for (const r of sorted) {
    if (r.conclusion && FAILED.has(r.conclusion)) {
      events.push({ id: `run-${r.id}`, name: `Run #${r.runNumber} ${r.conclusion.replace(/_/g, " ")}`, type: "incident", from: r.createdAt, to: r.status === "completed" ? r.updatedAt : null });
    } else if (r.conclusion === "cancelled") {
      events.push({ id: `run-${r.id}`, name: `Run #${r.runNumber} cancelled`, type: "report", from: r.createdAt, to: r.updatedAt });
    }
  }

  if (job.id === "ticker") {
    // Hour by hour: was a Ticker run going at the middle of the hour?
    const spans = sorted.map((r) => [startOf(r), r.status === "completed" ? Date.parse(r.updatedAt) : nowMs] as const);
    for (let h = Math.max(dayStartMs(days[0]!), Math.ceil(covered / HOUR) * HOUR); h + HOUR / 2 <= nowMs; h += HOUR) {
      const mid = h + HOUR / 2;
      tally(map, h, spans.some(([a, b]) => a <= mid && mid <= b) ? "ok" : "red");
    }
    return attachEvents(days.map((d) => map.get(d)!), events);
  }

  for (const r of sorted) {
    const t = Date.parse(r.createdAt);
    if (t < covered) continue;
    const level: Level = r.status !== "completed" ? "ok" : r.conclusion && FAILED.has(r.conclusion) ? "red" : r.conclusion === "cancelled" ? "warn" : "ok";
    tally(map, t, level);
  }

  if (job.trigger === "ticker" || job.trigger === "cron") {
    // Scheduled slots with no run started near them (a run can only stand for one slot).
    const slots = cronSlots(job.crons, Math.max(covered, dayStartMs(days[0]!), slotsFromMs ?? 0), nowMs - SLOT_GRACE_MIN * MIN);
    const used = new Set<number>();
    let j = 0;
    for (let s = 0; s < slots.length; s++) {
      const slot = slots[s]!;
      const until = Math.min(slots[s + 1] ?? Infinity, slot + 6 * HOUR) + 2 * MIN;
      while (j < sorted.length && Date.parse(sorted[j]!.createdAt) < slot - 2 * MIN) j++;
      let k = j;
      while (k < sorted.length && used.has(k)) k++;
      if (k < sorted.length && Date.parse(sorted[k]!.createdAt) < until) {
        used.add(k);
        continue;
      }
      tally(map, slot, "warn");
      events.push({ id: `slot-${job.id}-${slot}`, name: "Scheduled run missed", type: "report", from: new Date(slot).toISOString(), to: null });
    }
  }
  return attachEvents(days.map((d) => map.get(d)!), foldMissed(events));
}

/** Missed slots of one day folded into one event ("3 scheduled runs missed"). */
function foldMissed(events: DayEvent[]): DayEvent[] {
  const out: DayEvent[] = [];
  const byDay = new Map<string, DayEvent[]>();
  for (const e of events) {
    if (!e.id.startsWith("slot-")) {
      out.push(e);
      continue;
    }
    const day = nyDate(Date.parse(e.from));
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  for (const [day, list] of byDay) {
    if (list.length === 1) out.push(list[0]!);
    else out.push({ id: `slots-${day}`, name: `${list.length} scheduled runs missed`, type: "report", from: list[0]!.from, to: list[list.length - 1]!.from, aggregated: true });
  }
  return out;
}

/** Durations (seconds) of the last `n` finished runs, oldest first. */
export function runDurations(runs: RunInfo[], n = 20): number[] {
  return runs
    .filter((r) => r.status === "completed")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(-n)
    .map((r) => Math.max(0, Math.round((Date.parse(r.updatedAt) - startOf(r)) / 1000)));
}

/** Rows per hour of the last 24 hours, oldest first. */
export function hourlyCounts(buckets: HourBucket[], nowMs: number, hours = 24): number[] {
  const end = Math.floor(nowMs / HOUR) * HOUR;
  const byHour = new Map(buckets.map((b) => [b.hourMs, b.n]));
  return Array.from({ length: hours }, (_, i) => byHour.get(end - (hours - 1 - i) * HOUR) ?? 0);
}

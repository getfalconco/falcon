/**
 * Whether each source is on time. The rules are the jobs' own (packages/data-jobs: `deadline` and `alertOverdue` in
 * jobs.ts, `alertFailures` in alerts.ts, the days in calendar.ts); a change there belongs here too. Pure.
 */

export type Job = "events" | "prices" | "options" | "results";
export type Status = "OK" | "Late" | "Broken" | "Not running yet";

/** What falcon.runs says about a job. `days` are the last days it finished, `failed` counts the runs since the last good one. */
export type Runs = { lastOk: Date | null; firstDay: string | null; days: string[]; failed: number; error: string | null };
export type DayRows = { day: string; rows: number };

const DAY = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(day).getUTCDay();

/** The nth weekday of a month like 2026-11, or the last one for 0. */
function nth(month: string, wanted: number, n: number): string {
  const first = `${month}-01`;
  const day = addDays(first, ((wanted - weekday(first) + 7) % 7) + (n - 1) * 7);
  if (n > 0) return day;
  const fifth = nth(month, wanted, 5);
  return fifth.startsWith(month) ? fifth : addDays(fifth, -7);
}

/** A holiday with a fixed date moves from Saturday to Friday and from Sunday to Monday. */
const observed = (day: string) => addDays(day, { 6: -1, 0: 1 }[weekday(day)] ?? 0);

/** Easter by the anonymous Gregorian algorithm, less two days. */
function goodFriday(y: number): string {
  const [a, b, c] = [y % 19, Math.floor(y / 100), y % 100];
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return addDays(`${y}-${String(Math.floor(n / 31)).padStart(2, "0")}-01`, (n % 31) - 2);
}

/** Closed for the exchanges and SEC alike. */
const common = (y: number) => [nth(`${y}-01`, 1, 3), nth(`${y}-02`, 1, 3), nth(`${y}-05`, 1, 0), observed(`${y}-06-19`), observed(`${y}-07-04`), nth(`${y}-09`, 1, 1), nth(`${y}-11`, 4, 4), observed(`${y}-12-25`)];

/** Whether the New York exchanges are open that day. They do not move a New Year's Day that is a Saturday. */
export function isSession(day: string): boolean {
  const y = Number(day.slice(0, 4));
  const newYear = weekday(`${y}-01-01`) === 6 ? "" : observed(`${y}-01-01`);
  return weekday(day) % 6 !== 0 && ![newYear, goodFriday(y), ...common(y)].includes(day);
}

/** Whether SEC takes filings that day: not on federal holidays. */
export function isFilingDay(day: string): boolean {
  const y = Number(day.slice(0, 4));
  return weekday(day) % 6 !== 0 && ![observed(`${y}-01-01`), observed(`${y + 1}-01-01`), nth(`${y}-10`, 1, 2), observed(`${y}-11-11`), ...common(y)].includes(day);
}

const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });

/** The days of the last week whose data should be here by now, oldest first. */
export function dueDays(job: Job, now: Date): string[] {
  const p = Object.fromEntries(NEW_YORK.formatToParts(now).map((x) => [x.type, x.value]));
  const today = `${p.year}-${p.month}-${p.day}`;
  const passed = (day: string, hour: number) => day < today || (day === today && Number(p.hour) >= hour);
  const next = (day: string): string => (isSession(addDays(day, 1)) ? addDays(day, 1) : next(addDays(day, 1)));
  const week = Array.from({ length: 8 }, (_, i) => addDays(today, i - 7));
  if (job === "events") return week.filter((d) => isFilingDay(d) && passed(d, 23));
  if (job === "options") return week.filter((d) => isSession(d) && passed(next(d), 20));
  const priced = week.filter((d) => isSession(d) && passed(addDays(d, 1), 12));
  // The jobs set results no deadline: they come with the prices, and only for the newest session.
  return job === "results" ? priced.slice(-1) : priced;
}

/** The due days without a finished run, from the job's first good one on. */
export const missingDays = (job: Job, runs: Runs, now: Date) => dueDays(job, now).filter((d) => runs.firstDay !== null && d >= runs.firstDay && !runs.days.includes(d));

export function statusOf(job: Job, runs: Runs, now: Date): Status {
  if (runs.failed >= 2 || (runs.failed > 0 && !runs.lastOk)) return "Broken";
  if (!runs.lastOk) return "Not running yet";
  return missingDays(job, runs, now).length > 0 ? "Late" : "OK";
}

/** The rows of the newest day, and the middle of up to 20 days before it. `days` is newest first. */
export function against(days: DayRows[]): { latest: DayRows | null; normal: number | null } {
  const before = days.slice(1, 21).map((d) => d.rows).sort((a, b) => a - b);
  const middle = before.length / 2;
  const normal = before.length === 0 ? null : before.length % 2 ? before[Math.floor(middle)] : (before[middle - 1] + before[middle]) / 2;
  return { latest: days[0] ?? null, normal: normal === null ? null : Math.round(normal) };
}

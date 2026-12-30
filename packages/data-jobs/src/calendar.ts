/**
 * New York dates, NYSE sessions and SEC filing days. The collectors do not export theirs; test/calendar.test.ts
 * checks that both give the same sessions. Pure.
 */

const DAY_MS = 86_400_000;
const utc = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (ymd: string, n: number) => ymdOf(utc(ymd) + n * DAY_MS);
const weekday = (ymd: string) => new Date(utc(ymd)).getUTCDay();

const NY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The New York date and minutes after midnight of an instant. */
export function newYork(ms: number): { date: string; minute: number } {
  const p = Object.fromEntries(NY.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

/** The instant of a New York wall-clock time (minutes after midnight) on a date. */
export function nyInstant(ymd: string, minute: number): number {
  const wall = utc(ymd) + minute * 60_000;
  for (const offsetHours of [4, 5]) {
    const at = wall + offsetHours * 3_600_000;
    const got = newYork(at);
    if (got.date === ymdOf(wall) && got.minute === minute % 1440) return at;
  }
  return wall + 5 * 3_600_000;
}

/** The nth (1..4) or last (-1) weekday of a month. */
function nth(y: number, m: number, wd: number, n: number): string {
  const first = Date.UTC(y, m - 1, 1);
  if (n > 0) return ymdOf(first + (((wd - new Date(first).getUTCDay() + 7) % 7) + (n - 1) * 7) * DAY_MS);
  const last = Date.UTC(y, m, 0);
  return ymdOf(last - ((new Date(last).getUTCDay() - wd + 7) % 7) * DAY_MS);
}

/** Good Friday (Gregorian Easter, anonymous algorithm, less two days). */
function goodFriday(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return addDays(ymdOf(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1)), -2);
}

/** A fixed-date holiday: Saturday moves to Friday, Sunday to Monday. */
function observed(ymd: string): string {
  const w = weekday(ymd);
  return w === 6 ? addDays(ymd, -1) : w === 0 ? addDays(ymd, 1) : ymd;
}

/** Full-day closings no rule gives (the mourning day of 2025-01-09). A new one is added here by hand. */
const SPECIAL = ["2025-01-09"];

const common = (y: number) => [
  nth(y, 1, 1, 3), nth(y, 2, 1, 3), nth(y, 5, 1, -1), observed(`${y}-06-19`), observed(`${y}-07-04`), nth(y, 9, 1, 1), nth(y, 11, 4, 4), observed(`${y}-12-25`),
];

export function isSession(ymd: string): boolean {
  const w = weekday(ymd);
  if (w === 0 || w === 6 || SPECIAL.includes(ymd)) return false;
  const y = Number(ymd.slice(0, 4));
  // A Saturday New Year is not observed on the Friday before (NYSE rule 7.2).
  const newYear = weekday(`${y}-01-01`) === 6 ? "" : observed(`${y}-01-01`);
  return ![newYear, goodFriday(y), ...common(y)].includes(ymd);
}

/** 13:00 closes: July 3, the day after Thanksgiving and December 24, when they are sessions. */
export function isEarlyClose(ymd: string): boolean {
  const y = Number(ymd.slice(0, 4));
  return isSession(ymd) && [`${y}-07-03`, `${y}-12-24`, addDays(nth(y, 11, 4, 4), 1)].includes(ymd);
}

/** NYSE sessions in [from, to], oldest first. */
export function sessions(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (isSession(d)) out.push(d);
  return out;
}

export function prevSession(ymd: string): string {
  let d = addDays(ymd, -1);
  while (!isSession(d)) d = addDays(d, -1);
  return d;
}

export function sessionOnOrAfter(ymd: string): string {
  let d = ymd;
  while (!isSession(d)) d = addDays(d, 1);
  return d;
}

/** The first session of the week that a day is in: Monday, or Tuesday after a holiday. */
export const firstOfWeek = (ymd: string): string => sessionOnOrAfter(addDays(ymd, -((weekday(ymd) + 6) % 7)));

/** The nth session after a session. */
export function sessionsAfter(ymd: string, n: number): string {
  let d = ymd;
  for (let i = 0; i < n; i++) d = sessionOnOrAfter(addDays(d, 1));
  return d;
}

export const closeMinute = (ymd: string) => (isEarlyClose(ymd) ? 13 : 16) * 60;
export const OPEN_MINUTE = 9 * 60 + 30;
/** The daily option snapshot: 15 minutes before the close. */
export const snapshotMinute = (ymd: string) => closeMinute(ymd) - 15;

/** The latest session that has closed at `ms`. */
export function lastClosedSession(ms: number): string {
  const { date, minute } = newYork(ms);
  return isSession(date) && minute >= closeMinute(date) ? date : prevSession(date);
}

/** The session whose close first shows news made public at `ms`. */
export function reactionSession(ms: number): string {
  const { date, minute } = newYork(ms);
  return isSession(date) && minute < closeMinute(date) ? date : sessionOnOrAfter(addDays(date, 1));
}

export type EarningsTime = "before_open" | "during" | "after_close" | "unknown";

/** The session an earnings release moves; null when its time of day is not known. */
export function earningsReaction(date: string, time: EarningsTime): string | null {
  if (time === "unknown") return null;
  return time === "after_close" ? sessionOnOrAfter(addDays(date, 1)) : sessionOnOrAfter(date);
}

/** Weekdays on which SEC was closed by a special order: no index and no filing of anybody. */
const SEC_CLOSED = ["2026-12-24"];

/** Whether SEC accepts filings that day: weekdays but federal holidays (Good Friday is not one; Columbus and Veterans Day are). */
export function isFilingDay(ymd: string): boolean {
  const w = weekday(ymd);
  if (w === 0 || w === 6 || SEC_CLOSED.includes(ymd)) return false;
  const y = Number(ymd.slice(0, 4));
  const federal = [observed(`${y}-01-01`), observed(`${y + 1}-01-01`), nth(y, 10, 1, 2), observed(`${y}-11-11`), ...common(y)];
  return !federal.includes(ymd);
}

/** SEC takes filings from 06:00 to 22:00 New York. One more run after 22:00 picks up the last ones. */
export function filingsOpen(ms: number): boolean {
  const { date, minute } = newYork(ms);
  return isFilingDay(date) && minute >= 6 * 60 && minute < 22 * 60 + 15;
}

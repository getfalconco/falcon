/** When the US stock market is open: trading days, holidays, early closes and daylight saving. */

/** Whole days the New York exchanges are closed. */
const HOLIDAYS: Record<string, string[]> = {
  "2026": ["01-01", "01-19", "02-16", "04-03", "05-25", "06-19", "07-03", "09-07", "11-26", "12-25"],
  "2027": ["01-01", "01-18", "02-15", "03-26", "05-31", "06-18", "07-05", "09-06", "11-25", "12-24"],
};

/** Days they open at 9:30 as usual, and close at 13:00. */
const EARLY_CLOSES = ["2026-11-27", "2026-12-24", "2027-11-26"];

/** Every trading day from first to last, both included, like 2026-11-17. */
export function tradingDays(first: string, last: string): string[] {
  const days: string[] = [];
  for (const d = new Date(first); d.toISOString().slice(0, 10) <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const holidays = HOLIDAYS[date.slice(0, 4)];
    if (!holidays) throw new Error(`No market holidays listed for ${date.slice(0, 4)}`);
    if (d.getUTCDay() % 6 !== 0 && !holidays.includes(date.slice(5))) days.push(date);
  }
  return days;
}

/** The trading day so many trading days later, or null when it lies beyond the listed holidays. */
export function tradingDayAfter(date: string, days: number): string | null {
  const listed = Object.keys(HOLIDAYS).at(-1)!;
  return tradingDays(date, `${listed}-12-31`)[days] ?? null;
}

const HOUR = 3_600_000;
const NEW_YORK_HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });

/** The instant of that day's 9:30 open in New York: 14:30 UTC, or 13:30 in summer time. */
export function openAt(date: string): number {
  const winter = Date.parse(`${date}T14:30:00Z`);
  return winter - (Number(NEW_YORK_HOUR.format(winter)) - 9) * HOUR;
}

/** A moment of the trading day: its time in New York, like 13:30, and the UTC instant. */
export type Moment = { time: string; at: number };

/** The open, every full hour after it, and the close at 16:00, or at 13:00 on an early close. */
export function sessionOf(date: string): Moment[] {
  const open = openAt(date);
  const hours = EARLY_CLOSES.includes(date) ? 3.5 : 6.5;
  const moments: Moment[] = [];
  for (let passed = 0; passed < hours; passed++) moments.push({ time: `${String(9 + passed).padStart(2, "0")}:30`, at: open + passed * HOUR });
  return [...moments, { time: `${9.5 + hours}:00`, at: open + hours * HOUR }];
}

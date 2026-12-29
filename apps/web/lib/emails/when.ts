/** When a Saturday letter is due. By the clock of a time zone, so that summer time and zones with half hours need nothing of their own. */
import { isZone } from "./kinds";

const DAY = 86_400_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

/** The day and the hour on the clocks there. A zone that is not known counts as UTC. */
export function localTime(zone: string, now: number): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: isZone(zone) ? zone : "UTC", dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).formatToParts(now);
  const of = (type: string) => parts.find((p) => p.type === type)!.value;
  return { day: `${of("year")}-${of("month")}-${of("day")}`, hour: Number(of("hour")) };
}

/** From 8:00. Once it is evening it is no morning letter any more, and that week has none. */
const HOURS = [8, 20];

/** The Saturday whose letter is due now, or null. `last`: the Saturday of the one before. */
export function letterDue(zone: string, now: number, last: string | null): string | null {
  const { day, hour } = localTime(zone, now);
  return new Date(day).getUTCDay() === 6 && hour >= HOURS[0] && hour < HOURS[1] && (last === null || day > last) ? day : null;
}

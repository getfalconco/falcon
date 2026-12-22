/**
 * Kestrel's clock: New York wall time and the NYSE session calendar. Pure.
 *
 * The holiday calendar and the New York offset come from the engine's shared
 * date helpers (packages/engine/src/study/abnormal.ts, edgar-time.ts); the
 * clock and the bar-availability rule are Kestrel's own.
 */

import { nyOffsetMs } from "../../../../packages/engine/src/edgar-time.ts";
import { addDays, isNyseSession, nyInstantMs } from "../../../../packages/engine/src/study/abnormal.ts";

export { addDays, isNyseSession, nyInstantMs };

/** New York wall-clock date, minutes after midnight and weekday (0 Sunday) of an instant. */
export function nyClock(ms: number): { ymd: string; minutes: number; weekday: number } {
  const wall = new Date(ms + nyOffsetMs(ms));
  return { ymd: wall.toISOString().slice(0, 10), minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes(), weekday: wall.getUTCDay() };
}

/** The New York date of an instant. */
export function nyDay(ms: number): string {
  return nyClock(ms).ymd;
}

/** A session's daily bar is readable from 18:00 New York that day (the close plus the prices job). */
export const BAR_READY_MINUTES = 18 * 60;

/** The newest date whose bar may be read at an instant (not necessarily a session). */
export function lastReadableBarDate(nowMs: number): string {
  const { ymd, minutes } = nyClock(nowMs);
  return minutes >= BAR_READY_MINUTES ? ymd : addDays(ymd, -1);
}

/** The last session whose bar is readable at an instant. */
export function lastReadableSession(nowMs: number): string {
  let d = lastReadableBarDate(nowMs);
  while (!isNyseSession(d)) d = addDays(d, -1);
  return d;
}

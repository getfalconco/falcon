/**
 * Which version of the Today brief applies at an instant, from the US market's
 * state (never the reader's clock): the NYSE calendar of
 * packages/engine/src/study/abnormal.ts (full-day holidays, the listed
 * unscheduled closures, 13:00 early closes), the same one the market chip and
 * the options job use.
 *
 *   premarket   a session day before 9:30 ET: overnight stories + today's calendar
 *   open        9:30 ET to the close (13:00 on a half day): live market line,
 *               stories so far, the rest of today's calendar
 *   afterclose  a session day after the close: the day's recap + the next session
 *   weekend     Saturday and Sunday: the week's recap + next week's calendar
 *   holiday     a weekday without a session: as the weekend
 *
 * `key` changes exactly when the version changes (a weekend is one version
 * from Friday's midnight to Monday's), so the brief is regenerated on each
 * market state change.
 *
 * Pure: the instant is a parameter.
 */

import { addDays, isNyseEarlyClose, isNyseSession, sessionCloseMs, sessionOpenMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { nyOffsetMs } from "../../../../packages/engine/src/edgar-time.ts";

export const EDITIONS = ["premarket", "open", "afterclose", "weekend", "holiday"] as const;
export type Edition = (typeof EDITIONS)[number];

export const EDITION_LABEL: Record<Edition, string> = {
  premarket: "Pre-market",
  open: "Market open",
  afterclose: "After the close",
  weekend: "Weekend",
  holiday: "Market holiday",
};

export type EditionInfo = {
  edition: Edition;
  label: string;
  /** Changes when the version changes: "open:2026-12-10", "weekend:2026-12-14" (keyed by the next session). */
  key: string;
  /** New York date of the instant. */
  today: string;
  /** The session the market line describes: today for premarket (its previous close is shown), open and afterclose; the last one before today otherwise. */
  session: string;
  /** The last session before today (premarket, open and afterclose) or before `session` (weekend, holiday). */
  prevSession: string;
  /** The first session after today (today itself before the close). */
  nextSession: string;
  /** Today closes at 13:00. */
  earlyClose: boolean;
  /** Stories whose event is at or after this instant are this version's news (the previous close; a week back on weekends and holidays). */
  storiesFromMs: number;
  /** The calendar this version looks ahead to, New York dates inclusive; events before `calendarAfterMs` are left out (the rest of today). */
  calendarFrom: string;
  calendarTo: string;
  calendarAfterMs: number;
  /** The calendar section's heading. */
  nextHeading: string;
};

/** New York date of an instant. Pure. */
export function nyDateOf(ms: number): string {
  return new Date(ms + nyOffsetMs(ms)).toISOString().slice(0, 10);
}

function sessionBefore(ymd: string): string {
  let d = addDays(ymd, -1);
  while (!isNyseSession(d)) d = addDays(d, -1);
  return d;
}

function sessionOnOrAfter(ymd: string): string {
  let d = ymd;
  while (!isNyseSession(d)) d = addDays(d, 1);
  return d;
}

const dow = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();

/** The Monday of a date's week. Pure. */
export function mondayOf(ymd: string): string {
  const w = dow(ymd);
  return addDays(ymd, w === 0 ? -6 : 1 - w);
}

/** The edition at an instant. Pure. */
export function resolveEdition(nowMs: number): EditionInfo {
  const today = nyDateOf(nowMs);
  if (isNyseSession(today)) {
    const prevSession = sessionBefore(today);
    const openMs = sessionOpenMs(today);
    const closeMs = sessionCloseMs(today);
    const earlyClose = isNyseEarlyClose(today);
    const storiesFromMs = sessionCloseMs(prevSession);
    if (nowMs < openMs) {
      return { edition: "premarket", label: EDITION_LABEL.premarket, key: `premarket:${today}`, today, session: today, prevSession, nextSession: today, earlyClose, storiesFromMs, calendarFrom: today, calendarTo: today, calendarAfterMs: nowMs, nextHeading: "Today" };
    }
    if (nowMs < closeMs) {
      return { edition: "open", label: EDITION_LABEL.open, key: `open:${today}`, today, session: today, prevSession, nextSession: today, earlyClose, storiesFromMs, calendarFrom: today, calendarTo: today, calendarAfterMs: nowMs, nextHeading: "Rest of today" };
    }
    const next = sessionOnOrAfter(addDays(today, 1));
    return {
      edition: "afterclose",
      label: EDITION_LABEL.afterclose,
      key: `afterclose:${today}`,
      today,
      session: today,
      prevSession,
      nextSession: next,
      earlyClose,
      storiesFromMs,
      calendarFrom: next,
      calendarTo: next,
      calendarAfterMs: nowMs,
      nextHeading: next === addDays(today, 1) ? "Tomorrow" : `Next session, ${weekday(next)}`,
    };
  }
  // Weekend or holiday: the week's recap and the calendar to the end of the next session's week.
  const w = dow(today);
  const edition: Edition = w === 0 || w === 6 ? "weekend" : "holiday";
  const session = sessionBefore(today);
  const next = sessionOnOrAfter(today);
  const weekStart = sessionOnOrAfter(mondayOf(session));
  const prevSession = sessionBefore(weekStart);
  const nextFriday = addDays(mondayOf(next), 4);
  return {
    edition,
    label: EDITION_LABEL[edition],
    key: `${edition}:${next}`,
    today,
    session,
    prevSession,
    nextSession: next,
    earlyClose: false,
    storiesFromMs: sessionCloseMs(prevSession),
    calendarFrom: next,
    calendarTo: nextFriday < next ? next : nextFriday,
    calendarAfterMs: nowMs,
    nextHeading: mondayOf(next) === mondayOf(today) ? "Rest of the week" : "Next week",
  };
}

/** The first regular open after an instant. Pure. */
export function firstOpenAfter(ms: number): number {
  let d = nyDateOf(ms);
  for (;;) {
    if (isNyseSession(d) && sessionOpenMs(d) > ms) return sessionOpenMs(d);
    d = addDays(d, 1);
  }
}

/** Whether a regular session has opened after the event and by nowMs. Pure. */
export function tradedSince(eventMs: number, nowMs: number): boolean {
  return firstOpenAfter(eventMs) <= nowMs;
}

/** The last session whose close is at or before an instant: the reference close of news at that instant. Pure. */
export function lastCloseBefore(ms: number): string {
  let d = nyDateOf(ms);
  for (;;) {
    if (isNyseSession(d) && sessionCloseMs(d) <= ms) return d;
    d = addDays(d, -1);
  }
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** "Monday". Pure. */
export function weekday(ymd: string): string {
  return WEEKDAY[dow(ymd)]!;
}

const ET_TIME = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
/** "1:05 PM ET". Pure. */
export function etClock(ms: number): string {
  return `${ET_TIME.format(new Date(ms))} ET`;
}

/** "yesterday's close", "Friday's close". Pure. */
export function closeName(session: string, today: string): string {
  return session === addDays(today, -1) ? "yesterday's close" : `${weekday(session)}'s close`;
}

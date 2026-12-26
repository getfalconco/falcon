/**
 * The market calendar's event shape: one normalized event per earnings
 * release, macro release, lock-up expiry, FDA decision date, dividend, index
 * change or options expiration.
 *
 * Dates are New York calendar dates (YYYY-MM-DD). A timed event (BLS 8:30,
 * the FOMC statement, an earnings call before the open) also has its instant
 * as UTC ISO; an all-day event has `start` = `end` = its date.
 *
 * Pure: no fs, no network, no clock.
 */

import { nyInstantMs } from "../../shared/abnormal.ts";

export const CALENDAR_TYPES = ["earnings", "macro", "lockup", "fda", "dividend", "index", "opex"] as const;
export type CalendarType = (typeof CALENDAR_TYPES)[number];
/** confirmed: an official schedule or a company-confirmed date; estimated: an algorithm's date; company-disclosed: a date only the company's own filing gives (PDUFA). */
export type EventStatus = "confirmed" | "estimated" | "company-disclosed";

export type MarketEvent = {
  /** Stable across refreshes: type, ticker, date and a key. */
  id: string;
  type: CalendarType;
  ticker: string | null;
  title: string;
  /** New York date. */
  date: string;
  /** ISO instant (UTC) when timed, else the date. */
  start: string;
  /** ISO instant when timed (start + duration), else the date. */
  end: string;
  allDay: boolean;
  /** "BMO", "AMC", "8:30 AM ET", "2:00 PM ET"; null when the source gives no time. */
  timeLabel: string | null;
  details: Record<string, unknown>;
  source: string;
  sourceUrl: string | null;
  status: EventStatus;
};

/** "8:30 AM ET" for minutes after New York midnight. Pure. */
export function etLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} ET`;
}

type Base = Omit<MarketEvent, "start" | "end" | "allDay">;

/** An all-day event. Pure. */
export function allDayEvent(e: Base): MarketEvent {
  return { ...e, start: e.date, end: e.date, allDay: true };
}

/** A timed event at a New York wall-clock time, lasting `durationMin`. Pure. */
export function timedEvent(e: Base, minutes: number, durationMin = 30): MarketEvent {
  const ms = nyInstantMs(e.date, minutes);
  return { ...e, start: new Date(ms).toISOString(), end: new Date(ms + durationMin * 60_000).toISOString(), allDay: false };
}

/** A lower-case slug for ids. Pure. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const TYPE_ORDER = new Map<CalendarType, number>(CALENDAR_TYPES.map((t, i) => [t, i]));

/** Date, then timed before all-day by instant, then type order, then ticker. Pure. */
export function compareEvents(a: MarketEvent, b: MarketEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.allDay !== b.allDay) return a.allDay ? 1 : -1;
  if (!a.allDay && a.start !== b.start) return a.start < b.start ? -1 : 1;
  const t = (TYPE_ORDER.get(a.type) ?? 0) - (TYPE_ORDER.get(b.type) ?? 0);
  if (t) return t;
  return (a.ticker ?? "").localeCompare(b.ticker ?? "") || a.id.localeCompare(b.id);
}

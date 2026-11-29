/**
 * The market calendar's event shape (GET /api/calendar, apps/web/lib/calendar):
 * one normalized event per earnings release, macro release, lock-up expiry,
 * FDA decision date, dividend, index change or options expiration, and the
 * public.calendar_events row it is stored as (migration
 * apps/web/supabase/migrations/20261203_calendar_events.sql, refreshed by
 * cli/calendar-refresh.ts in GitHub Actions).
 *
 * Dates are New York calendar dates (YYYY-MM-DD). A timed event (BLS 8:30,
 * the FOMC statement, an earnings call before the open) also has its instant
 * as UTC ISO; an all-day event has `start` = `end` = its date.
 *
 * Pure: no fs, no network, no clock.
 */

import { nyInstantMs } from "../study/abnormal.ts";

export const CALENDAR_TYPES = ["earnings", "macro", "lockup", "fda", "dividend", "index", "opex"] as const;
export type CalendarType = (typeof CALENDAR_TYPES)[number];
/** Types refreshed into public.calendar_events (opex is computed on the fly). */
export const STORED_TYPES = ["earnings", "macro", "lockup", "fda", "dividend", "index"] as const satisfies readonly CalendarType[];
export type StoredType = (typeof STORED_TYPES)[number];

/** confirmed: an official schedule or a company-confirmed date; estimated: an algorithm's date; company-disclosed: a date only the company's own filing gives (PDUFA). */
export type EventStatus = "confirmed" | "estimated" | "company-disclosed";

/** The colour keys of the UI's event calendar (components/ui/shadcn-studio-event-calendar-01.tsx CalendarEvent.color). */
export type CalendarColor = "family" | "business" | "personal" | "holiday" | "etc";

/** The proposed colour per type: the calendar component has five keys for seven types, so the low-impact three share "etc". */
export const TYPE_COLOR: Record<CalendarType, CalendarColor> = {
  earnings: "business",
  macro: "holiday",
  lockup: "personal",
  fda: "family",
  dividend: "etc",
  index: "etc",
  opex: "etc",
};

/** Plain words per type, for legends and filters. */
export const TYPE_LABEL: Record<CalendarType, string> = {
  earnings: "Earnings",
  macro: "Macro",
  lockup: "Lock-up expiry",
  fda: "FDA decision",
  dividend: "Dividend",
  index: "Index change",
  opex: "Options expiration",
};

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
  color: CalendarColor;
};

/** "8:30 AM ET" for minutes after New York midnight. Pure. */
export function etLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} ET`;
}

type Base = Omit<MarketEvent, "start" | "end" | "allDay" | "color">;

/** An all-day event. Pure. */
export function allDayEvent(e: Base): MarketEvent {
  return { ...e, start: e.date, end: e.date, allDay: true, color: TYPE_COLOR[e.type] };
}

/** A timed event at a New York wall-clock time, lasting `durationMin`. Pure. */
export function timedEvent(e: Base, minutes: number, durationMin = 30): MarketEvent {
  const ms = nyInstantMs(e.date, minutes);
  return { ...e, start: new Date(ms).toISOString(), end: new Date(ms + durationMin * 60_000).toISOString(), allDay: false, color: TYPE_COLOR[e.type] };
}

/** A lower-case slug for ids. Pure. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/* ------------------------------------------------------------------ the stored row */

/** public.calendar_events as code reads and writes it. */
export type CalendarEventRow = {
  id: string;
  type: StoredType;
  ticker: string | null;
  event_date: string;
  /** The instant of a timed event; null for all-day. */
  starts_at: string | null;
  ends_at: string | null;
  time_label: string | null;
  title: string;
  details: Record<string, unknown>;
  status: EventStatus;
  source: string;
  source_url: string | null;
  /** The filing accession, news id or release the event was read from. */
  source_key: string | null;
};

/** The row of an event (opex is never stored). Pure. */
export function rowOfEvent(e: MarketEvent): CalendarEventRow {
  if (e.type === "opex") throw new Error("opex events are computed, not stored");
  return {
    id: e.id,
    type: e.type,
    ticker: e.ticker,
    event_date: e.date,
    starts_at: e.allDay ? null : e.start,
    ends_at: e.allDay ? null : e.end,
    time_label: e.timeLabel,
    title: e.title,
    details: e.details,
    status: e.status,
    source: e.source,
    source_url: e.sourceUrl,
    source_key: typeof e.details.sourceKey === "string" ? e.details.sourceKey : null,
  };
}

/** The event of a stored row. Pure. */
export function eventOfRow(r: CalendarEventRow): MarketEvent {
  const date = String(r.event_date).slice(0, 10);
  const timed = !!r.starts_at;
  return {
    id: r.id,
    type: r.type,
    ticker: r.ticker,
    title: r.title,
    date,
    start: timed ? new Date(r.starts_at!).toISOString() : date,
    end: timed ? new Date(r.ends_at ?? r.starts_at!).toISOString() : date,
    allDay: !timed,
    timeLabel: r.time_label,
    details: r.details ?? {},
    source: r.source,
    sourceUrl: r.source_url,
    status: r.status,
    color: TYPE_COLOR[r.type],
  };
}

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

/**
 * The market calendar for the browser: GET /api/calendar's response type and
 * the mapping onto the event calendar component's CalendarEvent
 * (components/ui/shadcn-studio-event-calendar-01.tsx). Pure; safe in the
 * browser.
 *
 *   const res: CalendarResponse = await (await fetch(calendarUrl({ from, to, tickers }))).json();
 *   const events = res.events.map(toCalendarEvent);
 */

import { CALENDAR_TYPES, TYPE_COLOR, TYPE_LABEL, type CalendarColor, type CalendarType, type MarketEvent } from "../../../../packages/engine/src/calendar/events.ts";

export { CALENDAR_TYPES, TYPE_COLOR, TYPE_LABEL };
export type { CalendarColor, CalendarType, MarketEvent };

export type CalendarResponse = {
  from: string;
  to: string;
  types: CalendarType[];
  /** "default": earnings and dividends for the S&P 500 plus `tickers` (FDA for every company); "all": every company. */
  scope: "default" | "all";
  tickers: string[];
  events: MarketEvent[];
  counts: Partial<Record<CalendarType, number>>;
  /** Plain-language notes: a source that did not answer, a type read on the fly. */
  notes: string[];
  fetchedAt: string;
};

/** The component's event shape (kept here so the mapping does not depend on the component file). */
export type UiCalendarEvent = {
  id: string;
  title: string;
  description?: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  color?: CalendarColor;
  location?: string;
};

/** The URL of GET /api/calendar. Tickers are sorted and deduplicated, so the CDN caches one copy per set. Pure. */
export function calendarUrl(p: { from: string; to: string; types?: readonly CalendarType[]; tickers?: readonly string[]; weeklies?: boolean; scope?: "all" }): string {
  const q = new URLSearchParams({ from: p.from, to: p.to });
  if (p.types?.length && p.types.length < CALENDAR_TYPES.length) q.set("types", [...p.types].sort().join(","));
  const t = [...new Set((p.tickers ?? []).map((x) => x.trim().toUpperCase()).filter(Boolean))].sort();
  if (t.length) q.set("tickers", t.join(","));
  if (p.weeklies) q.set("weeklies", "1");
  if (p.scope === "all") q.set("scope", "all");
  return `/api/calendar?${q.toString()}`;
}

const localDay = (ymd: string, h = 0, m = 0, s = 0) => {
  const [y, mo, d] = ymd.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, h, m, s);
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? `${Math.round(v * 100)}%` : null);

/** One or two lines about an event for the component's description. Pure. */
export function describeEvent(e: MarketEvent): string {
  const d = e.details;
  const parts: string[] = [];
  if (e.timeLabel) parts.push(e.timeLabel);
  switch (e.type) {
    case "earnings": {
      const em = d.expectedMove as { text?: string; range50Text?: string } | undefined;
      if (em?.text) parts.push(`Falcon expected move ${em.text}${em.range50Text ? ` (likely range ${em.range50Text})` : ""}`);
      if (d.disputed) parts.push("Sources disagree on the date");
      break;
    }
    case "dividend":
      parts.push(`${str(d.amountText) ?? ""} per share`.trim());
      if (str(d.recordDate)) parts.push(`record ${d.recordDate}`);
      if (str(d.payDate)) parts.push(`paid ${d.payDate}`);
      break;
    case "lockup":
      if (str(d.sharesText)) parts.push(`${d.sharesText} locked up`);
      if (Array.isArray(d.pcts) && d.pcts.length) parts.push(`up to ${(d.pcts as number[]).join("% or ")}% of locked shares, by holder group`);
      if (str(d.prospectusDate)) parts.push(`${d.days} days after the ${d.prospectusDate} prospectus`);
      break;
    case "fda":
      if (str(d.drug)) parts.push(String(d.drug));
      parts.push("Company-disclosed date");
      break;
    case "index":
      if (str(d.replaces)) parts.push(`replaces ${d.replaces}`);
      if (str(d.replacedBy)) parts.push(`replaced by ${d.replacedBy}`);
      break;
    case "macro":
      if (d.summaryOfEconomicProjections === true) parts.push("With the Summary of Economic Projections");
      break;
    case "opex":
      for (const n of Array.isArray(d.notes) ? (d.notes as string[]) : []) parts.push(n);
      break;
  }
  if (e.status === "estimated") parts.push("Estimated date");
  return [parts.filter(Boolean).join(". "), e.source].filter(Boolean).join("\n");
}

/** A calendar event as the component takes it: all-day events on the local calendar day of their New York date. Pure. */
export function toCalendarEvent(e: MarketEvent): UiCalendarEvent {
  const start = e.allDay ? localDay(e.date) : new Date(e.start);
  const end = e.allDay ? localDay(e.date, 23, 59, 59) : new Date(e.end);
  return { id: e.id, title: e.title, description: describeEvent(e), start, end, allDay: e.allDay, color: e.color, location: e.ticker ?? undefined };
}

/** The expected move of an earnings event, when Falcon's card shows one. Pure. */
export function expectedMoveText(e: MarketEvent): string | null {
  if (e.type !== "earnings") return null;
  const em = e.details.expectedMove as { expected?: number } | undefined;
  return pct(em?.expected);
}

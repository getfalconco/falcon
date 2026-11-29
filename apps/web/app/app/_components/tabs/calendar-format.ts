import { describeEvent, type MarketEvent } from "@/lib/calendar/client";
import type { CalendarEvent } from "@/components/ui/shadcn-studio-event-calendar-01";
import { layerColor } from "./calendar-layers";

/**
 * Feed events as the Calendar page draws them: a short title for the grid
 * ("MRVL earnings AMC", "FOMC decision", "PEP ex-div $1.48"), the layer's
 * color. Timed events sit at their instant in the viewer's time zone (as the
 * week view's zone label, today and the current-time line do); the detail
 * card gives both the ET label and the local time. All-day events sit on
 * their New York date. Pure.
 */

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

const MACRO_SHORT: Record<string, string> = { fomc: "FOMC decision", cpi: "CPI", jobs: "Jobs report" };

/** "S&P SmallCap 600" -> "S&P 600". */
const shortIndex = (name: string) => name.replace(/\b(SmallCap|MidCap|LargeCap)\s+/i, "");

/** The grid title of an event: short and scannable; the detail card has the rest. Pure. */
export function shortTitle(e: MarketEvent): string {
  const d = e.details;
  const t = e.ticker ?? "";
  switch (e.type) {
    case "earnings":
      return `${t} earnings${e.timeLabel ? ` ${e.timeLabel}` : ""}`;
    case "macro":
      return MACRO_SHORT[str(d.release) ?? ""] ?? e.title;
    case "lockup":
      return `${t} lock-up`;
    case "fda":
      return `${t} FDA decision`;
    case "dividend":
      return `${t} ex-div${str(d.amountText) ? ` ${d.amountText}` : ""}`;
    case "index": {
      const idx = str(d.index);
      if (!idx) return e.title;
      return `${t} ${d.action === "remove" ? "leaves" : "joins"} ${shortIndex(idx)}`;
    }
    case "opex":
      return str(d.kind) ? `Opex (${d.kind})` : "Opex";
  }
  return e.title;
}

const LOCAL_TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const NY_TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

/** "4:30 PM" in the viewer's time zone for a timed event, or null when that reads the same as New York time. */
export function localTimeText(e: MarketEvent): string | null {
  if (e.allDay) return null;
  const at = new Date(e.start);
  if (Number.isNaN(at.getTime())) return null;
  const local = LOCAL_TIME.format(at);
  return local === NY_TIME.format(at) ? null : local;
}

const localDay = (ymd: string, h = 0, m = 0, s = 0) => {
  const [y, mo, d] = ymd.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, h, m, s);
};

/** Order in a month cell: market-wide events first, then the rarer company ones, earnings and dividends last. */
const TYPE_RANK: Record<MarketEvent["type"], number> = { macro: 0, opex: 1, fda: 2, lockup: 3, index: 4, earnings: 5, dividend: 6 };

/** A feed event as the grid takes it; `mine` (the member's tickers) come first within their type. Pure. */
export function toGridEvent(e: MarketEvent, mine?: ReadonlySet<string>): CalendarEvent {
  const start = e.allDay ? localDay(e.date) : new Date(e.start);
  const end = e.allDay ? localDay(e.date, 23, 59, 59) : new Date(e.end);
  const order = TYPE_RANK[e.type] * 2 + (e.ticker && mine?.has(e.ticker) ? 0 : 1);
  return { id: e.id, title: shortTitle(e), start, end, allDay: e.allDay, color: layerColor(e.type), location: e.ticker ?? undefined, type: e.type, order };
}

export const STATUS_TEXT: Record<MarketEvent["status"], string> = {
  confirmed: "Confirmed date",
  estimated: "Estimated date",
  "company-disclosed": "Date disclosed by the company",
};

/**
 * describeEvent's details as separate lines, without what the card shows on
 * its own (time, status, source, the expected move). Pure.
 */
export function detailLines(e: MarketEvent): string[] {
  const text = describeEvent({ ...e, timeLabel: null, status: "confirmed", source: "", details: { ...e.details, expectedMove: undefined } });
  return text
    .split(/\.\s+|\n/)
    .map((s) => s.trim().replace(/\.$/, ""))
    .filter((s) => s && s !== "Company-disclosed date")
    .map((s) => s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y: string, m: string, d: string) => `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type ExpectedMove = { expected: string; likely: string | null; market: string | null; asOf: string | null };

/** The earnings card's expected move, when the event has one. Pure. */
export function expectedMove(e: MarketEvent): ExpectedMove | null {
  if (e.type !== "earnings") return null;
  const em = e.details.expectedMove as { text?: unknown; range50Text?: unknown; optionsImpliedText?: unknown; optionsAsOf?: unknown } | undefined;
  const text = str(em?.text);
  if (!text) return null;
  return {
    expected: text.startsWith("<") ? text : `~${text}`,
    likely: str(em?.range50Text),
    market: str(em?.optionsImpliedText),
    asOf: str(em?.optionsAsOf),
  };
}

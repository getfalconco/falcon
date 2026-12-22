/**
 * The market calendar's answer (lib/calendar/server.ts loadCalendar), read by
 * Meet Falcon, the morning notes and the Daily summary. Pure types.
 */

import type { CalendarType, MarketEvent } from "../../../../packages/engine/src/calendar/events.ts";

export type { CalendarType, MarketEvent };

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

/**
 * Earnings releases as calendar events, from the reconciled Yahoo + Nasdaq
 * calendar (options/earnings-calendar.ts): public.earnings_calendar rows (the
 * daily options job, about two weeks ahead) or the calendar refresh's wider
 * window (cli/calendar-refresh.ts, stored as type "earnings" in
 * public.calendar_events). Confirmed or estimated as the reconciliation says;
 * a disputed date stays "estimated" with `disputed` in its details. Falcon's
 * expected move is added by the website (apps/web/lib/calendar/server.ts)
 * only where the ticker page's earnings card itself would show.
 *
 * Pure: no fs, no network, no clock.
 */

import type { EarningsTime } from "../options/earnings-straddle.ts";
import { allDayEvent, type MarketEvent } from "./events.ts";

export const EARNINGS_SOURCE = "Yahoo Finance and Nasdaq earnings calendars, reconciled";

export const TIME_LABEL: Record<EarningsTime, string | null> = { before_open: "BMO", after_close: "AMC", during: "During market hours", unknown: null };
const TIME_WORDS: Record<EarningsTime, string> = { before_open: "before the open", after_close: "after the close", during: "during market hours", unknown: "time not confirmed" };

export type EarningsLike = { ticker: string; date: string; time: EarningsTime; status: "confirmed" | "estimated"; conflict: boolean; source: string };

/** The event of a reconciled release. Pure. */
export function earningsEvent(e: EarningsLike, from: "earnings_calendar" | "calendar_events" | "live"): MarketEvent {
  const label = TIME_LABEL[e.time];
  return allDayEvent({
    id: `earnings:${e.ticker}:${e.date}`,
    type: "earnings",
    ticker: e.ticker,
    title: label ? `${e.ticker} earnings (${label})` : `${e.ticker} earnings`,
    date: e.date,
    timeLabel: label,
    details: {
      time: e.time,
      when: TIME_WORDS[e.time],
      dateFrom: e.source,
      ...(e.conflict ? { disputed: true, note: "Sources disagree on this date or its time" } : {}),
      store: from,
    },
    source: EARNINGS_SOURCE,
    sourceUrl: `https://www.nasdaq.com/market-activity/stocks/${e.ticker.toLowerCase().replace(/-/g, ".")}/earnings`,
    status: e.status === "confirmed" && !e.conflict ? "confirmed" : "estimated",
  });
}

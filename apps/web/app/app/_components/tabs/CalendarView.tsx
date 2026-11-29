"use client";

import type { ReactNode } from "react";
import EventCalendar01, { type CalendarEvent } from "@/components/ui/shadcn-studio-event-calendar-01";

export type { CalendarEvent };

/**
 * Calendar (Main workspace rail): the body under the "Calendar" header that
 * Workspace.tsx draws in the ticker page's style (title top left, no rule,
 * no close button). The event calendar fills the card and scrolls inside it.
 *
 * No data yet: `events` is the seam for the calendar feed (earnings, macro,
 * lock-ups and the like, from GET /api/calendar once it lands) and `filters`
 * the slot for its type filters, shown next to the view menu. There is no
 * event creation, so "New event" stays hidden.
 */
export function CalendarView({ events = NO_EVENTS, filters }: { events?: CalendarEvent[]; filters?: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col px-4 pb-4">
      <EventCalendar01 events={events} toolbar={filters} />
    </div>
  );
}

const NO_EVENTS: CalendarEvent[] = [];

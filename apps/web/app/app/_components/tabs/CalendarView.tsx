"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import EventCalendar01, { type CalendarEvent, type CalendarView as CalendarMode } from "@/components/ui/shadcn-studio-event-calendar-01";
import { useWorkspace } from "../context";
import { CalendarSidebar } from "./CalendarSidebar";
import { layerColor, useCalendarTypes } from "./calendar-layers";

export type { CalendarEvent };

/** Below this width the left panel hides and the calendar takes the whole card. */
const PANEL_MIN_WIDTH = 860;

/**
 * Calendar (Main workspace rail): the body under the "Calendar" header that
 * Workspace.tsx draws in the ticker page's style (title top left, no rule,
 * no close button). A left panel (mini month and layers) beside the event
 * calendar; both share the date and view, so either one moves the other.
 *
 * No data yet: `events` is the seam for the calendar feed (GET
 * /api/calendar once it lands), which should be asked only for `types`, the
 * layers switched on; events of a layer that is off are hidden here too.
 * `filters` is a slot next to the view menu. There is no event creation, so
 * "New event" stays hidden.
 */
export function CalendarView({ events = NO_EVENTS, filters }: { events?: CalendarEvent[]; filters?: ReactNode }) {
  const { userId } = useWorkspace();
  const { types, isOn, toggle } = useCalendarTypes(userId);
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [view, setView] = useState<CalendarMode>("month");
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= PANEL_MIN_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The data hook goes here, e.g. useCalendarFeed({ types, from, to }); until then `events` comes in from the caller.
  const shown = useMemo(() => {
    const on = new Set<string>(types);
    return events.filter((e) => !e.type || on.has(e.type)).map((e) => (e.color || !e.type ? e : { ...e, color: layerColor(e.type) }));
  }, [events, types]);

  return (
    <div ref={rootRef} className="flex h-full min-h-0 gap-5 px-4 pb-4">
      {wide ? (
        <CalendarSidebar currentDate={currentDate} view={view} onSelectDate={setCurrentDate} isOn={isOn} onToggle={toggle} />
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <EventCalendar01
          events={shown}
          toolbar={filters}
          currentDate={currentDate}
          onCurrentDateChange={setCurrentDate}
          view={view}
          onViewChange={setView}
        />
      </div>
    </div>
  );
}

const NO_EVENTS: CalendarEvent[] = [];

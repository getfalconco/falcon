"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import EventCalendar01, { type CalendarEvent, type CalendarView as CalendarMode } from "@/components/ui/shadcn-studio-event-calendar-01";
import type { MarketEvent } from "@/lib/calendar/client";
import { useWorkspace } from "../context";
import { CalendarEventCard, type CardAnchor } from "./CalendarEventCard";
import { CalendarSidebar } from "./CalendarSidebar";
import { adjacentRanges, useCalendarFeed, viewRange } from "./calendar-feed";
import { toGridEvent } from "./calendar-format";
import { useCalendarTypes } from "./calendar-layers";

export type { CalendarEvent };

/** Below this width the left panel hides and the calendar takes the whole card. */
const PANEL_MIN_WIDTH = 860;

/**
 * Calendar (Main workspace rail): the body under the "Calendar" header that
 * Workspace.tsx draws in the ticker page's style (title top left, no rule,
 * no close button). A left panel (mini month and layers) beside the event
 * calendar; both share the date and view, so either one moves the other.
 *
 * Events come from GET /api/calendar (calendar-feed.ts) for the range on
 * screen, asked for the layers switched on and the member's tickers; a layer
 * switched off is hidden without a new fetch. A click on an event opens its
 * detail card. `filters` is a slot next to the view menu. There is no event
 * creation, so "New event" stays hidden.
 */
export function CalendarView({ filters }: { filters?: ReactNode }) {
  const { userId, portfolio, portfolioLoaded, holdings, openTicker } = useWorkspace();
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

  // The member's names: the portfolio list (stored as the focus list / watchlist) and any held position's ticker.
  const positionsKey = (holdings.data?.positions ?? [])
    .map((p) => p.ticker)
    .filter((t): t is string => !!t)
    .sort()
    .join(",");
  const tickers = useMemo(() => [...new Set([...portfolio.map((f) => f.ticker), ...(positionsKey ? positionsKey.split(",") : [])])], [portfolio, positionsKey]);

  const range = useMemo(() => viewRange(view, currentDate), [view, currentDate]);
  const prefetch = useMemo(() => adjacentRanges(view, currentDate), [view, currentDate]);
  // Ask for every layer that is on; the answer is filtered by `types` again, so switching one off never refetches.
  const feed = useCalendarFeed({ range, types, tickers, prefetch, enabled: portfolioLoaded });

  const { shown, byId } = useMemo(() => {
    const byId = new Map<string, MarketEvent>(feed.events.map((e) => [e.id, e]));
    const mine = new Set(tickers);
    return { shown: feed.events.map((e) => toGridEvent(e, mine)), byId };
  }, [feed.events, tickers]);

  // The detail card, next to the event that was clicked.
  const [selected, setSelected] = useState<{ event: MarketEvent; anchor: CardAnchor } | null>(null);
  const clicked = useRef<Element | null>(null);
  const onEventSelect = useCallback(
    (e: CalendarEvent) => {
      const event = byId.get(e.id);
      const el = clicked.current;
      if (!event || !el) return;
      let last = el.getBoundingClientRect();
      setSelected({
        event,
        anchor: {
          getBoundingClientRect: () => {
            if (el.isConnected) last = el.getBoundingClientRect();
            return last;
          },
        },
      });
    },
    [byId],
  );
  const close = useCallback(() => setSelected(null), []);

  const status = (
    <span className="flex items-center gap-2">
      {feed.error && !feed.loading ? (
        <span className="flex items-center gap-1.5 text-fs-12 text-quiet" role="status">
          Events did not load.
          <button type="button" onClick={feed.retry} className="rounded font-medium text-fore underline decoration-line/30 underline-offset-2 outline-none hover:decoration-line/60 focus-visible:ring-2 focus-visible:ring-line/25">
            Retry
          </button>
        </span>
      ) : null}
      <span className="flex size-4 items-center justify-center text-faint" aria-live="polite">
        {feed.loading ? (
          <>
            <Loader2 width={14} height={14} strokeWidth={1.9} className="animate-spin" aria-hidden />
            <span className="sr-only">Loading events</span>
          </>
        ) : null}
      </span>
      {filters}
    </span>
  );

  const notes = feed.notes.length ? feed.notes.join(" ") : null;

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 gap-5 px-4 pb-4"
      onClickCapture={(e) => {
        clicked.current = (e.target as Element).closest?.("[data-calendar-event]") ?? null;
      }}
    >
      {wide ? (
        <CalendarSidebar currentDate={currentDate} view={view} onSelectDate={setCurrentDate} isOn={isOn} onToggle={toggle} notes={notes} />
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <EventCalendar01
          events={shown}
          toolbar={status}
          currentDate={currentDate}
          onCurrentDateChange={setCurrentDate}
          view={view}
          onViewChange={setView}
          onEventSelect={onEventSelect}
        />
        {!wide && notes ? (
          <p className="truncate pt-2 text-fs-11 text-faint" title={notes}>
            {notes}
          </p>
        ) : null}
      </div>
      <CalendarEventCard event={selected?.event ?? null} anchor={selected?.anchor ?? null} onClose={close} onOpenTicker={openTicker} />
    </div>
  );
}

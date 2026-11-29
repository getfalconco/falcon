"use client";

import { useEffect, useMemo, useState } from "react";
import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  isWithinInterval,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { ChevronDown, ChevronUp } from "lucide-react";
import { getEventOutlineClasses, getEventSwatchClasses, type CalendarView } from "@/components/ui/shadcn-studio-event-calendar-01";
import { CALENDAR_LAYERS, type CalendarType } from "./calendar-layers";

/**
 * The Calendar page's left panel: a mini month (today filled, the range the
 * main calendar shows banded, up/down to change month, a click moves the
 * main calendar there) and the layer list (one row per event type; a click
 * switches it on or off), then the feed's notes when its data is partial.
 */
export function CalendarSidebar({
  currentDate,
  view,
  onSelectDate,
  isOn,
  onToggle,
  notes,
}: {
  currentDate: Date;
  view: CalendarView;
  onSelectDate: (date: Date) => void;
  isOn: (type: CalendarType) => boolean;
  onToggle: (type: CalendarType) => void;
  /** The calendar feed's notes on partial data, as one line of text; null when complete. */
  notes?: string | null;
}) {
  return (
    <aside aria-label="Calendar navigation and layers" className="flex w-[232px] shrink-0 flex-col gap-3 overflow-y-auto pr-1">
      <MiniMonth currentDate={currentDate} view={view} onSelect={onSelectDate} />
      <span className="mx-1 h-px shrink-0 bg-line/[0.08]" aria-hidden />
      <div>
        <p className="px-1.5 pb-1 text-fs-11 font-medium uppercase tracking-[0.08em] text-faint">Layers</p>
        <ul className="flex flex-col">
          {CALENDAR_LAYERS.map((l) => {
            const on = isOn(l.type);
            return (
              <li key={l.type}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  onClick={() => onToggle(l.type)}
                  className={`flex h-8 w-full items-center gap-2.5 rounded-md px-1.5 text-left text-fs-13 outline-none transition-colors hover:bg-line/[0.05] focus-visible:ring-2 focus-visible:ring-line/20 ${
                    on ? "text-fore" : "text-quiet-2"
                  }`}
                >
                  <span
                    className={`size-3 shrink-0 rounded-[3px] border-[1.5px] ${on ? getEventSwatchClasses(l.color) : `bg-transparent ${getEventOutlineClasses(l.color)} opacity-70`}`}
                    aria-hidden
                  />
                  <span className="min-w-0 truncate">{l.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {notes ? <p className="mt-auto px-1.5 pt-2 text-fs-11 leading-fs-16 text-faint">{notes}</p> : null}
    </aside>
  );
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function MiniMonth({ currentDate, view, onSelect }: { currentDate: Date; view: CalendarView; onSelect: (date: Date) => void }) {
  const [month, setMonth] = useState(() => startOfMonth(currentDate));
  // Follow the main calendar when it moves to another month (prev/next, Today).
  useEffect(() => setMonth(startOfMonth(currentDate)), [currentDate]);

  const weeks = useMemo(() => {
    const days = eachDayOfInterval({ start: startOfWeek(month, { weekStartsOn: 0 }), end: endOfWeek(endOfMonth(month), { weekStartsOn: 0 }) });
    const out: Date[][] = [];
    for (let i = 0; i < days.length; i += 7) out.push(days.slice(i, i + 7));
    return out;
  }, [month]);

  // The range the main calendar shows: its day in day view, else its week.
  const range =
    view === "day"
      ? { start: startOfDay(currentDate), end: startOfDay(currentDate) }
      : { start: startOfWeek(currentDate, { weekStartsOn: 0 }), end: startOfDay(addDays(startOfWeek(currentDate, { weekStartsOn: 0 }), 6)) };

  const nav = "flex size-6 items-center justify-center rounded-md text-quiet outline-none transition-colors hover:bg-line/[0.06] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20";

  return (
    <div className="select-none">
      <div className="flex h-8 items-center justify-between pl-1.5">
        <span className="text-fs-13.5 font-medium text-fore" aria-live="polite">
          {format(month, "MMMM yyyy")}
        </span>
        <span className="flex items-center gap-0.5">
          <button type="button" className={nav} aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))}>
            <ChevronUp width={15} height={15} strokeWidth={1.9} aria-hidden />
          </button>
          <button type="button" className={nav} aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))}>
            <ChevronDown width={15} height={15} strokeWidth={1.9} aria-hidden />
          </button>
        </span>
      </div>
      <div className="mt-1 grid grid-cols-7 text-center">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1 text-fs-11 text-faint">
            {d}
          </span>
        ))}
      </div>
      <div role="grid" aria-label={format(month, "MMMM yyyy")} className="flex flex-col gap-0.5">
        {weeks.map((week) => {
          const inRange = week.map((d) => isWithinInterval(startOfDay(d), range));
          const first = inRange.indexOf(true);
          const last = inRange.lastIndexOf(true);
          return (
            <div key={week[0].toISOString()} role="row" className="relative grid grid-cols-7">
              {first !== -1 ? (
                <span
                  className="absolute inset-y-0 rounded-md bg-line/[0.06]"
                  style={{ left: `${(first / 7) * 100}%`, width: `${((last - first + 1) / 7) * 100}%` }}
                  aria-hidden
                />
              ) : null}
              {week.map((d) => {
                const today = isToday(d);
                const outside = !isSameMonth(d, month);
                const selected = isSameDay(d, currentDate);
                return (
                  <button
                    key={d.toISOString()}
                    type="button"
                    role="gridcell"
                    aria-selected={selected}
                    aria-label={format(d, "EEEE, MMMM d, yyyy")}
                    onClick={() => onSelect(d)}
                    className={`relative mx-auto flex size-7 items-center justify-center rounded-md text-fs-12 tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/25 ${
                      today ? "bg-solid font-medium text-solid-ink" : outside ? "text-faint-2 hover:bg-line/[0.06]" : "text-fore-3 hover:bg-line/[0.06]"
                    }`}
                  >
                    {format(d, "d")}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

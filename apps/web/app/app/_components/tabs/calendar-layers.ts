"use client";

import { useCallback, useState } from "react";
import type { EventColor } from "@/components/ui/shadcn-studio-event-calendar-01";

/**
 * The Calendar page's layers: one per event type the calendar feed
 * (GET /api/calendar) returns, each with its color on the grid and in the
 * side panel. Which ones are on is kept per workspace in this browser.
 */

export type CalendarType = "earnings" | "macro" | "lockup" | "fda" | "dividend" | "index" | "opex";

export const CALENDAR_LAYERS: { type: CalendarType; label: string; color: EventColor }[] = [
  { type: "earnings", label: "Earnings", color: "business" },
  { type: "macro", label: "Macro", color: "etc" },
  { type: "lockup", label: "Lock-up expirations", color: "family" },
  { type: "fda", label: "FDA decisions", color: "holiday" },
  { type: "dividend", label: "Dividends", color: "personal" },
  { type: "index", label: "Index changes", color: "indigo" },
  { type: "opex", label: "Options expiration", color: "orange" },
];

const COLOR_BY_TYPE = new Map<string, EventColor>(CALENDAR_LAYERS.map((l) => [l.type, l.color]));

/** The grid color for an event type (the layer's), or undefined for an unknown type. */
export function layerColor(type: string | undefined): EventColor | undefined {
  return type ? COLOR_BY_TYPE.get(type) : undefined;
}

const KEY_PREFIX = "falcon.calendar.v1";

function readOff(key: string): Set<CalendarType> {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "{}") as { off?: unknown };
    const known = new Set<string>(CALENDAR_LAYERS.map((l) => l.type));
    return new Set((Array.isArray(raw.off) ? raw.off : []).filter((t): t is CalendarType => typeof t === "string" && known.has(t)));
  } catch {
    return new Set();
  }
}

/**
 * The layers switched on (`types`, in CALENDAR_LAYERS order: what the
 * calendar feed should be asked for) and a toggle. Saved per storage scope.
 */
export function useCalendarTypes(scope: string) {
  const key = `${KEY_PREFIX}:${scope}`;
  const [off, setOff] = useState<Set<CalendarType>>(() => (typeof window === "undefined" ? new Set() : readOff(key)));
  const toggle = useCallback(
    (type: CalendarType) =>
      setOff((prev) => {
        const next = new Set(prev);
        if (next.has(type)) next.delete(type);
        else next.add(type);
        try {
          localStorage.setItem(key, JSON.stringify({ off: [...next] }));
        } catch {
          // Storage blocked: the choice lasts for this visit.
        }
        return next;
      }),
    [key],
  );
  const types = CALENDAR_LAYERS.map((l) => l.type).filter((t) => !off.has(t));
  return { types, isOn: (type: CalendarType) => !off.has(type), toggle };
}

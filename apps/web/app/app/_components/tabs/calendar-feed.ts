"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import { calendarUrl, type CalendarResponse, type MarketEvent } from "@/lib/calendar/client";
import type { CalendarView } from "@/components/ui/shadcn-studio-event-calendar-01";
import type { CalendarType } from "./calendar-layers";

/**
 * The Calendar page's data: GET /api/calendar for the range on screen (the
 * month grid's full weeks, the week or the day), then the ranges either side
 * of it. Answers are kept in this page visit per range, types and tickers,
 * so going back is instant; a layer switched off is only hidden, and one
 * switched on is fetched only when no kept answer for the range has it.
 * The live API can take ~9 s, so the grid shows at once and fills in.
 */

export type Range = { from: string; to: string };

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

/** The dates a view shows around `date` (Sunday weeks, as the grid draws them). Pure. */
export function viewRange(view: CalendarView, date: Date): Range {
  if (view === "month") return { from: ymd(startOfWeek(startOfMonth(date))), to: ymd(endOfWeek(endOfMonth(date))) };
  if (view === "week") return { from: ymd(startOfWeek(date)), to: ymd(endOfWeek(date)) };
  return { from: ymd(startOfDay(date)), to: ymd(startOfDay(date)) };
}

/** The ranges of the previous and next page of a view. Pure. */
export function adjacentRanges(view: CalendarView, date: Date): Range[] {
  const step = (n: number) => (view === "month" ? addMonths(date, n) : view === "week" ? addWeeks(date, n) : addDays(date, n));
  return [viewRange(view, step(1)), viewRange(view, step(-1))];
}

type Entry = {
  from: string;
  to: string;
  tickers: string;
  types: ReadonlySet<CalendarType>;
  status: "loading" | "ready" | "error";
  events: MarketEvent[];
  notes: string[];
  promise: Promise<void>;
  used: number;
};

const MAX_ENTRIES = 48;
let entries: Entry[] = [];
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => version;

/** The kept answer for `type` over the range: a ready one first, else one on its way. */
function covering(r: Range, tickers: string, type: CalendarType): Entry | undefined {
  let loading: Entry | undefined;
  for (const e of entries) {
    if (e.tickers !== tickers || e.from > r.from || e.to < r.to || !e.types.has(type)) continue;
    if (e.status === "ready") return e;
    if (e.status === "loading") loading ??= e;
  }
  return loading;
}

function failed(r: Range, tickers: string, type: CalendarType): boolean {
  return entries.some((e) => e.status === "error" && e.tickers === tickers && e.from <= r.from && e.to >= r.to && e.types.has(type));
}

/** Fetches the types no kept answer covers for the range; resolves when every one of them has answered. */
function ensure(r: Range, types: readonly CalendarType[], tickers: string): Promise<void> {
  const waits: Promise<void>[] = [];
  const missing: CalendarType[] = [];
  for (const t of types) {
    const e = covering(r, tickers, t);
    if (e) {
      e.used = Date.now();
      if (e.status === "loading") waits.push(e.promise);
    } else missing.push(t);
  }
  if (missing.length) {
    // A new try replaces an earlier failure for the same ask.
    entries = entries.filter((e) => !(e.status === "error" && e.from === r.from && e.to === r.to && e.tickers === tickers));
    const entry: Entry = { ...r, tickers, types: new Set(missing), status: "loading", events: [], notes: [], promise: Promise.resolve(), used: Date.now() };
    entry.promise = (async () => {
      try {
        const res = await fetch(calendarUrl({ from: r.from, to: r.to, types: missing, tickers: tickers ? tickers.split(",") : [] }));
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as CalendarResponse;
        entry.events = Array.isArray(body.events) ? body.events : [];
        entry.notes = Array.isArray(body.notes) ? body.notes : [];
        entry.status = "ready";
      } catch {
        entry.status = "error";
      }
      emit();
    })();
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) {
      const old = entries.filter((e) => e.status !== "loading").sort((a, b) => a.used - b.used)[0];
      if (old) entries = entries.filter((e) => e !== old);
    }
    waits.push(entry.promise);
    emit();
  }
  return Promise.all(waits).then(() => undefined);
}

export type CalendarFeed = {
  /** The range's events of the asked types, deduplicated. */
  events: MarketEvent[];
  /** True while an answer for the range on screen is on its way. */
  loading: boolean;
  /** True when an answer for the range on screen failed. */
  error: boolean;
  /** The answers' notes on partial data. */
  notes: string[];
  retry: () => void;
};

/**
 * The calendar feed for `range` and the layers in `types`, with `tickers`
 * (the member's names, added to the S&P 500 for earnings, dividends, FDA
 * and asked for lock-ups). `prefetch` ranges are fetched once the range on
 * screen has answered. Nothing is fetched until `enabled`.
 */
export function useCalendarFeed({
  range,
  types,
  tickers,
  prefetch = [],
  enabled = true,
}: {
  range: Range;
  types: readonly CalendarType[];
  tickers: readonly string[];
  prefetch?: readonly Range[];
  enabled?: boolean;
}): CalendarFeed {
  const v = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [nonce, setNonce] = useState(0);
  const typesKey = types.join(",");
  const tickersKey = useMemo(() => [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))].sort().slice(0, 200).join(","), [tickers]);
  const prefetchKey = prefetch.map((p) => `${p.from}:${p.to}`).join("|");

  useEffect(() => {
    if (!enabled) return;
    const want = (typesKey ? typesKey.split(",") : []) as CalendarType[];
    if (!want.length) return;
    let live = true;
    const r = { from: range.from, to: range.to };
    void ensure(r, want, tickersKey).then(() => {
      if (!live) return;
      for (const p of prefetchKey ? prefetchKey.split("|") : []) {
        const [from, to] = p.split(":") as [string, string];
        void ensure({ from, to }, want, tickersKey);
      }
    });
    return () => {
      live = false;
    };
  }, [enabled, range.from, range.to, typesKey, tickersKey, prefetchKey, nonce]);

  return useMemo(() => {
    const want = (typesKey ? typesKey.split(",") : []) as CalendarType[];
    const seen = new Set<string>();
    const events: MarketEvent[] = [];
    const notes = new Set<string>();
    let loading = false;
    let error = false;
    for (const t of want) {
      const e = covering(range, tickersKey, t);
      if (!e) {
        if (failed(range, tickersKey, t)) error = true;
        else if (enabled) loading = true;
        continue;
      }
      if (e.status === "loading") {
        loading = true;
        continue;
      }
      for (const n of e.notes) notes.add(n);
      for (const ev of e.events) {
        if (ev.type !== t || ev.date < range.from || ev.date > range.to || seen.has(ev.id)) continue;
        seen.add(ev.id);
        events.push(ev);
      }
    }
    return { events, loading, error, notes: [...notes], retry: () => setNonce((n) => n + 1) };
    // `v` is the store's version: a new answer recomputes this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, range.from, range.to, typesKey, tickersKey, enabled]);
}

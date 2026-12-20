"use client";

/**
 * The Markets page's data layer: every read the page makes goes through a
 * MarketFeed, so a real-time provider (a WebSocket stream) can replace the
 * polling one below without touching the components.
 *
 * PollingFeed: the chart is read again every 15 s while its exchange is open
 * and the tab is visible; while it is closed it only checks, about once a
 * minute and at the next open, whether the session has started, then goes
 * live by itself. The overview (world strip, sectors, movers) follows the
 * same 15 s beat while the tab is visible.
 */

import { useEffect, useState } from "react";
import { calendarUrl, type CalendarResponse } from "../calendar/client";
import { sessionStatus, type ChartRange, type MarketId } from "./exchanges";
import type { HeadlineRow } from "./headlines";
import type { ChartData, ExchangesData, OverviewData } from "./types";

export const POLL_MS = 15_000;
const CLOSED_CHECK_MS = 60_000;

export type Listener<T> = { data: (v: T) => void; error: (message: string) => void };

export interface MarketFeed {
  /** Candles for one chart, now and on every update; returns the unsubscribe. */
  chart(market: MarketId, range: ChartRange, on: Listener<ChartData>): () => void;
  /** World strip quotes, US sectors and movers, now and on every update. */
  overview(on: Listener<OverviewData>): () => void;
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body;
}

/** Runs `tick` now, then again after whatever delay it returns, pausing while the tab is hidden. */
function loop(tick: (signal: AbortSignal) => Promise<number>): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ctrl: AbortController | null = null;
  const run = async () => {
    if (stopped) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    clearTimeout(timer);
    ctrl = new AbortController();
    const delay = await tick(ctrl.signal).catch(() => POLL_MS);
    if (!stopped) timer = setTimeout(run, delay);
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") void run();
  };
  document.addEventListener("visibilitychange", onVisible);
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    ctrl?.abort();
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export class PollingFeed implements MarketFeed {
  chart(market: MarketId, range: ChartRange, on: Listener<ChartData>): () => void {
    let wasOpen: boolean | null = null;
    return loop(async (signal) => {
      const now = Date.now();
      const s = sessionStatus(market, now);
      const open = s.state === "open";
      // Closed and already drawn: only wake for the open, so the chart goes live by itself.
      if (!open && wasOpen === false) return Math.max(1_000, Math.min(CLOSED_CHECK_MS, s.nextChangeMs - now + 2_000));
      try {
        on.data(await getJson<ChartData>(`/api/markets/chart?market=${market}&range=${range}`, signal));
      } catch (e) {
        if (!signal.aborted) on.error(e instanceof Error ? e.message : "Chart data is unavailable right now.");
      }
      wasOpen = open;
      return open ? POLL_MS : Math.max(1_000, Math.min(CLOSED_CHECK_MS, s.nextChangeMs - now + 2_000));
    });
  }

  overview(on: Listener<OverviewData>): () => void {
    return loop(async (signal) => {
      try {
        on.data(await getJson<OverviewData>("/api/markets/overview", signal));
      } catch (e) {
        if (!signal.aborted) on.error(e instanceof Error ? e.message : "Market data is unavailable right now.");
      }
      return POLL_MS;
    });
  }
}

/** The page's feed. Swap for a streaming implementation of MarketFeed when a real-time provider is in. */
export const marketFeed: MarketFeed = new PollingFeed();

/* ------------------------------------------------------------------ hooks */

export type Loaded<T> = { data: T | null; error: string | null; loading: boolean };

export function useChart(market: MarketId, range: ChartRange): Loaded<ChartData> {
  const [state, setState] = useState<Loaded<ChartData>>({ data: null, error: null, loading: true });
  useEffect(() => {
    setState({ data: null, error: null, loading: true });
    return marketFeed.chart(market, range, {
      data: (d) => setState({ data: d, error: null, loading: false }),
      error: (m) => setState((s) => ({ data: s.data, error: m, loading: false })),
    });
  }, [market, range]);
  return state;
}

export function useOverview(): Loaded<OverviewData> {
  const [state, setState] = useState<Loaded<OverviewData>>({ data: null, error: null, loading: true });
  useEffect(
    () =>
      marketFeed.overview({
        data: (d) => setState({ data: d, error: null, loading: false }),
        error: (m) => setState((s) => ({ data: s.data, error: m, loading: false })),
      }),
    [],
  );
  return state;
}

/** Yahoo's exchange code for each ticker (null while loading or unknown). */
// Exchanges do not change: a return to the page reuses what this visit already read.
const exchangesCache = new Map<string, Record<string, string | null>>();

export function useExchanges(tickers: readonly string[]): Record<string, string | null> | null {
  const key = [...tickers].sort().join(",");
  const [codes, setCodes] = useState<Record<string, string | null> | null>(() => exchangesCache.get(key) ?? null);
  useEffect(() => {
    if (!key) {
      setCodes({});
      return;
    }
    const hit = exchangesCache.get(key);
    if (hit) {
      setCodes(hit);
      return;
    }
    const ctrl = new AbortController();
    getJson<ExchangesData>(`/api/markets/exchanges?tickers=${encodeURIComponent(key)}`, ctrl.signal)
      .then((d) => {
        exchangesCache.set(key, d.exchanges);
        setCodes(d.exchanges);
      })
      .catch(() => !ctrl.signal.aborted && setCodes({}));
    return () => ctrl.abort();
  }, [key]);
  return codes;
}

/** This week's earnings and macro releases (the US calendar); null while loading, `error` when it cannot be read. */
export function useWeekCalendar(from: string, to: string, tickers: readonly string[]): { data: CalendarResponse | null; failed: boolean } {
  const key = [...tickers].sort().join(",");
  const [state, setState] = useState<{ data: CalendarResponse | null; failed: boolean }>({ data: null, failed: false });
  useEffect(() => {
    const ctrl = new AbortController();
    setState({ data: null, failed: false });
    getJson<CalendarResponse>(calendarUrl({ from, to, types: ["earnings", "macro"], tickers: key ? key.split(",").slice(0, 200) : [] }), ctrl.signal)
      .then((d) => setState({ data: d, failed: false }))
      .catch(() => !ctrl.signal.aborted && setState({ data: null, failed: true }));
    return () => ctrl.abort();
  }, [from, to, key]);
  return state;
}

const HEADLINES_MS = 2 * 60_000;

/**
 * Stored headlines for What's moving (GET /api/news): the holdings' stories
 * (high and mid impact) and the market's high-impact ones, read again every
 * 2 minutes while the tab is visible. `failed` when the news store cannot be
 * read (no DATABASE_URL in local dev).
 */
export function useHeadlines(tickers: readonly string[], enabled = true): { personal: HeadlineRow[]; general: HeadlineRow[]; loading: boolean; failed: boolean } {
  const key = [...tickers].filter((t) => /^[A-Z0-9][A-Z0-9.\-]{0,11}$/.test(t)).sort().slice(0, 50).join(",");
  const [state, setState] = useState<{ personal: HeadlineRow[]; general: HeadlineRow[]; loading: boolean; failed: boolean }>({ personal: [], general: [], loading: true, failed: false });
  useEffect(
    () => {
      if (!enabled) return;
      return loop(async (signal) => {
        const read = (q: string) => getJson<{ items: HeadlineRow[] }>(`/api/news?${q}`, signal).then((d) => d.items);
        const [personal, general] = await Promise.allSettled([key ? read(`symbols=${encodeURIComponent(key)}&impact=high,mid&limit=30`) : Promise.resolve([]), read("impact=high&limit=40")]);
        if (signal.aborted) return HEADLINES_MS;
        const failed = general.status === "rejected" && (personal.status === "rejected" || !personal.value.length);
        setState({
          personal: personal.status === "fulfilled" ? personal.value : [],
          general: general.status === "fulfilled" ? general.value : [],
          loading: false,
          failed,
        });
        return HEADLINES_MS;
      });
    },
    [enabled, key],
  );
  return state;
}

/** The current time, ticking every `ms` (for countdowns). */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

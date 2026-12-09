"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { CalendarDays, CircleGauge, MessageSquareText, Waypoints } from "lucide-react";
import { Spotlight, type SpotlightItem, type SpotlightShortcut } from "@/components/ui/spotlight";
import { rememberName, searchStocks, type SymbolResult } from "@/lib/workspace/symbols";
import { useWorkspace } from "./context";
import { MONO } from "./parts";
import type { NavId } from "./Sidebar";

const DEBOUNCE_MS = 120;

type State = { q: string; results: SymbolResult[]; status: "idle" | "loading" | "done" | "error" };

const ICON = { strokeWidth: 1.5, "aria-hidden": true } as const;

const SHORTCUTS: SpotlightShortcut[] = [
  { id: "dashboard", label: "Dashboard", icon: <CircleGauge {...ICON} /> },
  { id: "graph", label: "Graph", icon: <Waypoints {...ICON} /> },
  { id: "calendar", label: "Calendar", icon: <CalendarDays {...ICON} /> },
  { id: "strategy", label: "Falcon AI", icon: <MessageSquareText {...ICON} /> },
];

const TYPE_LABEL: Record<string, string> = {
  common: "Common stock",
  equity: "Stock",
  preferred: "Preferred stock",
  "recent IPO": "Recent IPO",
  warrant: "Warrant",
  right: "Right",
  unit: "Unit",
  note: "Note",
};

/** "Nasdaq Global Select · Common stock" for a search result. */
function describe(r: SymbolResult): string {
  const type = r.type && r.type !== "other" ? TYPE_LABEL[r.type] ?? r.type : "";
  return [r.exchange, type].filter(Boolean).join(" · ");
}

/**
 * The workspace's stock search: the Spotlight overlay
 * (components/ui/spotlight.tsx), opened with Cmd/Ctrl+K or the sidebar's
 * Search box (through the `open` handle). A ticker or company name matches the symbol lists
 * (GET /api/tickers?q=); arrows and Enter open one as a ticker tab, Escape
 * closes and returns focus to where it was. With the input empty, the
 * shortcuts go to the workspace's views.
 */
export type TopSearchHandle = { open: () => void };

export const TopSearch = forwardRef<TopSearchHandle, { onNav: (id: NavId) => void }>(function TopSearch({ onNav }, ref) {
  const { openTicker } = useWorkspace();
  // A hidden marker in the desktop shell: no client rects while the desktop shell is hidden.
  const anchorRef = useRef<HTMLSpanElement>(null);
  // Focus before the search opened, given back on close.
  const returnRef = useRef<HTMLElement | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<State>({ q: "", results: [], status: "idle" });

  // Debounced search; a newer query cancels the one in flight.
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setFound({ q: "", results: [], status: "idle" });
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, status: "loading" }));
      searchStocks(query, ctrl.signal).then(
        (results) => setFound({ q: query, results, status: "done" }),
        () => {
          if (!ctrl.signal.aborted) setFound({ q: query, results: [], status: "error" });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    const back = returnRef.current;
    returnRef.current = null;
    if (back?.isConnected) back.focus();
  }, []);

  const openSearch = useCallback(() => {
    returnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, []);
  useImperativeHandle(ref, () => ({ open: openSearch }), [openSearch]);

  // Cmd/Ctrl+K from anywhere in the workspace opens the search, or closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        // Not on screens where the top bar is hidden (the compact view has no workspace to search into).
        if (!open && !anchorRef.current?.getClientRects().length) return;
        e.preventDefault();
        if (open) return close();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, open, openSearch]);

  const query = q.trim();
  const stale = found.q !== query;
  const results = found.results;
  const items: SpotlightItem[] = useMemo(
    () =>
      results.map((r) => ({
        id: r.ticker,
        text: r.name ? `${r.ticker}  ${r.name}` : r.ticker,
        description: describe(r),
        icon: (
          <span className="flex size-9 items-center justify-center rounded-xl border border-line/[0.08] bg-surface-2 text-fs-13 font-medium text-fore-3 sm:size-10" style={{ fontFamily: MONO }} aria-hidden>
            {r.ticker.slice(0, 1)}
          </span>
        ),
        label: (
          <span className="flex min-w-0 items-baseline gap-2.5">
            <span className="shrink-0 font-medium text-fore" style={{ fontFamily: MONO }}>
              {r.ticker}
            </span>
            <span className="min-w-0 truncate text-fore-4">{r.name}</span>
          </span>
        ),
      })),
    [results],
  );
  const emptyText = found.status === "error" ? "Search is unavailable right now" : found.status === "done" && !stale ? "No matching stocks" : "Searching";

  const pick = (i: number) => {
    const r = results[i];
    if (!r) return;
    rememberName(r.ticker, r.name);
    openTicker(r.ticker);
    close();
  };

  const shortcut = (id: string) => {
    if (id === "dashboard" || id === "graph" || id === "calendar" || id === "strategy") onNav(id);
    close();
  };

  return (
    <>
      <span ref={anchorRef} className="sr-only" aria-hidden />
      <Spotlight
        open={open}
        onClose={close}
        query={q}
        onQueryChange={setQ}
        results={items}
        dimResults={stale && results.length > 0}
        emptyText={query ? emptyText : null}
        onSelect={pick}
        shortcuts={SHORTCUTS}
        onShortcut={shortcut}
        placeholder="Search stocks"
        label="Search stocks"
        resultsLabel="Stocks"
      />
    </>
  );
});

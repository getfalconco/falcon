"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Database, LayoutGrid, MessagesSquare, Search, Waypoints } from "lucide-react";
import { Spotlight, type SpotlightItem, type SpotlightShortcut } from "@/components/ui/spotlight";
import { DATABASE_WORKSPACE_ID } from "@/lib/workspace/workspaces";
import { rememberName, searchStocks, type SymbolResult } from "@/lib/workspace/symbols";
import { useWorkspace } from "./context";
import { MONO } from "./parts";
import type { NavId } from "./Sidebar";
import type { WorkspaceSwitcherApi } from "./WorkspaceSwitcher";

const DEBOUNCE_MS = 120;

type State = { q: string; results: SymbolResult[]; status: "idle" | "loading" | "done" | "error" };

const ICON = { strokeWidth: 1.5, "aria-hidden": true } as const;

const SHORTCUTS: SpotlightShortcut[] = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutGrid {...ICON} /> },
  { id: "graph", label: "Graph", icon: <Waypoints {...ICON} /> },
  { id: "calendar", label: "Calendar", icon: <CalendarDays {...ICON} /> },
  { id: "strategy", label: "Falcon AI", icon: <MessagesSquare {...ICON} /> },
  { id: "database", label: "Database", icon: <Database {...ICON} /> },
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
 * The top bar's stock search: a compact trigger that opens the Spotlight
 * overlay (components/ui/spotlight.tsx) on click or Cmd/Ctrl+K. A ticker or
 * company name matches the symbol lists (GET /api/tickers?q=); arrows and
 * Enter open one as a ticker tab (from the Database workspace, in Main),
 * Escape closes. With the input empty, the shortcuts go to the workspace's
 * views and the Database workspace.
 */
export function TopSearch({ workspaces, onNav }: { workspaces: WorkspaceSwitcherApi; onNav: (id: NavId) => void }) {
  const { openTicker, openTab } = useWorkspace();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<State>({ q: "", results: [], status: "idle" });
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const inDatabase = workspaces.active.id === DATABASE_WORKSPACE_ID;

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
    triggerRef.current?.focus();
  }, []);

  // Cmd/Ctrl+K from anywhere in the workspace opens the search, or closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        // Not on screens where the top bar is hidden (the compact view has no workspace to search into).
        if (!open && !triggerRef.current?.getClientRects().length) return;
        e.preventDefault();
        if (open) close();
        else setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, open]);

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
    // From the Database workspace this opens the ticker in Main and switches there.
    openTicker(r.ticker);
    close();
  };

  const shortcut = (id: string) => {
    if (id === "database") {
      if (!inDatabase) workspaces.switchTo(DATABASE_WORKSPACE_ID);
    } else if (id === "dashboard" || id === "graph" || id === "calendar" || id === "strategy") {
      // The rail's own navigation; from the Database workspace the view opens in Main.
      if (inDatabase) openTab(id);
      else onNav(id);
    }
    close();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Control+K Meta+K"
        aria-label="Search stocks"
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-line/[0.08] bg-surface px-2.5 text-left outline-none transition-colors hover:border-line/[0.14] focus-visible:border-line/20 focus-visible:ring-2 focus-visible:ring-line/10"
      >
        <Search width={15} height={15} strokeWidth={1.75} className="shrink-0 text-faint" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-fs-13.5 text-faint">Search</span>
        <kbd className="hidden shrink-0 [font-family:inherit] text-fs-12 text-faint xl:inline" aria-hidden>
          {mac ? "⌘K" : "Ctrl K"}
        </kbd>
      </button>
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
}

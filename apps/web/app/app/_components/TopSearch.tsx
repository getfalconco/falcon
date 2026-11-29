"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Search } from "lucide-react";
import { rememberName, searchStocks, type SymbolResult } from "@/lib/workspace/symbols";
import { useWorkspace } from "./context";
import { MONO } from "./parts";

const DEBOUNCE_MS = 120;

type State = { q: string; results: SymbolResult[]; status: "idle" | "loading" | "done" | "error" };

/**
 * The top bar's stock search: a ticker or company name, matches from the
 * symbol lists (GET /api/tickers?q=), arrows and Enter to open one as a ticker
 * tab, Escape to close. Cmd/Ctrl+K focuses it.
 */
export function TopSearch() {
  const { openTicker } = useWorkspace();
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optId = (i: number) => `${baseId}-o${i}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<State>({ q: "", results: [], status: "idle" });
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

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
        (results) => {
          setFound({ q: query, results, status: "done" });
          setActive(0);
        },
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

  // Cmd/Ctrl+K from anywhere in the workspace.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A click outside closes the list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(optId(active))?.scrollIntoView({ block: "nearest" });
    // optId is stable for this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const results = found.results;
  const pick = (r: SymbolResult) => {
    rememberName(r.ticker, r.name);
    openTicker(r.ticker);
    setQ("");
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      const r = results[active];
      if (r && open) pick(r);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (open && q) setOpen(false);
      else {
        setQ("");
        inputRef.current?.blur();
      }
    }
  };

  const query = q.trim();
  const showList = open && query.length > 0 && (found.status !== "idle" || results.length > 0);
  const stale = found.q !== query;
  const activeId = showList && results.length ? optId(active) : undefined;

  return (
    <div ref={wrapRef} className="relative w-full min-w-0">
      <div className="flex h-8 w-full items-center gap-2 rounded-lg border border-line/[0.08] bg-surface px-2.5 transition-colors focus-within:border-line/20 hover:border-line/[0.14]">
        <Search width={15} height={15} strokeWidth={1.75} className="shrink-0 text-faint" aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search stocks"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search stocks"
          className="min-w-0 flex-1 bg-transparent text-fs-13.5 text-fore outline-none placeholder:text-faint"
        />
        {!q ? (
          <kbd className="hidden shrink-0 [font-family:inherit] text-fs-12 text-faint xl:inline" aria-hidden>
            {mac ? "⌘K" : "Ctrl K"}
          </kbd>
        ) : null}
      </div>
      {showList ? (
        <div className="absolute left-0 right-0 top-full z-50 mt-1.5 overflow-hidden rounded-xl border border-line/10 bg-raised text-fore shadow-[0_12px_32px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          <div id={listId} role="listbox" aria-label="Stocks" className="max-h-[340px] overflow-y-auto p-1.5">
            {results.length ? (
              results.map((r, i) => (
                <div
                  key={r.ticker}
                  id={optId(i)}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => active !== i && setActive(i)}
                  onClick={() => pick(r)}
                  className={`flex cursor-default items-center gap-3 rounded-lg px-2 py-1.5 ${i === active ? "bg-line/[0.05]" : ""} ${stale ? "opacity-60" : ""}`}
                >
                  <span className="w-16 shrink-0 truncate text-fs-13 text-fore" style={{ fontFamily: MONO }}>
                    {r.ticker}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-fs-13.5 text-fore-4">{r.name}</span>
                </div>
              ))
            ) : (
              <p className="px-2 py-2 text-fs-12.5 text-faint">
                {found.status === "error" ? "Search is unavailable right now" : found.status === "done" && !stale ? "No matching stocks" : "Searching"}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

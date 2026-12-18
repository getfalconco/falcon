"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import { rememberName, searchStocks, type SymbolResult } from "@/lib/workspace/symbols";
import { useWorkspace } from "./context";
import { GEIST } from "./parts";
import type { TipHandlers } from "./Sidebar";
import { ICON_STROKE, SEARCH_FIELD, SEARCH_FIELD_ICON, SEARCH_FIELD_INPUT } from "@/components/ui/field-styles";
import { PositionLogo } from "./tabs/PositionLogo";

/**
 * The sidebar's stock search: an inline input with a dropdown of matching
 * stocks under it (no overlay). A ticker or company name matches the symbol
 * lists (GET /api/tickers?q=, ranked server-side: ticker, name prefix, words,
 * contains; BRK.B and BRK-B both find Berkshire). Each row shows the logo
 * (PositionLogo, with its fallbacks), the ticker and the company name.
 *
 * Cmd/Ctrl+K focuses the input; up and down move the highlight, Enter opens
 * the highlighted stock as a ticker tab, Escape clears, then leaves. Leaving
 * the input clears it. With the sidebar collapsed, focusing the input widens
 * the sidebar while it has focus (Sidebar.tsx). The dropdown sits in a portal
 * so the sidebar never clips it.
 *
 * Elsewhere (the analyst setup's Also watch, today/AnalystSetup.tsx) `onPick`
 * takes the chosen stock in place of opening it: the input clears and keeps
 * focus for the next one, and `hotkey` false leaves Cmd/Ctrl+K alone.
 */

const DEBOUNCE_MS = 100;
const MAX_ROWS = 8;
const MIN_WIDTH = 320;

type Found = { q: string; results: SymbolResult[]; status: "idle" | "loading" | "done" | "error" };

/** Answers already fetched this visit, so backspacing and retyping are instant. */
const cache = new Map<string, SymbolResult[]>();
const keyOf = (q: string) => q.trim().replace(/\s+/g, " ").toLowerCase();

type StockSearchProps = {
  /** The sidebar is wide (the input and hint show). */
  expanded?: boolean;
  /** The shortcut hint at the right ("⌘K"); none when missing. */
  hint?: string;
  tip?: TipHandlers;
  /** Takes the picked stock instead of opening its ticker tab. */
  onPick?: (r: SymbolResult) => void;
  /** Cmd/Ctrl+K focuses this input (the sidebar's); default true. */
  hotkey?: boolean;
  placeholder?: string;
  label?: string;
};

export function StockSearch({ expanded = true, hint, tip, onPick, hotkey = true, placeholder = "Search", label = "Search stocks" }: StockSearchProps) {
  const { openTicker } = useWorkspace();
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optId = (i: number) => `${baseId}-o${i}`;
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Focus before Cmd/Ctrl+K, given back when Escape leaves the input.
  const returnRef = useRef<HTMLElement | null>(null);
  // Enter pressed before the current query's results arrived: open the first one when they do.
  const pendingEnter = useRef(false);
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [found, setFound] = useState<Found>({ q: "", results: [], status: "idle" });
  const [active, setActive] = useState(0);
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const query = keyOf(q);

  // Debounced search; a newer query cancels the one in flight.
  useEffect(() => {
    if (!query) {
      setFound({ q: "", results: [], status: "idle" });
      return;
    }
    const hit = cache.get(query);
    if (hit) {
      setFound({ q: query, results: hit, status: "done" });
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, status: "loading" }));
      searchStocks(query, ctrl.signal).then(
        (results) => {
          const top = results.slice(0, MAX_ROWS);
          cache.set(query, top);
          setFound({ q: query, results: top, status: "done" });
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
  }, [query]);

  const results = found.results;
  const stale = found.q !== query;

  // New results: the first one is highlighted, so Enter opens the best match.
  useEffect(() => setActive(0), [results]);

  const pick = useCallback(
    (r: SymbolResult | undefined) => {
      if (!r) return;
      rememberName(r.ticker, r.name);
      pendingEnter.current = false;
      if (onPick) {
        onPick(r);
        setQ("");
        return;
      }
      openTicker(r.ticker);
      returnRef.current = null;
      setQ("");
      inputRef.current?.blur();
    },
    [onPick, openTicker],
  );

  useEffect(() => {
    if (!pendingEnter.current || stale || found.status === "loading") return;
    pendingEnter.current = false;
    pick(results[0]);
  }, [found, pick, results, stale]);

  // Cmd/Ctrl+K from anywhere in the workspace focuses the input.
  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const input = inputRef.current;
      // Not on screens where the sidebar is hidden (the compact view has no workspace to search into).
      if (!input || !input.getClientRects().length) return;
      e.preventDefault();
      if (document.activeElement !== input) returnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkey]);

  const hasRows = results.length > 0;
  const emptyText = found.status === "error" ? "Search is unavailable right now" : found.status === "done" && !stale ? "No matches" : null;
  const open = focused && !!query && (hasRows || !!emptyText);
  const listOpen = open && hasRows;

  // The dropdown follows the field (its width animates as the sidebar opens).
  useLayoutEffect(() => {
    if (!open) return;
    const el = fieldRef.current;
    if (!el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      setBox({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, MIN_WIDTH) });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const leave = () => {
    const back = returnRef.current;
    returnRef.current = null;
    if (back?.isConnected && back !== inputRef.current && back !== document.body) back.focus();
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!hasRows) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + step + results.length) % results.length);
    } else if (e.key === "Enter") {
      if (e.nativeEvent.isComposing || !query) return;
      e.preventDefault();
      if (stale || found.status === "loading") pendingEnter.current = true;
      else pick(results[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (q) setQ("");
      else leave();
    }
  };

  const wide = expanded ? "opacity-100" : "opacity-0";
  const fade = "transition-opacity duration-200 ease-out motion-reduce:transition-none";

  return (
    <>
      <div
        ref={fieldRef}
        {...tip}
        onMouseDown={(e) => {
          // A click anywhere on the field (the icon, the hint) puts the caret in the input.
          if (e.target !== inputRef.current) {
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
        className={SEARCH_FIELD}
      >
        <Search width={16} height={16} strokeWidth={ICON_STROKE} className={SEARCH_FIELD_ICON} aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={label}
          aria-keyshortcuts={hotkey ? "Control+K Meta+K" : undefined}
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-activedescendant={listOpen ? optId(active) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setQ("");
            pendingEnter.current = false;
          }}
          className={`${fade} ${wide} ${SEARCH_FIELD_INPUT}`}
        />
        {q || !hint ? null : (
          <kbd className={`${fade} ${wide} shrink-0 rounded bg-line/[0.06] px-1 py-px font-sans text-fs-11 leading-fs-15 text-quiet-2`} aria-hidden>
            {hint}
          </kbd>
        )}
      </div>

      {mounted && open && box
        ? createPortal(
            <div
              // Clicks inside keep the input focused (it would otherwise blur and clear first).
              onMouseDown={(e) => e.preventDefault()}
              className="fixed z-[90] rounded-lg border border-line/[0.08] bg-raised p-1 text-fore shadow-[0_8px_24px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)] dark:border-line/[0.12] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
              style={{ left: box.left, top: box.top, width: box.width, fontFamily: GEIST }}
            >
              {hasRows ? (
                <div id={listId} role="listbox" aria-label="Stocks" className={stale ? "opacity-60" : undefined}>
                  {results.map((r, i) => (
                    <div
                      key={r.ticker}
                      id={optId(i)}
                      role="option"
                      aria-selected={i === active}
                      onMouseMove={() => {
                        if (active !== i) setActive(i);
                      }}
                      onClick={() => pick(r)}
                      className={`flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-fs-13.5 ${i === active ? "bg-line/[0.06]" : ""}`}
                    >
                      <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-[5px]">
                        <PositionLogo row={{ kind: "stock", ticker: r.ticker, symbol: r.ticker, label: r.name || r.ticker }} size={20} />
                      </span>
                      <span className="shrink-0 font-medium text-fore">{r.ticker}</span>
                      <span className="min-w-0 truncate text-quiet">{r.name}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p role="status" className="px-2 py-2 text-fs-13.5 text-quiet">
                  {emptyText}
                </p>
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

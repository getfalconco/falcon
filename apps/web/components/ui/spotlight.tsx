"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import { ChevronRight, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/**
 * Spotlight-style search overlay: a large pill input centered near the top of
 * the screen, opening with a gooey blob, blur and scale spring. Results drop
 * down under the input as the person types; with the input empty, round
 * shortcut buttons slide out beside the pill on hover (always shown on touch
 * and narrow screens, and reachable with Tab). Data-driven: the caller owns
 * the query, the results and what picking one does.
 *
 * Keyboard: up and down move through the results, Enter picks, Escape closes,
 * Tab stays inside the overlay. Reduced motion gets plain fades.
 */

export type SpotlightItem = {
  id: string;
  icon: ReactNode;
  /** The row's first line. */
  label: ReactNode;
  /** The row's second line. */
  description?: string;
  /** Plain text for the animated placeholder while the row is highlighted. */
  text: string;
};

export type SpotlightShortcut = { id: string; label: string; icon: ReactNode };

/** One SVG filter for the whole app; the name is unique to this component. */
const FILTER_ID = "falcon-spotlight-goo";

function GooFilter() {
  return (
    <svg aria-hidden className="pointer-events-none absolute h-0 w-0">
      <filter id={FILTER_ID}>
        <feGaussianBlur stdDeviation="10" in="SourceGraphic" />
        <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -9" result="blob" />
        <feBlend in="SourceGraphic" in2="blob" />
      </filter>
    </svg>
  );
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setOn(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return on;
}

function Placeholder({ text, cover, reduce }: { text: string; cover: boolean; reduce: boolean }) {
  return (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 z-10 flex items-center overflow-hidden", cover ? "bg-raised text-fore" : "text-faint")}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.p
          key={text}
          className="whitespace-nowrap"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, filter: "blur(5px)" }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -10, filter: "blur(5px)" }}
          transition={{ duration: 0.2, ease: "easeOut" }}
        >
          {text}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

export function Spotlight({
  open,
  onClose,
  query,
  onQueryChange,
  results,
  dimResults = false,
  emptyText = null,
  onSelect,
  shortcuts = [],
  onShortcut,
  placeholder = "Search",
  label = "Search",
  resultsLabel = "Results",
}: {
  open: boolean;
  onClose: () => void;
  query: string;
  onQueryChange: (query: string) => void;
  results: SpotlightItem[];
  /** Results from an older query, shown faded while the new one loads. */
  dimResults?: boolean;
  /** The line shown when there are no results (searching, nothing found, an error). */
  emptyText?: string | null;
  onSelect: (index: number) => void;
  shortcuts?: SpotlightShortcut[];
  onShortcut?: (id: string) => void;
  placeholder?: string;
  label?: string;
  resultsLabel?: string;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // A new key per opening: reopening while the last one still animates out mounts a fresh overlay (focus, state).
  const opened = useRef({ count: 0, open: false });
  if (open && !opened.current.open) opened.current.count += 1;
  opened.current.open = open;
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <Overlay
          key={opened.current.count}
          onClose={onClose}
          query={query}
          onQueryChange={onQueryChange}
          results={results}
          dimResults={dimResults}
          emptyText={emptyText}
          onSelect={onSelect}
          shortcuts={shortcuts}
          onShortcut={onShortcut}
          placeholder={placeholder}
          label={label}
          resultsLabel={resultsLabel}
        />
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function Overlay({
  onClose,
  query,
  onQueryChange,
  results,
  dimResults,
  emptyText,
  onSelect,
  shortcuts,
  onShortcut,
  placeholder,
  label,
  resultsLabel,
}: {
  onClose: () => void;
  query: string;
  onQueryChange: (query: string) => void;
  results: SpotlightItem[];
  dimResults: boolean;
  emptyText: string | null;
  onSelect: (index: number) => void;
  shortcuts: SpotlightShortcut[];
  onShortcut?: (id: string) => void;
  placeholder: string;
  label: string;
  resultsLabel: string;
}) {
  const reduce = useReducedMotion() ?? false;
  // While the exit animation plays, clicks go through to the page (the trigger can reopen it).
  const present = useIsPresent();
  const narrow = useMedia("(max-width: 639px)");
  const touch = useMedia("(hover: none)");
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optId = (i: number) => `${baseId}-o${i}`;
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shortcutRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [hovered, setHovered] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [hoveredShortcut, setHoveredShortcut] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  // True once the person points at a result (mouse or arrows); the placeholder then previews it.
  const [pointed, setPointed] = useState(false);
  const focusFirstShortcut = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // New results: back to the first one.
  useEffect(() => {
    setActive(0);
    setPointed(false);
  }, [results]);

  useEffect(() => {
    document.getElementById(optId(active))?.scrollIntoView({ block: "nearest" });
    // optId is stable for this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const hasQuery = query.trim().length > 0;
  const showShortcuts = !hasQuery && shortcuts.length > 0 && (hovered || revealed || narrow || touch);
  const showList = hasQuery && (results.length > 0 || !!emptyText);

  useEffect(() => {
    if (showShortcuts && focusFirstShortcut.current) {
      focusFirstShortcut.current = false;
      shortcutRefs.current[0]?.focus();
    }
  }, [showShortcuts]);

  const previewing = hasQuery && pointed && results[active] != null;
  const placeholderText = hoveredShortcut !== null && shortcuts[hoveredShortcut] ? shortcuts[hoveredShortcut].label : previewing ? results[active].text : placeholder;
  const showPlaceholder = !hasQuery || previewing;

  const runShortcut = (i: number) => {
    const s = shortcuts[i];
    if (s) onShortcut?.(s.id);
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!results.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (pointed ? (a + step + results.length) % results.length : step === 1 ? 0 : results.length - 1));
      setPointed(true);
    } else if (e.key === "Enter") {
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (hasQuery && results[active]) onSelect(active);
    } else if (e.key === "Tab" && !e.shiftKey && !hasQuery && shortcuts.length && !showShortcuts) {
      // The shortcuts open on hover; Tab brings them out for the keyboard too.
      e.preventDefault();
      focusFirstShortcut.current = true;
      setRevealed(true);
    }
  };

  // Escape closes; Tab and Shift+Tab cycle inside the overlay.
  const onRootKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || e.defaultPrevented) return;
    const nodes = Array.from(panelRef.current?.querySelectorAll<HTMLElement>("input, button:not([disabled])") ?? []);
    if (!nodes.length) return;
    const at = nodes.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (at <= 0 ? nodes.length - 1 : at - 1) : at === -1 || at === nodes.length - 1 ? 0 : at + 1;
    e.preventDefault();
    nodes[next].focus();
  };

  const spring = { type: "spring" as const, stiffness: 550, damping: 50 };
  const goo = reduce ? undefined : `url(#${FILTER_ID})`;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onKeyDown={onRootKey}
      className="fixed inset-0 z-[100]"
      style={{ fontFamily: "var(--f-font-sans)", pointerEvents: present ? undefined : "none" }}
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 1, transition: { duration: reduce ? 0.15 : 0.35 } }}
    >
      <GooFilter />
      {/* Dim backdrop; a click anywhere outside the pill closes. */}
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-black/20 backdrop-blur-[2px] dark:bg-black/60"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduce ? 0.15 : 0.2 }}
      />
      <motion.div
        className="absolute inset-0 flex justify-center px-4 pt-[10vh] sm:px-6 sm:pt-[16vh]"
        onClick={onClose}
        initial={reduce ? { opacity: 0 } : { opacity: 0, filter: `blur(20px) url(#${FILTER_ID})`, scaleX: 1.3, scaleY: 1.1, y: -10 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, filter: `blur(0px) url(#${FILTER_ID})`, scaleX: 1, scaleY: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, filter: `blur(20px) url(#${FILTER_ID})`, scaleX: 1.3, scaleY: 1.1, y: 10 }}
        transition={reduce ? { duration: 0.15 } : spring}
      >
        <div
          ref={panelRef}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => {
            setHovered(false);
            setHoveredShortcut(null);
          }}
          onClick={(e) => e.stopPropagation()}
          style={{ filter: goo }}
          className="relative flex h-fit w-full max-w-4xl flex-wrap items-start justify-center gap-x-3 gap-y-8 sm:flex-nowrap sm:justify-end sm:gap-4"
        >
          <motion.div
            layout={!reduce}
            transition={{ layout: { duration: 0.5, type: "spring", bounce: 0.2 } }}
            style={{ borderRadius: narrow ? 26 : 32 }}
            className="relative z-10 flex w-full min-w-0 flex-col overflow-hidden border border-line/10 bg-raised text-fore shadow-[0_16px_40px_rgba(0,0,0,0.14)] dark:border-line/[0.12] dark:shadow-[0_16px_40px_rgba(0,0,0,0.5)]"
          >
            <div className="flex h-14 w-full items-center gap-3 px-5 sm:h-16 sm:px-6">
              <motion.div layout={reduce ? false : "position"} className="shrink-0 text-quiet">
                <Search className="size-6 sm:size-7" strokeWidth={1.5} aria-hidden />
              </motion.div>
              <div className="relative min-w-0 flex-1 text-fs-20 sm:text-fs-24">
                {showPlaceholder ? <Placeholder text={placeholderText} cover={previewing && hoveredShortcut === null} reduce={reduce} /> : null}
                <input
                  ref={inputRef}
                  type="text"
                  role="combobox"
                  aria-label={label}
                  aria-expanded={showList}
                  aria-controls={listId}
                  aria-activedescendant={showList && results.length ? optId(active) : undefined}
                  aria-autocomplete="list"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => onQueryChange(e.target.value)}
                  onKeyDown={onInputKey}
                  className="w-full bg-transparent text-fore outline-none"
                />
              </div>
            </div>

            {showList ? (
              <motion.div
                layout={!reduce}
                id={listId}
                role="listbox"
                aria-label={resultsLabel}
                onMouseLeave={() => setPointed(false)}
                className="flex max-h-[min(24rem,60vh)] w-full flex-col overflow-y-auto border-t border-line/[0.08] p-2"
              >
                {results.length ? (
                  results.map((r, i) => (
                    <motion.div
                      key={r.id}
                      id={optId(i)}
                      role="option"
                      aria-selected={i === active}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={() => {
                        if (active !== i) setActive(i);
                        if (!pointed) setPointed(true);
                      }}
                      onClick={() => onSelect(i)}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: dimResults ? 0.6 : 1 }}
                      transition={{ delay: reduce || dimResults ? 0 : Math.min(i, 8) * 0.03, duration: 0.2, ease: "easeOut" }}
                      className={cn(
                        "group/card flex w-full cursor-default items-center gap-3 rounded-2xl px-2.5 py-2 transition-colors",
                        i === active ? "bg-line/[0.06]" : "",
                      )}
                    >
                      <div className="flex size-9 shrink-0 items-center justify-center sm:size-10">{r.icon}</div>
                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="min-w-0 truncate text-fs-14 sm:text-fs-15">{r.label}</div>
                        {r.description ? <p className="truncate text-fs-12 text-quiet">{r.description}</p> : null}
                      </div>
                      <ChevronRight
                        className={cn("size-5 shrink-0 text-quiet transition-opacity duration-200 group-hover/card:opacity-100", i === active && pointed ? "opacity-100" : "opacity-0")}
                        strokeWidth={1.5}
                        aria-hidden
                      />
                    </motion.div>
                  ))
                ) : (
                  <p className="px-3 py-2.5 text-fs-13.5 text-quiet">{emptyText}</p>
                )}
              </motion.div>
            ) : null}
          </motion.div>

          <AnimatePresence mode="popLayout">
            {showShortcuts
              ? shortcuts.map((s, i) => (
                  <motion.div
                    key={s.id}
                    layout={!reduce}
                    initial={reduce ? { opacity: 0 } : narrow ? { scale: 0.7, y: -40 } : { scale: 0.7, x: -64 * (i + 1) }}
                    animate={reduce ? { opacity: 1 } : { scale: 1, x: 0, y: 0 }}
                    exit={reduce ? { opacity: 0 } : narrow ? { scale: 0.7, y: -40 } : { scale: 0.7, x: 80 * (shortcuts.length - i - 1) }}
                    transition={reduce ? { duration: 0.15 } : { duration: 0.8, type: "spring", bounce: 0.2, delay: i * 0.05 }}
                    className="shrink-0 rounded-full border border-line/10 bg-raised shadow-[0_8px_24px_rgba(0,0,0,0.12)] dark:border-line/[0.12] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
                  >
                    <button
                      ref={(el) => {
                        shortcutRefs.current[i] = el;
                      }}
                      type="button"
                      aria-label={s.label}
                      title={s.label}
                      onMouseEnter={() => setHoveredShortcut(i)}
                      onMouseLeave={() => setHoveredShortcut(null)}
                      onFocus={() => setHoveredShortcut(i)}
                      onBlur={() => setHoveredShortcut(null)}
                      onClick={() => runShortcut(i)}
                      className="flex size-12 items-center justify-center rounded-full text-quiet outline-none transition-colors duration-200 hover:text-fore focus-visible:text-fore focus-visible:ring-2 focus-visible:ring-line/25 sm:size-16 [&_svg]:size-5 sm:[&_svg]:size-6"
                    >
                      {s.icon}
                    </button>
                  </motion.div>
                ))
              : null}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}

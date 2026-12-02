"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlignLeft, Check, ChevronDown, CircleAlert, Clock, ExternalLink, Globe, ListChecks, Newspaper, Search, SquareTerminal } from "lucide-react";

/**
 * Thinking: an agent's activity as an expandable trace, four variants.
 *
 *   Steps      a check (a spinner on the running row), a label and a secondary label
 *   Reasoning  wrapped muted text
 *   Search     a query line, then results as links: a coloured globe dot, a title and a domain, "+N more"
 *   Coding     tool rows with a mono secondary label (a file or a command) and +adds/-dels, selectable
 *
 * The header is an icon, the label (shimmering while working: "Working", "Searching the news", "Running
 * code"; settled when done: "Ran 4 tools", "Thought for 6 seconds") and a chevron. Data-driven: the rows
 * come from the caller as they happen (no demo data, no timed sequence). It opens while working, folds
 * when done, and the viewer's own toggle wins. A row with `detail` is selectable and shows it below.
 *
 * Styling is scoped under `.falcon-thinking` (app/globals.css): the --th-* tokens map onto the workspace
 * palette (--f-*), so light and dark follow the app theme. Reduced motion (`reducedMotion`, or the OS
 * setting unless the app's Motion is Full): no shimmer, no fades, no spinning.
 */

export type ThinkingVariant = "steps" | "reasoning" | "search" | "coding";
export type ThinkingStatus = "working" | "done";
export type ThinkingLang = "en" | "tr";
/** `waiting`: left unfinished but not failed (a neutral clock). */
export type ThinkingRowStatus = "running" | "done" | "failed" | "waiting";

export type ThinkingRow = {
  id: string;
  /** Search only: a query line (a search icon) or a result (a globe dot, a link when `href` is set). */
  kind?: "query" | "result";
  label: string;
  secondary?: string;
  /** The label in mono (a command). */
  mono?: boolean;
  /** The secondary label in mono (a file or a command). */
  secondaryMono?: boolean;
  add?: number;
  del?: number;
  href?: string;
  status?: ThinkingRowStatus;
  /** A line under the row: an error (`tone: "error"`) or a quiet note. */
  note?: string;
  noteTone?: "error" | "quiet";
  /** Right-aligned: progress or a duration. */
  meta?: string;
  metaTitle?: string;
  /** A running row's start (ms epoch): its time ticks beside `meta`. */
  startedAt?: number;
  /** Shown below the row when it is selected. */
  detail?: ReactNode;
  /** Open the detail until the viewer picks a row (code being written). */
  autoOpen?: boolean;
};

const TEXT: Record<ThinkingLang, {
  working: Record<ThinkingVariant, string>;
  done: (v: ThinkingVariant, n: number, seconds: number) => string;
  failed: (k: number) => string;
  more: (n: number) => string;
}> = {
  en: {
    working: { steps: "Working", reasoning: "Thinking", search: "Searching the news", coding: "Running code" },
    done: (v, n, s) =>
      v === "reasoning"
        ? `Thought for ${s} ${s === 1 ? "second" : "seconds"}`
        : v === "search"
          ? "Searched the news"
          : v === "coding"
            ? `Ran ${n} ${n === 1 ? "step" : "steps"}`
            : `Ran ${n} ${n === 1 ? "tool" : "tools"}`,
    failed: (k) => `${k} failed`,
    more: (n) => `+${n} more`,
  },
  tr: {
    working: { steps: "Çalışıyor", reasoning: "Düşünüyor", search: "Haberler taranıyor", coding: "Kod çalışıyor" },
    done: (v, n, s) => (v === "reasoning" ? `${s} saniye düşündü` : v === "search" ? "Haberler tarandı" : v === "coding" ? `${n} adım çalıştırıldı` : `${n} araç çalıştırıldı`),
    failed: (k) => `${k} başarısız`,
    more: (n) => `+${n} daha`,
  },
};

const ICON: Record<ThinkingVariant, typeof ListChecks> = { steps: ListChecks, reasoning: AlignLeft, search: Newspaper, coding: SquareTerminal };
const TONES = ["bg-[color:var(--th-accent)]", "bg-[color:var(--th-orange)]", "bg-[color:var(--th-green)]"];
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--th-line-strong)]";

/** 0.4s, 12.3s, 1m 4.0s */
export function formatSeconds(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 100) / 10;
  if (total < 60) return `${total.toFixed(1)}s`;
  return `${Math.floor(total / 60)}m ${(total % 60).toFixed(1)}s`;
}

/** Ticks every 100 ms on its own, so only the number re-renders. */
function Ticker({ from }: { from: number }) {
  const [now, setNow] = useState(from);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [from]);
  return <>{formatSeconds(now - from)}</>;
}

function Spinner() {
  return <span aria-hidden className="th-spin size-3 shrink-0 rounded-full border-[1.5px] border-[color:var(--th-line-strong)] border-t-[color:var(--th-ink-2)]" />;
}

function StatusIcon({ status }: { status: ThinkingRowStatus }) {
  if (status === "running") return <Spinner />;
  if (status === "failed") return <CircleAlert width={14} height={14} strokeWidth={2} aria-hidden className="shrink-0 text-[color:var(--th-red)]" />;
  if (status === "waiting") return <Clock width={14} height={14} strokeWidth={2} aria-hidden className="shrink-0 text-[color:var(--th-ink-3)]" />;
  return <Check width={14} height={14} strokeWidth={2.5} aria-hidden className="shrink-0 text-[color:var(--th-ink-3)]" />;
}

function Dot({ tone }: { tone: string }) {
  return (
    <span aria-hidden className={`flex size-3.5 shrink-0 items-center justify-center rounded-full text-white ${tone}`}>
      <Globe width={9} height={9} strokeWidth={2.5} />
    </span>
  );
}

export default function Thinking({
  variant,
  status,
  rows,
  query,
  more = 0,
  startedAt,
  elapsedMs,
  lang = "en",
  label,
  icon,
  reducedMotion = false,
  className = "",
}: {
  variant: ThinkingVariant;
  status: ThinkingStatus;
  rows: ThinkingRow[];
  /** Search: the query line above the results (or give `kind: "query"` rows). */
  query?: string;
  /** Search: results not listed ("+N more"). */
  more?: number;
  /** While working: when the work began (the header's time ticks from it). */
  startedAt?: number;
  /** When done: how long it took, when known. */
  elapsedMs?: number;
  lang?: ThinkingLang;
  /** Overrides the header label. */
  label?: string;
  /** Overrides the header icon (a neutral icon, never a sparkle). */
  icon?: ReactNode;
  reducedMotion?: boolean;
  className?: string;
}) {
  const working = status === "working";
  const t = TEXT[lang];
  const traceId = useId();
  // The viewer's toggle wins; until then the trace is open while working and folds when done.
  const [manual, setManual] = useState<boolean | null>(null);
  const expanded = manual ?? working;
  // Rows mount on the first open (a stored reply's trace costs nothing until then).
  const [mounted, setMounted] = useState(expanded);
  useEffect(() => {
    if (expanded) setMounted(true);
  }, [expanded]);
  // Rows there at the first open fade up one after another; rows that arrive later fade up at once.
  const firstBatch = useRef<number | null>(null);
  if (mounted && firstBatch.current === null) firstBatch.current = rows.length;
  // The selected row (its detail shows); until the viewer picks one, the rows asking for it (code being written and run).
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const isOpen = (r: ThinkingRow) => (picked !== undefined ? picked === r.id : !!r.autoOpen);

  const failed = rows.filter((r) => r.status === "failed").length;
  const counted = rows.filter((r) => r.kind !== "result").length;
  const seconds = Math.max(1, Math.round((elapsedMs ?? 0) / 1000));
  const head = label ?? (working ? t.working[variant] : t.done(variant, counted, seconds));
  const Icon = ICON[variant];
  const queryRows: ThinkingRow[] = query ? [{ id: "__query", kind: "query", label: query, status: working && !rows.length ? "running" : "done" }] : [];
  const all = [...queryRows, ...rows];

  return (
    <div className={`falcon-thinking flex w-[34rem] max-w-full min-w-0 flex-col ${className}`} data-calm={reducedMotion ? "" : undefined}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={traceId}
        onClick={() => setManual(!expanded)}
        className={`group -mx-1.5 flex w-fit max-w-full min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors duration-100 hover:bg-[color:var(--th-hover-2)] ${FOCUS}`}
      >
        <span aria-hidden className={`shrink-0 ${failed && !working ? "text-[color:var(--th-red)]" : working ? "text-[color:var(--th-ink-2)]" : "text-[color:var(--th-ink-3)]"}`}>
          {icon ?? <Icon width={15} height={15} strokeWidth={1.75} />}
        </span>
        {working ? (
          <span className="th-shimmer min-w-0 truncate text-fs-13 font-medium leading-fs-20">{head}</span>
        ) : (
          <span className="th-fade-in min-w-0 truncate text-fs-13 font-medium leading-fs-20 text-[color:var(--th-ink-2)]">
            {head}
            {failed ? <span className="text-[color:var(--th-red)]">{`, ${t.failed(failed)}`}</span> : null}
          </span>
        )}
        {working && startedAt ? (
          <span className="shrink-0 font-mono text-fs-11.5 tabular-nums text-[color:var(--th-ink-3)]">
            <Ticker from={startedAt} />
          </span>
        ) : !working && elapsedMs && variant !== "reasoning" ? (
          <span className="shrink-0 font-mono text-fs-11.5 tabular-nums text-[color:var(--th-ink-3)]">{formatSeconds(elapsedMs)}</span>
        ) : null}
        <ChevronDown
          width={14}
          height={14}
          strokeWidth={2}
          aria-hidden
          className={`th-chevron shrink-0 text-[color:var(--th-ink-3)] group-hover:text-[color:var(--th-ink-2)] ${expanded ? "rotate-180" : ""}`}
        />
      </button>

      <div
        id={traceId}
        className="th-collapse grid"
        style={{ gridTemplateRows: expanded ? "1fr" : "0fr", opacity: expanded ? 1 : 0, visibility: expanded ? "visible" : "hidden" }}
      >
        <div className="min-h-0 overflow-hidden">
          {mounted ? (
            <div className="relative ml-[7px] mt-1 pl-4">
              <span aria-hidden className="absolute bottom-1.5 left-0 top-0 w-px bg-[color:var(--th-line)]" />
              <ul className="flex min-w-0 flex-col gap-0.5 py-1" aria-label={head}>
                {all.map((row, i) => {
                  const delay = firstBatch.current !== null && i < firstBatch.current ? Math.min(i, 8) * 70 : 0;
                  return (
                    <li key={row.id} className="th-fade-up min-w-0" style={{ animationDelay: `${delay}ms` }}>
                      <Row row={row} variant={variant} index={i} selected={isOpen(row)} onSelect={() => setPicked(isOpen(row) ? null : row.id)} />
                    </li>
                  );
                })}
                {more > 0 && !working ? (
                  <li className="th-fade-in px-1.5 pt-0.5 text-fs-12 leading-fs-18 text-[color:var(--th-ink-3)]">{t.more(more)}</li>
                ) : null}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Row({ row, variant, index, selected, onSelect }: { row: ThinkingRow; variant: ThinkingVariant; index: number; selected: boolean; onSelect: () => void }) {
  const status = row.status ?? "done";
  const isFailed = status === "failed";
  const base = "flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-0.5 text-left";
  const coding = variant === "coding";

  let lead: ReactNode = null;
  if (row.kind === "query") lead = status === "running" ? <Spinner /> : isFailed ? <StatusIcon status="failed" /> : <Search width={14} height={14} strokeWidth={2} aria-hidden className="shrink-0 text-[color:var(--th-ink-3)]" />;
  else if (row.kind === "result") lead = status === "running" ? <Spinner /> : isFailed ? <StatusIcon status="failed" /> : <Dot tone={TONES[index % TONES.length]!} />;
  else if (variant !== "reasoning") lead = <StatusIcon status={status} />;

  const reasoning = variant === "reasoning";
  const labelTone = isFailed ? "text-[color:var(--th-red)]" : reasoning || row.kind === "query" ? "text-[color:var(--th-ink-2)]" : "text-[color:var(--th-ink)]";
  const content = (
    <>
      {lead}
      <span
        className={`text-fs-12.5 leading-fs-20 ${labelTone} ${reasoning ? "min-w-0 whitespace-normal leading-relaxed" : `${coding ? "shrink-0" : "min-w-0 truncate"} ${row.kind === "query" ? "" : "font-medium"}`} ${row.mono ? "font-mono text-fs-12" : ""} ${
          row.href && row.kind === "result" ? "underline-offset-2 group-hover/row:underline" : ""
        }`}
      >
        {row.label}
      </span>
      {row.secondary ? (
        <span className={`text-fs-11.5 leading-fs-18 text-[color:var(--th-ink-3)] ${coding ? "min-w-0 truncate" : "shrink-0"} ${row.secondaryMono ? "font-mono" : ""}`}>{row.secondary}</span>
      ) : null}
      {row.add !== undefined || row.del !== undefined ? (
        <span className="shrink-0 font-mono text-fs-11 tabular-nums">
          {row.add ? <span className="text-[color:var(--th-green)]">+{row.add}</span> : null}
          {row.add && row.del ? " " : null}
          {row.del ? <span className="text-[color:var(--th-red)]">{`−${row.del}`}</span> : null}
        </span>
      ) : null}
      {row.meta || (status === "running" && row.startedAt) ? (
        <span className="ml-auto shrink-0 pl-2 font-mono text-fs-11.5 tabular-nums text-[color:var(--th-ink-3)]" title={row.metaTitle}>
          {row.meta}
          {row.meta && status === "running" && row.startedAt ? " · " : null}
          {status === "running" && row.startedAt ? <Ticker from={row.startedAt} /> : null}
        </span>
      ) : null}
    </>
  );

  const note = row.note ? (
    <p className={`pb-1 pl-[30px] pr-1.5 text-fs-12 leading-fs-18 ${row.noteTone === "quiet" ? "text-[color:var(--th-ink-3)]" : "text-[color:var(--th-red)]"}`}>{row.note}</p>
  ) : null;

  // Every row keeps the link's slot, so the time column lines up whether or not a row has one.
  const slot = <span aria-hidden className="size-6 shrink-0" />;
  // A search result with a link: the whole row opens it.
  if (row.kind === "result" && row.href && !row.detail) {
    return (
      <>
        <div className="flex min-w-0 items-center gap-0.5">
          <a href={row.href} target="_blank" rel="noopener noreferrer" className={`group/row ${base} transition-colors duration-150 hover:bg-[color:var(--th-hover)] ${FOCUS}`}>
            {content}
          </a>
          {slot}
        </div>
        {note}
      </>
    );
  }

  // A link next to a selectable row (a filing it read): its own small button.
  const link = row.href ? (
    <a
      href={row.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${row.label}`}
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[color:var(--th-ink-3)] transition-colors hover:bg-[color:var(--th-hover)] hover:text-[color:var(--th-ink-2)] ${FOCUS}`}
    >
      <ExternalLink width={12} height={12} strokeWidth={2} aria-hidden />
    </a>
  ) : (
    slot
  );

  if (row.detail) {
    return (
      <>
        <div className="flex min-w-0 items-center gap-0.5">
          <button
            type="button"
            aria-expanded={selected}
            onClick={onSelect}
            className={`${base} transition-colors duration-150 ${selected ? "bg-[color:var(--th-inset)]" : "hover:bg-[color:var(--th-hover)]"} ${FOCUS}`}
          >
            {content}
          </button>
          {link}
        </div>
        {note}
        {selected ? <div className="th-fade-in min-w-0 pb-1.5 pt-1">{row.detail}</div> : null}
      </>
    );
  }

  return (
    <>
      <div className="flex min-w-0 items-center gap-0.5">
        <div className={base}>{content}</div>
        {link}
      </div>
      {note}
    </>
  );
}

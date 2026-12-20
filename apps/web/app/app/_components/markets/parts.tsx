"use client";

import type { ReactNode } from "react";
import { FalconMark } from "../lab/FalconMark";

/** The Markets page's shared pieces: the card, its heading, the Demo tag and number formats. */

export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

export function Card({ label, className = "", dashed = false, children }: { label: string; className?: string; dashed?: boolean; children: ReactNode }) {
  return (
    <section aria-label={label} className={`min-w-0 rounded-xl border bg-surface p-4 sm:px-5 ${dashed ? "border-dashed border-line/[0.18]" : "border-line/[0.08]"} ${className}`}>
      {children}
    </section>
  );
}

export function CardTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="text-fs-15 font-semibold text-fore">{children}</h2>
      {right ? <div className="flex items-center gap-2 text-fs-12 text-quiet">{right}</div> : null}
    </div>
  );
}

/** Marks a section or column whose content is sample data, not a live source yet. */
export function DemoTag({ title = "Sample data until Falcon's source for this is connected" }: { title?: string }) {
  return (
    <span title={title} className="rounded-md bg-caution/[0.14] px-1.5 py-0.5 text-fs-10 font-semibold uppercase tracking-[0.04em] text-caution">
      Demo
    </span>
  );
}

/** A "Why?" button: opens Falcon AI with a question already written (lib/markets/ask.ts). */
export function AskWhy({
  label = "Why?",
  onClick,
  className = "",
  title,
  variant = "link",
}: {
  label?: string;
  onClick: () => void;
  className?: string;
  title?: string;
  /** "chip": a small bordered button that stands out in a table or a header; "link": text only, inside a note. */
  variant?: "link" | "chip";
}) {
  const look =
    variant === "chip"
      ? "rounded-md border border-iris/30 bg-iris/[0.08] px-2 text-iris hover:border-iris/60 hover:bg-iris/[0.16] dark:border-iris/40 dark:bg-iris/[0.14] dark:hover:border-iris/70 dark:hover:bg-iris/[0.24]"
      : "rounded-md px-1.5 text-iris hover:bg-iris/[0.08]";
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? "Ask Falcon AI; the question opens ready to send"}
      className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap text-fs-11.5 font-medium transition-colors ${look} ${FOCUS} ${className}`}
    >
      <FalconMark size={12} strokeWidth={1.8} />
      {label}
    </button>
  );
}

/** "In your portfolio · NVDA", "Yours". */
export function YoursTag({ children }: { children: ReactNode }) {
  return <span className="rounded-md bg-iris/[0.1] px-2 py-0.5 text-fs-11 font-semibold text-iris">{children}</span>;
}

const MINUS = "\u2212";

/** 7,301.33; 94,120 for big round values. */
export function num(v: number, digits = 2): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", MINUS);
}

/** +1.46%, −0.20%; "–" when unknown. */
export function pct(v: number | null, digits = 2): string {
  if (v === null) return "–";
  const r = Number(v.toFixed(digits));
  return `${r > 0 ? "+" : r < 0 ? MINUS : ""}${Math.abs(r).toFixed(digits)}%`;
}

/** +104.73, −12.10. */
export function signed(v: number | null, digits = 2): string {
  if (v === null) return "–";
  const r = Number(v.toFixed(digits));
  return `${r > 0 ? "+" : r < 0 ? MINUS : ""}${Math.abs(r).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Green up, red down, quiet when it rounds to zero. */
export function tone(v: number | null, digits = 2): string {
  if (v === null) return "text-quiet";
  const r = Number(v.toFixed(digits));
  return r > 0 ? "text-up" : r < 0 ? "text-down" : "text-quiet";
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });

/**
 * A session's next change in the viewer's own time zone and clock style (the
 * browser's region: "17:30" in Istanbul, "5:30 PM" in New York): "opens 17:30 ·
 * in 2h 58m" within a day, "opens Mon 17:30" further out.
 */
export function sessionText(s: { state: "open" | "pre" | "closed"; nextChangeMs: number }, nowMs: number): string {
  const word = s.state === "open" ? "Open" : s.state === "pre" ? "Pre-market" : "Closed";
  const verb = s.state === "open" ? "closes" : "opens";
  const at = new Date(s.nextChangeMs);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
  const left = s.nextChangeMs - nowMs;
  const sameDay = at.toDateString() === new Date(nowMs).toDateString();
  if (left < 24 * 3_600_000) return `${word} · ${verb} ${sameDay ? "" : "tomorrow "}${time} · in ${countdown(left)}`;
  return `${word} · ${verb} ${WEEKDAY.format(at)} ${time}`;
}

function countdown(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return !h ? `${m}m` : m ? `${h}h ${m}m` : `${h}h`;
}

/** The viewer's time zone, for a tooltip ("Europe/Istanbul"). */
export function viewerZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** 51.0M, 932K. */
export function compact(v: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
}

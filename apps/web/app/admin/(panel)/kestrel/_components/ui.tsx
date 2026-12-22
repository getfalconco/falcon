/**
 * Small server-rendered pieces of the Kestrel panel, in the admin's own
 * tokens (text-fore, text-quiet, line, StatusBadge). Times show in
 * Europe/Istanbul with UTC on hover.
 */

import Link from "next/link";
import { StatusBadge, type BadgeStatus } from "@/components/ui/status-badge";
import { DISPLAY_TZ } from "@/lib/kestrel/config";
import type { Banner } from "@/lib/kestrel/health";

const IST = new Intl.DateTimeFormat("en-GB", { timeZone: DISPLAY_TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const IST_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: DISPLAY_TZ, day: "2-digit", month: "short", year: "numeric" });

export function utcLabel(iso: string): string {
  return `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** An instant in Istanbul time, UTC in the tooltip. */
export function When({ iso, empty = "none" }: { iso: string | null | undefined; empty?: string }) {
  if (!iso) return <span className="text-faint">{empty}</span>;
  return (
    <time dateTime={iso} title={utcLabel(iso)} className="whitespace-nowrap tabular-nums">
      {IST.format(new Date(iso))}
    </time>
  );
}

/** A calendar date (YYYY-MM-DD, New York trading day) as written, no time zone shift. */
export function Day({ ymd }: { ymd: string | null | undefined }) {
  if (!ymd) return <span className="text-faint">none</span>;
  return (
    <time dateTime={ymd} title={`${ymd} (New York trading day)`} className="whitespace-nowrap tabular-nums">
      {IST_DAY.format(new Date(`${ymd}T12:00:00Z`))}
    </time>
  );
}

export function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <h2 className="text-fs-13 font-medium text-fore">{title}</h2>
        {right ? <div className="text-fs-11.5 text-quiet">{right}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function Banners({ items, base, preview }: { items: readonly Banner[]; base: string; preview: boolean }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Alerts">
      {items.map((b) => (
        <li
          key={b.key}
          role={b.level === "red" ? "alert" : undefined}
          className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-fs-12.5 ${
            b.level === "red" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <span>{b.text}</span>
          {b.href ? (
            <Link href={withPreview(`${base}/${b.href}`, preview)} className="shrink-0 underline underline-offset-2">
              View
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-line/[0.12] bg-line/[0.03] px-3 py-2 text-fs-12 text-quiet">{children}</p>;
}

export function Flash({ ok, text }: { ok: boolean; text: string }) {
  return (
    <p role="status" className={`rounded-lg border px-3 py-2 text-fs-12.5 ${ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
      {text}
    </p>
  );
}

export const TABLE_WRAP = "overflow-x-auto rounded-lg border border-line/[0.1]";
export const TABLE = "w-full text-fs-12.5";
export const THEAD_ROW = "border-b border-line/[0.1] text-left text-fs-11.5 text-quiet";
export const TH = "h-8 whitespace-nowrap px-2.5 font-medium";
export const TD = "px-2.5 py-1.5 align-top";
export const NUM = "text-right tabular-nums";
export const ROW = "border-b border-line/[0.06] last:border-0";

export function Empty({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className="h-14 px-3 text-center text-quiet">
        {text}
      </td>
    </tr>
  );
}

const RUN_BADGE: Record<string, { status: BadgeStatus; label: string }> = {
  ok: { status: "success", label: "OK" },
  failed: { status: "failed", label: "Failed" },
  partial: { status: "pending", label: "Partial" },
  running: { status: "in-progress", label: "Running" },
  missed: { status: "failed", label: "Missed" },
  none: { status: "expired", label: "No runs" },
};

export function RunBadge({ status }: { status: string }) {
  const b = RUN_BADGE[status] ?? { status: "expired" as const, label: status };
  return <StatusBadge status={b.status} label={b.label} />;
}

export function LevelBadge({ level }: { level: "ok" | "warn" | "red" | "no_reader" | "no_data" }) {
  const b: Record<typeof level, { status: BadgeStatus; label: string }> = {
    ok: { status: "success", label: "Fresh" },
    warn: { status: "pending", label: "Late" },
    red: { status: "failed", label: "Stale" },
    no_reader: { status: "expired", label: "No reader" },
    no_data: { status: "expired", label: "No data" },
  };
  return <StatusBadge status={b[level].status} label={b[level].label} />;
}

export const usd = (n: number, digits = 2) => `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const int = (n: number) => n.toLocaleString("en-US");
export const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;

export function withPreview(href: string, preview: boolean): string {
  if (!preview) return href;
  return `${href}${href.includes("?") ? "&" : "?"}preview=1`;
}

/** Inputs and buttons in the admin's plain style. */
export const INPUT = "h-8 rounded-md border border-line/[0.14] bg-surface px-2 text-fs-12.5 text-fore";
export const BUTTON = "h-8 rounded-md border border-line/[0.14] bg-surface px-3 text-fs-12.5 font-medium text-fore hover:bg-line/[0.04] disabled:cursor-not-allowed disabled:opacity-50";

export function Pre({ children }: { children: string }) {
  return <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line/[0.1] bg-line/[0.02] p-3 font-mono text-fs-11 leading-[1.5] text-fore-2">{children}</pre>;
}

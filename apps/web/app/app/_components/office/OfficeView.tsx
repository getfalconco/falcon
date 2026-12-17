"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import {
  Activity01Icon,
  Add01Icon,
  ArrowDataTransferHorizontalIcon,
  Building03Icon,
  Database01Icon,
  Globe02Icon,
  Home01Icon,
  JusticeScale01Icon,
  MathIcon,
  MicroscopeIcon,
  PieChartIcon,
  Presentation01Icon,
  Settings02Icon,
  Shield01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { DEPARTMENTS, type DepartmentId } from "../../../../../../packages/engine/src/fund/roster.ts";
import { ICON_STROKE } from "@/components/ui/field-styles";
import { ActivityPage } from "./ActivityPage";

/**
 * The Office view (rail item "Office"), where the hedge fund office is being
 * built. No page header. On its own it is two frames side by side (`frame`,
 * the main panel's frame from Workspace.tsx): the left pane and an empty
 * content frame, 8px apart; in a split pane both sit in that pane. The pane lists Overview and Activity, the fund's departments
 * (roster order, packages/engine/src/fund/roster.ts) and the funds. Picking a
 * row only selects it for now. The selection and which groups are closed are
 * kept in this browser (STORE_KEY). Below COMPACT_BELOW px of view width (split
 * view, small windows) the pane shrinks to its icons, with names as tooltips.
 */

type HugeIcon = typeof Home01Icon;

/** What the pane selects: a top row, a department, or a fund. */
type OfficeItem = "overview" | "activity" | `dept:${DepartmentId}` | "fund:falcon";
type Group = "departments" | "funds";
type Saved = { item: OfficeItem; closed: Group[] };

const STORE_KEY = "falcon.office.v1";
const DEFAULT: Saved = { item: "fund:falcon", closed: [] };
const COMPACT_BELOW = 900;
const PANE_WIDTH = 220;
const PANE_COMPACT = 56;

const DEPT_ICON: Record<DepartmentId, HugeIcon> = {
  data: Database01Icon,
  research: MicroscopeIcon,
  quant: MathIcon,
  macro: Globe02Icon,
  pm: PieChartIcon,
  committee: UserGroupIcon,
  risk: Shield01Icon,
  trading: ArrowDataTransferHorizontalIcon,
  operations: Settings02Icon,
  ir: Presentation01Icon,
  compliance: JusticeScale01Icon,
};

const ITEMS = new Set<string>(["overview", "activity", "fund:falcon", ...DEPARTMENTS.map((d) => `dept:${d.id}`)]);

function readSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as Partial<Saved> | null;
    if (!raw) return DEFAULT;
    const item = typeof raw.item === "string" && ITEMS.has(raw.item) ? (raw.item as OfficeItem) : DEFAULT.item;
    const closed = Array.isArray(raw.closed) ? raw.closed.filter((g): g is Group => g === "departments" || g === "funds") : [];
    return { item, closed };
  } catch {
    return DEFAULT;
  }
}

function writeSaved(saved: Saved) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(saved));
  } catch {
    // Storage blocked: the pane starts from the default next visit.
  }
}

function Glyph({ icon, size = 16 }: { icon: HugeIcon; size?: number }) {
  return <HugeiconsIcon icon={icon} size={32} strokeWidth={ICON_STROKE} color="currentColor" className="shrink-0" style={{ width: size, height: size }} aria-hidden />;
}

const MOTION = "duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

/** `frame`: the main panel's frame classes; given, the pane and the content each get one. */
export function OfficeView({ frame }: { frame?: string }) {
  const [saved, setSaved] = useState<Saved>(DEFAULT);
  useEffect(() => setSaved(readSaved()), []);
  const update = useCallback((fn: (s: Saved) => Saved) => {
    setSaved((prev) => {
      const next = fn(prev);
      writeSaved(next);
      return next;
    });
  }, []);
  const select = (item: OfficeItem) => update((s) => ({ ...s, item }));
  const toggle = (group: Group) =>
    update((s) => ({ ...s, closed: s.closed.includes(group) ? s.closed.filter((g) => g !== group) : [...s.closed, group] }));

  // Compact (icons only) while the view is narrower than COMPACT_BELOW.
  const rootRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setCompact(el.getBoundingClientRect().width < COMPACT_BELOW);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const row = (item: OfficeItem, label: string, icon: HugeIcon) => {
    const on = saved.item === item;
    return (
      <li key={item}>
        <button
          type="button"
          onClick={() => select(item)}
          aria-current={on ? "page" : undefined}
          aria-label={compact ? label : undefined}
          title={compact ? label : undefined}
          className={`flex h-8 items-center gap-2.5 rounded-lg text-left text-fs-14 font-medium transition-colors ${FOCUS} ${
            compact ? "mx-auto w-8 justify-center" : "w-full px-2.5"
          } ${on ? "bg-line/[0.06] text-fore" : "text-fore-3 hover:bg-line/[0.04] hover:text-fore"}`}
        >
          <span className={on ? "text-fore" : "text-quiet"}>
            <Glyph icon={icon} />
          </span>
          {compact ? null : <span className="min-w-0 truncate">{label}</span>}
        </button>
      </li>
    );
  };

  const group = (id: Group, label: string, children: ReactNode) => {
    const open = !saved.closed.includes(id);
    return (
      <section aria-label={label} className="mt-1">
        {compact ? (
          <span aria-hidden className="mx-auto my-2 block h-px w-6 bg-line/[0.1]" />
        ) : (
          <button
            type="button"
            onClick={() => toggle(id)}
            aria-expanded={open}
            className={`group/label flex h-7 items-center gap-1 rounded-md px-2.5 text-fs-12 font-medium text-quiet transition-colors hover:text-fore ${FOCUS}`}
          >
            {label}
            <ChevronDown width={12} height={12} strokeWidth={ICON_STROKE} className={`transition-transform ${MOTION} ${open ? "" : "-rotate-90"}`} aria-hidden />
          </button>
        )}
        {/* Always mounted, so opening and closing animate (rows from 0fr to 1fr, with a fade); closed, nothing inside takes focus. */}
        <div
          ref={(el) => {
            el?.toggleAttribute("inert", !(open || compact));
          }}
          className={`grid transition-[grid-template-rows,opacity] ${MOTION} ${open || compact ? "opacity-100" : "opacity-0"}`}
          style={{ gridTemplateRows: open || compact ? "1fr" : "0fr" }}
        >
          <div className="min-h-0 overflow-hidden">{children}</div>
        </div>
      </section>
    );
  };

  const fundOn = saved.item === "fund:falcon";

  return (
    <div ref={rootRef} className={`flex min-h-0 min-w-0 flex-1 ${frame ? "gap-2" : ""}`}>
      <nav
        aria-label="Office"
        className={`${frame ?? "flex flex-col"} shrink-0 overflow-y-auto overflow-x-hidden px-2 py-3 transition-[width] duration-200 ease-out motion-reduce:transition-none`}
        style={{ width: compact ? PANE_COMPACT : PANE_WIDTH }}
      >
        <ul className="flex flex-col gap-px">
          {row("overview", "Overview", Home01Icon)}
          {row("activity", "Activity", Activity01Icon)}
        </ul>

        <span aria-hidden className={`my-2 h-px bg-line/[0.08] ${compact ? "mx-auto w-6" : "mx-2.5"}`} />

        {group(
          "departments",
          "Departments",
          <ul className="flex flex-col gap-px pt-0.5">{DEPARTMENTS.map((d) => row(`dept:${d.id}`, d.name, DEPT_ICON[d.id]))}</ul>,
        )}

        {group(
          "funds",
          "Funds",
          <ul className={`flex flex-col gap-1.5 pt-1 ${compact ? "" : "px-0.5"}`}>
            <li>
              <button
                type="button"
                onClick={() => select("fund:falcon")}
                aria-current={fundOn ? "page" : undefined}
                aria-label={compact ? "Falcon Fund" : undefined}
                title={compact ? "Falcon Fund" : undefined}
                className={`relative flex h-9 items-center gap-2.5 overflow-hidden rounded-lg border text-left text-fs-14 font-medium transition-colors ${FOCUS} ${
                  compact ? "mx-auto w-9 justify-center" : "w-full px-2.5"
                } ${fundOn ? "border-iris/25 bg-iris/[0.08] text-fore" : "border-line/[0.08] bg-surface text-fore-3 hover:text-fore"}`}
              >
                <span className={fundOn ? "text-iris" : "text-quiet"}>
                  <Glyph icon={Building03Icon} />
                </span>
                {compact ? null : <span className="min-w-0 truncate">Falcon Fund</span>}
                {fundOn ? <span aria-hidden className="absolute inset-y-0 right-0 w-[3px] bg-iris" /> : null}
              </button>
            </li>
            <li>
              <div
                aria-disabled
                title={compact ? "New fund" : undefined}
                className={`flex h-9 cursor-default select-none items-center gap-2.5 rounded-lg border border-dashed border-line/[0.12] text-fs-14 font-medium text-quiet-2 ${
                  compact ? "mx-auto w-9 justify-center" : "w-full px-2.5"
                }`}
              >
                <Glyph icon={Add01Icon} />
                {compact ? null : <span className="min-w-0 truncate">New fund</span>}
              </div>
            </li>
          </ul>,
        )}
      </nav>

      {/* The selected page's content; only Activity has one so far, the rest stay empty. */}
      <div className={`${frame ?? ""} flex min-h-0 min-w-0 flex-1 flex-col`}>{saved.item === "activity" ? <ActivityPage /> : null}</div>
    </div>
  );
}

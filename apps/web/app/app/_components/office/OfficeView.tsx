"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import {
  Activity01Icon,
  ArrowDataTransferHorizontalIcon,
  Briefcase01Icon,
  Building03Icon,
  CheckListIcon,
  Database01Icon,
  Files01Icon,
  Globe02Icon,
  Home01Icon,
  JusticeScale01Icon,
  Mail01Icon,
  MathIcon,
  MicroscopeIcon,
  PieChartIcon,
  Settings02Icon,
  Shield01Icon,
  TestTube01Icon,
  Tick02Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { DepartmentId } from "../../../../../../packages/engine/src/fund/roster.ts";
import { ICON_STROKE } from "@/components/ui/field-styles";
import { DEFAULT_FUND, FUNDS, fundDepartments, type OfficeFund } from "./funds";

/**
 * The Office view (rail item "Office"), where the hedge fund office is being
 * built. No page header. On its own it is two frames side by side (`frame`,
 * the main panel's frame from Workspace.tsx): the left pane and an empty
 * content frame, 8px apart; in a split pane both sit in that pane.
 *
 * The pane starts with the fund switcher (the selected fund and a menu of the
 * funds, ./funds.ts); everything under it belongs to that fund: Overview,
 * Portfolio, Activity, Documents, Experiment, Rules, then the fund's own
 * departments (a collapsible group). Picking a row only selects it for now.
 * The fund, the row and whether Departments is closed are kept in this
 * browser (STORE_KEY). Below COMPACT_BELOW px of view width (split view, small
 * windows) the pane shrinks to its icons, with names as tooltips.
 */

type HugeIcon = typeof Home01Icon;

type Page = "overview" | "portfolio" | "activity" | "documents" | "experiment" | "rules";
/** What the pane selects: a page or one of the fund's departments. */
type OfficeItem = Page | `dept:${DepartmentId}`;
type Group = "departments";
type Saved = { fund: string; item: OfficeItem; closed: Group[] };

const STORE_KEY = "falcon.office.v1";
const DEFAULT: Saved = { fund: DEFAULT_FUND.id, item: "overview", closed: [] };
const COMPACT_BELOW = 900;
const PANE_WIDTH = 220;
const PANE_COMPACT = 56;

const PAGES: readonly { id: Page; label: string; icon: HugeIcon }[] = [
  { id: "overview", label: "Overview", icon: Home01Icon },
  { id: "portfolio", label: "Portfolio", icon: Briefcase01Icon },
  { id: "activity", label: "Activity", icon: Activity01Icon },
  { id: "documents", label: "Documents", icon: Files01Icon },
  { id: "experiment", label: "Experiment", icon: TestTube01Icon },
  { id: "rules", label: "Rules", icon: CheckListIcon },
];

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
  ir: Mail01Icon,
  compliance: JusticeScale01Icon,
};

const fundOf = (id: string): OfficeFund => FUNDS.find((f) => f.id === id) ?? DEFAULT_FUND;

/** The row if the fund has it, else Overview (a department the fund does not staff). */
function itemIn(fund: OfficeFund, item: string): OfficeItem {
  if (PAGES.some((p) => p.id === item)) return item as Page;
  if (item.startsWith("dept:") && fund.departments.includes(item.slice(5) as DepartmentId)) return item as OfficeItem;
  return "overview";
}

function readSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as Partial<Saved> | null;
    if (!raw) return DEFAULT;
    const fund = fundOf(typeof raw.fund === "string" ? raw.fund : DEFAULT.fund);
    const item = itemIn(fund, typeof raw.item === "string" ? raw.item : DEFAULT.item);
    const closed = Array.isArray(raw.closed) ? raw.closed.filter((g): g is Group => g === "departments") : [];
    return { fund: fund.id, item, closed };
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

/** A fund's logo: a small accent square with a building. */
function FundMark({ size = 20 }: { size?: number }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-md bg-iris text-white" style={{ width: size, height: size }}>
      <Glyph icon={Building03Icon} size={Math.round(size * 0.6)} />
    </span>
  );
}

const MOTION = "duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

/** The fund switcher at the top of the pane; its menu is fixed to the window, so the pane's frame never clips it. */
function FundSwitcher({ fund, compact, onPick }: { fund: OfficeFund; compact: boolean; onPick: (id: string) => void }) {
  const [menu, setMenu] = useState<{ left: number; top: number; width: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !buttonRef.current?.contains(t)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      }
    };
    const onResize = () => close(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menu, close]);

  const toggle = () => {
    if (menu) return close(false);
    const r = buttonRef.current?.getBoundingClientRect();
    // As wide as the switcher row (200px at least, for the compact pane's square).
    if (r) setMenu({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 200) });
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        aria-label={compact ? `${fund.name}, switch fund` : undefined}
        title={compact ? fund.name : undefined}
        className={`flex h-9 items-center gap-2 rounded-lg text-left transition-colors hover:bg-line/[0.04] ${FOCUS} ${
          compact ? "mx-auto w-9 justify-center" : "w-full px-2"
        } ${menu ? "bg-line/[0.04]" : ""}`}
      >
        <FundMark />
        {compact ? null : (
          <>
            <span className="min-w-0 truncate text-fs-14 font-semibold text-fore">{fund.name}</span>
            <ChevronDown width={14} height={14} strokeWidth={ICON_STROKE} className={`shrink-0 text-quiet transition-transform ${MOTION} ${menu ? "rotate-180" : ""}`} aria-hidden />
          </>
        )}
      </button>
      {menu ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Funds"
          className="fixed z-[90] rounded-xl border border-line/[0.08] bg-surface p-1 shadow-[0_8px_28px_rgba(0,0,0,0.12)]"
          style={{ left: menu.left, top: menu.top, width: menu.width }}
        >
          <div className="px-2 pb-1 pt-1.5 text-fs-12 font-medium text-quiet">Funds</div>
          {FUNDS.map((f) => {
            const on = f.id === fund.id;
            return (
              <button
                key={f.id}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                onClick={() => {
                  onPick(f.id);
                  close(true);
                }}
                className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-fs-14 font-medium text-fore transition-colors hover:bg-line/[0.05] ${FOCUS}`}
              >
                <FundMark />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                {on ? (
                  <span className="text-fore-3">
                    <Glyph icon={Tick02Icon} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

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
  const fund = fundOf(saved.fund);
  const select = (item: OfficeItem) => update((s) => ({ ...s, item }));
  const pickFund = (id: string) => update((s) => ({ ...s, fund: id, item: itemIn(fundOf(id), s.item) }));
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
            className={`flex h-7 items-center gap-1 rounded-md px-2.5 text-fs-12 font-medium text-quiet transition-colors hover:text-fore ${FOCUS}`}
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

  return (
    <div ref={rootRef} className={`flex min-h-0 min-w-0 flex-1 ${frame ? "gap-2" : ""}`}>
      <nav
        aria-label="Office"
        className={`${frame ?? "flex flex-col"} shrink-0 transition-[width] duration-200 ease-out motion-reduce:transition-none`}
        style={{ width: compact ? PANE_COMPACT : PANE_WIDTH }}
      >
        <div className="shrink-0 px-2 pt-3">
          <FundSwitcher fund={fund} compact={compact} onPick={pickFund} />
        </div>
        <span aria-hidden className={`my-2 h-px shrink-0 bg-line/[0.08] ${compact ? "mx-auto w-6" : "mx-4"}`} />
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
          <ul className="flex flex-col gap-px">{PAGES.map((p) => row(p.id, p.label, p.icon))}</ul>
          {group(
            "departments",
            "Departments",
            <ul className="flex flex-col gap-px pt-0.5">{fundDepartments(fund).map((d) => row(`dept:${d.id}`, d.name, DEPT_ICON[d.id]))}</ul>,
          )}
        </div>
      </nav>

      {/* The selected page's content goes here; empty for now. */}
      <div className={`${frame ?? ""} min-h-0 min-w-0 flex-1`} />
    </div>
  );
}

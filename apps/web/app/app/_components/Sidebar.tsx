"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode, SVGProps } from "react";
import { ChevronDown, Columns2, LineChart, LogOut, MessageSquareText, PanelLeft, X, Zap } from "lucide-react";
import { Blockchain01Icon, DashboardSquare03Icon, MarketAnalysisIcon, PlugIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import BrandMark from "../../components/BrandMark";
import type { TabKind } from "@/lib/workspace/layout";
import type { Icon } from "./shell/ui";
import { useOptionalDragDock, type DragPayload } from "./split/dnd";
import { FIELD_SURFACE, ICON_STROKE } from "@/components/ui/field-styles";

/**
 * Desktop left rail on the gray page. Two modes:
 *
 * - With `app` (the member app): a full-height sidebar, expanded with labels
 *   unless the member collapses it to icons (56px) with the button in its
 *   header. Top to bottom: the Falcon mark and wordmark with that button, the
 *   workspace selector (off for now), the views (Dashboard, Markets, Falcon AI),
 *   then the account row (its menu holds Settings and Sign out). The first view
 *   starts PANEL_TOP below the rail's top, where the main panel beside it starts.
 * - Without (the admin): icons only (56px); hovering or tabbing into it
 *   grows it in place to the full sidebar (the main area narrows to make
 *   room), under a small heading.
 *
 * Both list The workspace's views (`items`, from RAILS) and the account
 * row at the bottom (left out with `account={false}`). With `split`, each
 * item has a round split button on the rail's edge; the two items on screen in split view keep
 * theirs, marked in violet. An item with `sub` (Dashboard: Today, Metrics)
 * lists its pages under it, indented beside a thin guide line: in the app
 * the group opens and closes with the chevron after its name (open by
 * default); in the admin it lists them while one of them is current.
 * `pinned` holds the admin's rail open.
 *
 * Icons: lucide at ICON_STROKE (2), rounded caps and joins, one set across
 * the rail and the top bar (the Dashboard's is Hugeicons' DashboardSquare03).
 */

export type NavId = "dashboard" | "metrics" | "markets" | "sightings" | "strategy" | "office" | "integrations";

/**
 * ICON_STROKE: stroke for the rail's and the top bar's icons (lucide's 2, rounded caps and joins).
 * FIELD_SURFACE: the surface of the sidebar's Search field, shared with the Today composer so they stay identical.
 * Both live in components/ui/field-styles.ts, which the login email field shares.
 */
export { FIELD_SURFACE, ICON_STROKE };

export const TAB_ICON: Record<TabKind, Icon> = {
  dashboard: DashboardIcon,
  metrics: DashboardIcon,
  markets: MarketsIcon,
  office: OfficeIcon,
  integrations: IntegrationsIcon,
  ticker: LineChart,
  sighting: Zap,
  strategy: MessageSquareText,
};

/**
 * One rail button (the admin's rail uses the same shape, app/admin/_components/AdminShell.tsx).
 * `sub` lists pages nested under it, without icons; clicking the item itself
 * goes to the first of them, so its id is usually the first page's id.
 */
export type RailItem<T extends string = string> = { id: T; label: string; icon: Icon; sub?: readonly { id: T; label: string }[] };

/**
 * The Dashboard's rail icon: Hugeicons' DashboardSquare03 from the free
 * stroke-rounded set (@hugeicons/core-free-icons, vector paths on a 24-unit
 * grid), drawn by @hugeicons/react at size 32 and fitted by CSS into the
 * rail's 16px slot like the lucide icons, in the current text color. The
 * stroke is ICON_STROKE in grid units, so the size does not thin it.
 */
export function DashboardIcon({ width = 16, className }: SVGProps<SVGSVGElement>) {
  return (
    <HugeiconsIcon
      icon={DashboardSquare03Icon}
      size={32}
      strokeWidth={ICON_STROKE}
      color="currentColor"
      className={className}
      style={{ width: Number(width), height: Number(width) }}
      aria-hidden
    />
  );
}

/** The Markets rail icon: Hugeicons' MarketAnalysis (free stroke-rounded set), drawn and fitted like DashboardIcon. */
export function MarketsIcon({ width = 16, className }: SVGProps<SVGSVGElement>) {
  return (
    <HugeiconsIcon
      icon={MarketAnalysisIcon}
      size={32}
      strokeWidth={ICON_STROKE}
      color="currentColor"
      className={className}
      style={{ width: Number(width), height: Number(width) }}
      aria-hidden
    />
  );
}

/** The Office rail icon: Hugeicons' Blockchain01 (free stroke-rounded set), drawn and fitted like DashboardIcon. */
export function OfficeIcon({ width = 16, className }: SVGProps<SVGSVGElement>) {
  return (
    <HugeiconsIcon
      icon={Blockchain01Icon}
      size={32}
      strokeWidth={ICON_STROKE}
      color="currentColor"
      className={className}
      style={{ width: Number(width), height: Number(width) }}
      aria-hidden
    />
  );
}

/** The Integrations rail icon: Hugeicons' Plug (free stroke-rounded set), drawn and fitted like DashboardIcon. */
export function IntegrationsIcon({ width = 16, className }: SVGProps<SVGSVGElement>) {
  return (
    <HugeiconsIcon
      icon={PlugIcon}
      size={32}
      strokeWidth={ICON_STROKE}
      color="currentColor"
      className={className}
      style={{ width: Number(width), height: Number(width) }}
      aria-hidden
    />
  );
}

export const NAV: RailItem<NavId>[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    icon: DashboardIcon,
    sub: [
      { id: "dashboard", label: "Today" },
      { id: "metrics", label: "Metrics" },
    ],
  },
  { id: "markets", label: "Markets", icon: MarketsIcon },
  { id: "sightings", label: "Sightings", icon: Zap },
  { id: "strategy", label: "Falcon AI", icon: MessageSquareText },
  { id: "office", label: "Office", icon: OfficeIcon },
];

/**
 * The workspace rail: NAV without Sightings, which opens from See all on the Dashboard.
 * Integrations has no rail item: it opens from the Today page's connect card.
 */
export const RAILS = {
  portfolio: NAV.filter((n) => n.id !== "sightings"),
};

/** The view a nav item shows ("dashboard" is Today); Strategy Lab depends on which strategy, so it has none. */
export function navTarget(id: NavId): string | null {
  return id === "strategy" ? null : id;
}

/**
 * The light guide line beside a group's pages, with a dark segment beside the
 * current one (`at`, -1 for none) that glides from page to page.
 */
function GuideLine({ at }: { at: number }) {
  const last = useRef(Math.max(0, at));
  if (at >= 0) last.current = at;
  return (
    <li aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-px list-none bg-line/[0.12]">
      <span
        className={`absolute left-[-0.25px] top-0 w-[1.5px] rounded-full bg-fore transition-[transform,opacity] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${
          at >= 0 ? "opacity-100" : "opacity-0"
        }`}
        style={{ height: APP_SUB_STEP - 1, transform: `translateY(${last.current * APP_SUB_STEP}px)` }}
      />
    </li>
  );
}

/**
 * The workspace beside the Falcon wordmark (expanded rail only): a placeholder
 * logo, a small rounded square drawn here, and the name "Acme". Static for now;
 * a workspace switcher can take its place later.
 */
function WorkspaceChip() {
  return (
    <span className="ml-1.5 flex shrink-0 items-center gap-1.5 select-none">
      <span aria-hidden className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px] bg-fore text-paper">
        <svg viewBox="0 0 12 12" width={10} height={10} fill="currentColor">
          <path d="M6 1.75 10.5 10H1.5z" />
        </svg>
      </span>
      <span className="text-fs-13 font-medium text-quiet">Acme</span>
    </span>
  );
}

export type OpenItem = { id: string; kind: TabKind; title: string; ticker?: string };

const ACCENT = "rgb(var(--f-iris))";
const COLLAPSED = 56;
const EXPANDED = 200;
/** The app's sidebar is a little wider: it holds the workspace name. */
const APP_EXPANDED = 218;

type Tip = { text: string; x: number; y: number; arrow: boolean } | null;

/** One dark tooltip for the whole rail, fixed so the scrolling list never clips it. */
function useTip() {
  const [tip, setTip] = useState<Tip>(null);
  const show = useCallback((el: HTMLElement, text: string, arrow = true) => {
    const r = el.getBoundingClientRect();
    setTip({ text, x: r.right + 8, y: r.top + r.height / 2, arrow });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  return { tip, show, hide };
}

function TipBubble({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div role="tooltip" className="pointer-events-none fixed z-[95] -translate-y-1/2" style={{ left: tip.x, top: tip.y }}>
      {tip.arrow ? <span className="absolute -left-1 top-1/2 h-2 w-2 -translate-y-1/2 rotate-45 bg-solid" aria-hidden /> : null}
      <span className="relative block whitespace-nowrap rounded-md bg-solid px-2 py-1 text-fs-12 font-medium text-paper">{tip.text}</span>
    </div>
  );
}

/** The app's sidebar motion: a quick ease-out for its width, its groups and the chevron. */
const APP_MOTION = "duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none";

/** Labels stay mounted and fade (clipped by the width), so nothing pops in or out while the rail animates. */
const LABEL_FADE = "transition-opacity duration-200 ease-out motion-reduce:transition-none";
const LABEL = `min-w-0 truncate ${LABEL_FADE}`;

/** A page nested under a rail item: indented, no icon, a soft gray pill when current. */
const SUB_ROW = "flex h-8 w-full items-center rounded-lg pl-2.5 pr-3 text-left text-fs-14 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20";
/** The app's nested page: shorter, beside the guide line; medium weight like the rows above, whether current or not. */
const APP_SUB_ROW = "flex h-7 w-full items-center rounded-md pl-2.5 pr-3 text-left text-fs-14 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20";

const ROW = "flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-fs-14 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20";
/** The app's rows are a little tighter, as in a document sidebar. */
/** The app's nested rows: 28px tall, 1px apart; the guide line's dark segment moves by this step. */
const APP_SUB_STEP = 29;
const APP_ROW = `flex h-8 items-center gap-2.5 overflow-hidden rounded-lg text-left text-fs-14 font-medium outline-none transition-[width,margin,padding,color,background-color] ${APP_MOTION} focus-visible:ring-2 focus-visible:ring-line/20`;
/**
 * The app's rail icons are 18px. Expanded, a row spans the rail with the icon
 * 11px in; collapsed, it is a 32px square centered in the 40px column, icon 7px
 * in. Either way the icon's center stays on the rail's axis (8 + 11 + 9 = 28,
 * half of the collapsed 56px), where the Falcon mark and the account avatar sit.
 */
const APP_ICON = 18;
const appRowBox = (expanded: boolean) => (expanded ? "ml-0 w-full px-[11px]" : "ml-1 w-8 px-[7px]");

/**
 * The app's rail header is 56px with the Falcon mark centered in it (18px
 * above and below the 20px mark), and the views start right under it, so the
 * Dashboard row's top sits 56px below the rail's top. The main panel beside
 * the rail (Workspace.tsx) starts at the same height: PANEL_TOP is its top
 * margin. Change both together.
 */
const APP_HEADER = "h-14";
export const PANEL_TOP = "mt-14";

/** The member app's sidebar header and workspace selector (see the Sidebar's comment). */
export type AppSidebar = {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** The workspace selector, absent to leave it out; `tip` gives it the rail's tooltip while collapsed. */
  workspace?: (state: { expanded: boolean; tip: TipHandlers }) => ReactNode;
  /** The account row at the bottom (it takes the Sign out row's place), with the rail's tooltip while collapsed. */
  account?: (state: { expanded: boolean; tip: TipHandlers }) => ReactNode;
};

export type TipHandlers = {
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave: () => void;
  onFocus: (e: React.FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
};

/** Split view on the rail: the round buttons and dragging an item onto the main area. */
export type RailSplit<T extends string> = {
  /** Targets on screen while split: their round buttons stay, in violet. */
  marked: ReadonlySet<string>;
  /** The view in the main card when not split; it cannot be split with itself. */
  primaryTarget: string | null;
  /** The view an item shows, or null when it has none of its own. */
  targetOf: (id: T) => string | null;
  /** Opens an item next to the current view. */
  onSplit: (id: T) => void;
  onCloseSplit: (target: string) => void;
};

export function Sidebar<T extends string>({
  heading = "Workspace",
  items,
  current,
  onNav,
  split,
  onSignOut,
  account = true,
  pinned = false,
  status,
  app,
}: {
  heading?: string;
  items: readonly RailItem<T>[];
  /** The item with the active fill (the focused pane's view). */
  current: T | null;
  onNav: (id: T) => void;
  /** Absent in workspaces without split view. */
  split?: RailSplit<T>;
  onSignOut: (() => void) | null;
  /** False leaves out the Sign out (or Leave preview) row. */
  account?: boolean;
  /** Holds the rail open (labels shown), whatever the pointer does. */
  pinned?: boolean;
  status: ReactNode;
  /** The member app's layout (header, workspace selector, collapse); absent in the admin. */
  app?: AppSidebar;
}) {
  const [hover, setHover] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // How the person last interacted: only keyboard focus keeps the rail open; a click leaves it to the pointer.
  const keyboard = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) keyboard.current = true;
    };
    const onPointer = () => {
      keyboard.current = false;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  const { tip, show, hide } = useTip();
  const drag = useOptionalDragDock();
  const expanded = app ? !app.collapsed : pinned || ((hover || focusIn) && !suppressed);
  // App groups (Dashboard) the member closed with their chevron; open by default.
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const row = app ? APP_ROW : ROW;
  /** A top-level row's state: current (gray fill), holding the current page, or neither. The app's rows are all medium weight, so only the color changes. */
  const rowTone = (on: boolean, groupOn: boolean) => {
    const weight = app ? "" : "font-medium";
    return on ? `bg-line/[0.06] ${weight} text-fore` : groupOn ? `${weight} text-fore hover:bg-line/[0.04]` : "text-fore-3 hover:bg-line/[0.04]";
  };
  /** Opacity for what shows only expanded, and for what shows only collapsed. */
  const wide = expanded ? "opacity-100" : "opacity-0";
  const narrow = expanded ? "opacity-0" : "opacity-100";

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (expanded) hide();
  }, [expanded, hide]);

  const later = (fn: () => void, ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(fn, ms);
  };

  /** Tooltip with the item's name, only while the rail shows icons. */
  const nameTip = (text: string): TipHandlers => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => !expanded && show(e.currentTarget, text, false),
    onMouseLeave: hide,
    onFocus: (e: React.FocusEvent<HTMLElement>) => !expanded && show(e.currentTarget, text, false),
    onBlur: hide,
  });

  const splitButton = (name: string, target: string | null, onOpen: () => void) => {
    if (!split) return null;
    const { marked, primaryTarget, onCloseSplit } = split;
    const isMarked = target !== null && marked.has(target);
    const hidden = !isMarked && marked.size === 0 && target !== null && target === primaryTarget;
    if (hidden) return null;
    const label = isMarked ? `Close ${name} split` : `Open ${name} in split view`;
    return (
      <button
        type="button"
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          hide();
          if (isMarked && target) onCloseSplit(target);
          else onOpen();
        }}
        onMouseEnter={(e) => show(e.currentTarget, isMarked ? "Close split" : "Split View")}
        onMouseLeave={hide}
        onFocus={(e) => show(e.currentTarget, isMarked ? "Close split" : "Split View")}
        onBlur={hide}
        className={`absolute -right-5 top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-line/[0.12] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-line/25 ${
          isMarked ? "opacity-100" : "opacity-0 group-has-[:focus-visible]:opacity-100 group-hover:opacity-100"
        }`}
      >
        {isMarked ? (
          <>
            <Columns2 width={13} height={13} strokeWidth={1.75} style={{ color: ACCENT }} className="group-has-[:focus-visible]:hidden group-hover:hidden" aria-hidden />
            <X width={13} height={13} strokeWidth={1.75} className="hidden text-fore-3 group-has-[:focus-visible]:block group-hover:block" aria-hidden />
          </>
        ) : (
          <Columns2 width={13} height={13} strokeWidth={1.75} className="text-fore-4" aria-hidden />
        )}
      </button>
    );
  };

  const dragStart = (e: React.PointerEvent, payload: DragPayload) => {
    if (!drag || (e.target as HTMLElement).closest("[data-no-drag]")) return;
    drag.begin(e, payload);
  };

  /** The pages under a group: indented beside a guide line that runs under the group's icon (row padding 12px plus half the 16px icon). */
  const subList = (sub: NonNullable<RailItem<T>["sub"]>, groupLabel: string) => (
    <ul aria-label={groupLabel} className={app ? "relative my-px ml-5 flex flex-col gap-px pl-1.5" : "mt-0.5 flex flex-col gap-0.5"}>
      {app ? <GuideLine at={sub.findIndex((p) => p.id === current)} /> : null}
      {sub.map((page) => {
        const pageOn = current === page.id;
        const pageTarget = split ? split.targetOf(page.id) : null;
        return (
          <li key={page.id} className={`group relative ${app ? "" : "ml-[22px]"}`}>
            <button
              type="button"
              onClick={() => onNav(page.id)}
              onPointerDown={pageTarget ? (e) => dragStart(e, { target: pageTarget, label: page.label, from: "rail" }) : undefined}
              aria-current={pageOn ? "page" : undefined}
              className={`${app ? APP_SUB_ROW : SUB_ROW} ${pageOn ? "bg-line/[0.06] text-fore" : "text-quiet-2 hover:bg-line/[0.04] hover:text-fore-3"}`}
            >
              <span className="min-w-0 truncate">{page.label}</span>
            </button>
            <span data-no-drag>{splitButton(page.label, pageTarget, () => split?.onSplit(page.id))}</span>
          </li>
        );
      })}
    </ul>
  );

  return (
    // The rail grows in place and the main area narrows to make room (no overlay); charts and the graph re-measure once it settles.
    <div
      className={`relative z-30 h-full shrink-0 transition-[width] ${app ? APP_MOTION : "duration-200 ease-out motion-reduce:transition-none"}`}
      style={{ width: expanded ? (app ? APP_EXPANDED : EXPANDED) : COLLAPSED }}
    >
      <aside
        aria-label="Sidebar"
        className="absolute inset-0 flex flex-col bg-page px-2 pb-3"
        onPointerEnter={app ? undefined : () => later(() => setHover(true), 150)}
        onPointerLeave={() => {
          if (app) return hide();
          // Focus left inside by a click does not hold the rail open.
          if (!keyboard.current) setFocusIn(false);
          later(() => setHover(false), 250);
          setSuppressed(false);
          hide();
        }}
        onFocusCapture={() => {
          // Keyboard focus opens it (again, after Escape); focus from a click does not.
          if (app || !keyboard.current) return;
          setFocusIn(true);
          setSuppressed(false);
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setFocusIn(false);
            setSuppressed(false);
          }
        }}
        onPointerDown={() => setFocusIn(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && expanded && !app) {
            e.preventDefault();
            setSuppressed(true);
            hide();
          }
        }}
      >
        {app ? (
          <>
            {/* The mark sits where the icons below sit; collapsed, it turns into the expand button on hover or focus. */}
            <div className={`flex ${APP_HEADER} shrink-0 items-center`}>
              {expanded ? (
                <>
                  {/* 11px in, so the mark's left edge lines up with the view icons below (APP_ROW). */}
                  <span className="flex min-w-0 flex-1 items-center gap-2 pl-[11px]">
                    <BrandMark size={20} />
                    <span className="truncate text-fs-14 font-semibold tracking-tight text-fore">Falcon</span>
                    <WorkspaceChip />
                  </span>
                  <button
                    type="button"
                    onClick={app.onToggleCollapsed}
                    aria-label="Collapse sidebar"
                    title="Collapse sidebar"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-quiet outline-none transition-colors hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
                  >
                    <PanelLeft width={17} height={17} strokeWidth={ICON_STROKE} aria-hidden />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={app.onToggleCollapsed}
                  aria-label="Expand sidebar"
                  {...nameTip("Expand sidebar")}
                  className="group/mark flex h-10 w-10 items-center justify-center rounded-lg outline-none transition-colors hover:bg-line/[0.05] focus-visible:ring-2 focus-visible:ring-line/20"
                >
                  <span className="flex group-hover/mark:hidden group-focus-visible/mark:hidden">
                    <BrandMark size={20} />
                  </span>
                  <PanelLeft width={17} height={17} strokeWidth={ICON_STROKE} className="hidden text-fore-3 group-hover/mark:block group-focus-visible/mark:block" aria-hidden />
                </button>
              )}
            </div>

            {app.workspace ? <div className="mt-2 shrink-0">{app.workspace({ expanded, tip: nameTip("Switch workspace") })}</div> : null}
          </>
        ) : (
          <div className="flex h-9 shrink-0 items-center gap-1.5 pl-3">
            <span className={`${LABEL} ${wide} cursor-default select-none text-fs-11 font-medium uppercase tracking-[0.1em] text-quiet-2`} aria-hidden={!expanded || undefined}>
              {heading}
            </span>
          </div>
        )}

        {/* Wider than the panel by the round buttons' overhang, so the scroll box never clips them. */}
        <nav aria-label={app ? "Views" : heading} className="-mr-[22px] flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pr-[22px]">
          <ul className={`flex flex-col ${app ? "gap-px" : "mt-0.5 gap-0.5"}`}>
            {items.map(({ id, label, icon: I, sub }) => {
              // An item with pages under it is "on" while one of them is current; shown, the page row carries the fill.
              const groupOn = !!sub && (current === id || sub.some((p) => p.id === current));
              const groupOpen = !!sub && (app ? !closedGroups.has(id) : groupOn);
              const showSub = groupOpen && expanded;
              const on = sub ? groupOn && !showSub : current === id;
              const target = split ? split.targetOf(id) : null;
              const toggleGroup = () =>
                setClosedGroups((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                });
              return (
                <li key={id}>
                  <div className="group relative">
                    {app && sub ? (
                      // The whole row navigates; the chevron after the name, on top of it, opens and closes the group.
                      <div
                        className={`relative ${APP_ROW} ${appRowBox(expanded)} ${rowTone(on, groupOn)}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (!groupOpen) toggleGroup();
                            onNav(id);
                          }}
                          onPointerDown={target ? (e) => dragStart(e, { target, label, from: "rail" }) : undefined}
                          aria-current={on ? "page" : undefined}
                          aria-label={label}
                          {...nameTip(label)}
                          className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-line/20"
                        />
                        <I width={APP_ICON} height={APP_ICON} strokeWidth={ICON_STROKE} className={`pointer-events-none relative shrink-0 ${on || groupOn ? "text-fore" : "text-quiet"}`} aria-hidden />
                        <span className={`pointer-events-none relative ${LABEL} ${wide}`} aria-hidden>
                          {label}
                        </span>
                        {/* Mounted either way so it fades with the labels; open, it shows on hover or focus. */}
                        <button
                          type="button"
                          data-no-drag
                          onClick={toggleGroup}
                          tabIndex={expanded ? undefined : -1}
                          aria-hidden={!expanded || undefined}
                          aria-expanded={groupOpen}
                          aria-label={groupOpen ? `Collapse ${label}` : `Expand ${label}`}
                          className={`relative -ml-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-faint outline-none transition-[color,opacity] hover:text-fore focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-line/20 ${APP_MOTION} ${
                            !expanded ? "pointer-events-none opacity-0" : groupOpen ? "opacity-0 group-hover:opacity-100" : "opacity-100"
                          }`}
                        >
                          <ChevronDown
                            width={14}
                            height={14}
                            strokeWidth={ICON_STROKE}
                            className={`transition-transform ${APP_MOTION} ${groupOpen ? "rotate-180" : ""}`}
                            aria-hidden
                          />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNav(id)}
                        onPointerDown={target ? (e) => dragStart(e, { target, label, from: "rail" }) : undefined}
                        aria-current={on ? "page" : undefined}
                        aria-expanded={sub ? showSub : undefined}
                        {...nameTip(label)}
                        className={`${row} ${app ? appRowBox(expanded) : ""} ${rowTone(on, groupOn)}`}
                      >
                        <I width={app ? APP_ICON : 16} height={app ? APP_ICON : 16} strokeWidth={ICON_STROKE} className={`shrink-0 ${on || groupOn ? "text-fore" : "text-quiet"}`} aria-hidden />
                        <span className={`${LABEL} ${wide}`}>{label}</span>
                      </button>
                    )}
                    {/* Open, the pages below carry the split buttons (the item's own target is its first page). */}
                    {showSub ? null : <span data-no-drag>{splitButton(label, target, () => split?.onSplit(id))}</span>}
                  </div>
                  {sub ? (
                    app ? (
                      // Always mounted in the app, so opening and closing animate: rows from 0fr to 1fr, with a fade. The
                      // clip box reaches out over the split buttons' overhang; closed, nothing inside takes focus.
                      <div
                        ref={(el) => {
                          el?.toggleAttribute("inert", !showSub);
                        }}
                        aria-hidden={!showSub || undefined}
                        className={`-mr-[22px] grid pr-[22px] transition-[grid-template-rows,opacity] ${APP_MOTION} ${showSub ? "opacity-100" : "opacity-0"}`}
                        style={{ gridTemplateRows: showSub ? "1fr" : "0fr" }}
                      >
                        <div className="min-h-0 overflow-hidden">{subList(sub, label)}</div>
                      </div>
                    ) : showSub ? (
                      subList(sub, label)
                    ) : null
                  ) : null}
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Nothing here mounts or unmounts with the width: the divider grows with the rail and the labels fade. */}
        {account ? (
        <div className="flex shrink-0 flex-col gap-0.5 pt-3">
          <span className="mx-3 mb-1 h-px bg-line/[0.12]" aria-hidden />
          {app?.account ? (
            app.account({ expanded, tip: nameTip("Account") })
          ) : !account ? null : onSignOut ? (
            <button type="button" onClick={onSignOut} {...nameTip("Sign out")} className={`${row} text-down hover:bg-down/[0.08]`}>
              <LogOut width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0" aria-hidden />
              <span className={`${LABEL} ${wide}`}>Sign out</span>
            </button>
          ) : (
            <a href="/" {...nameTip("Leave preview")} className={`${row} text-down hover:bg-down/[0.08]`}>
              <LogOut width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0" aria-hidden />
              <span className={`${LABEL} ${wide}`}>Leave preview</span>
            </a>
          )}
          {/* Always laid out at the full width and clipped, so the buttons above never shift when it shows. */}
          <div className="overflow-hidden" aria-hidden={!expanded || undefined}>
            <div
              className={`mt-1.5 px-3 text-fs-11 leading-fs-15 text-faint ${LABEL_FADE} ${wide}`}
              style={{ fontFamily: "var(--font-geist-mono), monospace", width: (app ? APP_EXPANDED : EXPANDED) - 16 }}
            >
              {status}
            </div>
          </div>
        </div>
        ) : null}
      </aside>
      <TipBubble tip={tip} />
    </div>
  );
}

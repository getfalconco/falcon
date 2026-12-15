"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, ChevronRight, CircleHelp, Loader2, PictureInPicture2, X } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft02Icon } from "@hugeicons/core-free-icons";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isVerified } from "@/lib/auth";
import { FUNNEL_TEST_MODE } from "@/lib/funnel-test-mode";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { cardExplain } from "@falcon/ripple";
import {
  cleanFocus,
  fetchNames,
  fetchServerFocus,
  readLocalFocus,
  saveServerFocus,
  writeLocalFocus,
  type PortfolioItem,
} from "@/lib/workspace/focus";
import { setTokenGetter } from "@/lib/workspace/api-auth";
import { MAX_TABS, readLayout, readSidebarCollapsed, tabId, writeLayout, writeSidebarCollapsed, type Tab, type WorkspaceLayout } from "@/lib/workspace/layout";
import { markSightingOpened } from "@/lib/workspace/own-card";
import { takeTickerParam } from "@/lib/workspace/ticker-link";
import { TEST_PORTFOLIO_ON, holdingsMode, useHoldings } from "@/lib/workspace/holdings";
import { FIXTURE_TICKERS } from "@/lib/workspace/fixture-positions";
import { useSightings } from "@/lib/workspace/sightings";
import { MAIN_WORKSPACE_ID, storageScope, useWorkspaceIndex } from "@/lib/workspace/workspaces";
import { AppearanceContext, useAppearanceState } from "@/lib/workspace/appearance";
import { deleteStrategy, useStrategies } from "@/lib/workspace/strategies";
import BrandMark from "../../components/BrandMark";
import { CompactToday } from "./CompactToday";
import { HowToReadDialog, HowToReadFirstVisit } from "./explain";
import { WorkspaceContext, type WorkspaceApi } from "./context";
import { showInGraphFilters, type AppAction } from "@/lib/desk/app-actions";
import { pushGraphFilters, useAppBridge } from "./lab/app-bridge";
import { deskSnapshot } from "./lab/desk-snapshot";
import { SightingsListView } from "./ListViews";
import { GEIST } from "./parts";
import { CardBody, CardHeader, ICON_BUTTON, IconButton, TextButton, type Icon } from "./shell/ui";
import { ICON_STROKE, RAILS, Sidebar, TAB_ICON, navTarget, type NavId, type OpenItem } from "./Sidebar";
import { ASSISTANT_NAME } from "./lab/FalconMark";
import { useOpenChat } from "./lab/open-chat";
import { FloatingHelp, HelpThread, setHelpFloating, useHelp } from "./help/HelpChat";
import { DragDockProvider, useDragDock, type DropResult, type Side } from "./split/dnd";
import { SplitArea } from "./split/SplitArea";
import { SettingsDialog } from "./settings/SettingsDialog";
import { AppBanner, APP_FRAME, BANNER_BG } from "./shell/AppBanner";
import { AccountRow } from "./AccountRow";
import { StockSearch } from "./StockSearch";
import { WorkspaceSwitcher, type WorkspaceSwitcherApi } from "./WorkspaceSwitcher";
import { CalendarView } from "./tabs/CalendarView";
import { IntegrationsView } from "./integrations/IntegrationsView";
import { GraphTab } from "./tabs/GraphTab";
import { SightingTab } from "./tabs/SightingTab";
import { StrategyTab } from "./tabs/StrategyTab";
import { StockMain, TickerTab, useCompanyName } from "./tabs/TickerTab";
import { COLLAPSE_MS, StockSide, useSideFrame } from "./stock/StockSide";
import { TodayHome } from "./today/TodayHome";

const IS_DEV = process.env.NODE_ENV === "development";

type Viewer = {
  /** Storage key: the Supabase user id, or "preview" in the development preview. */
  userId: string;
  email: string | null;
  client: SupabaseClient | null;
};

type Gate = { state: "checking" } | { state: "ready"; viewer: Viewer } | { state: "leaving" };

/**
 * Who is looking. Signed-out visitors go to the login. In development
 * `?preview=1` opens the Workspace without an account (sample feed and
 * portfolio).
 */
/** True while typing goes to a field (an input, textarea, select or editable text, a dialog's included). */
function typingInField(target: EventTarget | null): boolean {
  const el = (target instanceof Element ? target : null) ?? document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])");
}

/**
 * Shift+R (no Ctrl, Alt or Meta, no key repeat, never while typing in a
 * field) plays the welcome and the onboarding again: /sign-up?onboarding=restart
 * (app/sign-in/LoginPageClient.tsx), honoured there only with a session.
 */
function useRestartOnboardingKey(enabled: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "R" || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.repeat || e.isComposing || e.defaultPrevented || typingInField(e.target)) return;
      e.preventDefault();
      router.push("/sign-up?onboarding=restart");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, router]);
}

function useGate(): Gate {
  const router = useRouter();
  const [gate, setGate] = useState<Gate>({ state: "checking" });

  useEffect(() => {
    let live = true;
    const leave = (to: string) => {
      if (!live) return;
      setGate({ state: "leaving" });
      router.replace(to);
    };
    const preview = IS_DEV && new URLSearchParams(window.location.search).get("preview") === "1";

    (async () => {
      if (preview) {
        // No account: the AI/compute routes accept that only under `next dev` (lib/strategy/guard.ts).
        setTokenGetter(null);
        setGate({ state: "ready", viewer: { userId: "preview", email: null, client: null } });
        return;
      }
      if (!isSupabaseConfigured) return leave("/sign-in?next=/app");
      const client = requireSupabase();
      const session = (await client.auth.getSession().catch(() => null))?.data.session ?? null;
      if (!session || !isVerified(session.user)) return leave("/sign-in?next=/app");
      if (!live) return;
      // Strategy Lab and Help send the member's token (lib/workspace/api-auth.ts); set before anything can run.
      setTokenGetter(async () => (await client.auth.getSession()).data.session?.access_token ?? null);
      setGate({ state: "ready", viewer: { userId: session.user.id, email: session.user.email ?? null, client } });
    })();

    return () => {
      live = false;
    };
  }, [router]);

  // Signing out in another tab ends this one too.
  useEffect(() => {
    if (gate.state !== "ready" || !gate.viewer.client) return;
    const { data } = gate.viewer.client.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") window.location.assign("/sign-in");
    });
    return () => data.subscription.unsubscribe();
  }, [gate]);

  return gate;
}

function Splash({ busy }: { busy: boolean }) {
  return (
    <div className="flex h-[100dvh] items-center justify-center bg-canvas">
      <div className="flex flex-col items-center gap-4">
        <BrandMark size={28} />
        {busy ? <Loader2 className="h-4 w-4 animate-spin text-faint" aria-label="Loading" /> : null}
      </div>
    </div>
  );
}

export default function Workspace() {
  const gate = useGate();
  if (gate.state !== "ready") return <Splash busy={gate.state === "checking"} />;
  return <WorkspaceReady viewer={gate.viewer} />;
}

function useAccessToken(client: SupabaseClient | null) {
  return useCallback(async () => {
    if (!client) return null;
    try {
      return (await client.auth.getSession()).data.session?.access_token ?? null;
    } catch {
      return null;
    }
  }, [client]);
}

type PortfolioSource = {
  /** Storage scope of the workspace (lib/workspace/workspaces.ts). */
  scope: string;
  /** Main workspace of a signed-in member: loads from and saves to the account. */
  server: boolean;
  /** Main workspace of the development preview: starts with an empty portfolio, saves nothing. */
  sample: boolean;
};

/**
 * The portfolio for one workspace (stored where the old focus list was:
 * lib/workspace/focus.ts): memory or this browser first, then the server
 * (main workspace only). Other workspaces start empty and stay in this
 * browser; they never call saveServerFocus, which would overwrite the
 * member's real portfolio.
 */
/** Development only: the preview's ticker-only list with `&tickers=1` (lib/workspace/fixture-positions.ts); else empty. */
function previewTickers(): PortfolioItem[] {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return [];
  return new URLSearchParams(window.location.search).get("tickers") === "1" ? FIXTURE_TICKERS.map((f) => ({ ...f })) : [];
}

function usePortfolio({ scope, server, sample }: PortfolioSource, getToken: () => Promise<string | null>) {
  // The preview starts empty: no account, nothing connected, so nothing held (the sample Sightings feed stays).
  // Development only: `&tickers=1` starts it with a ticker-only list (no sizes), as older imports have.
  const [items, setItems] = useState<PortfolioItem[]>(() => (sample ? previewTickers() : readLocalFocus(scope) ?? []));
  const [loaded, setLoaded] = useState(() => sample || readLocalFocus(scope) !== null);
  const editedRef = useRef(false);

  useEffect(() => {
    if (loaded) return;
    let live = true;
    (async () => {
      let next: PortfolioItem[] = [];
      if (server) {
        const token = await getToken();
        const tickers = token ? await fetchServerFocus(token) : null;
        if (tickers?.length) {
          const names = await fetchNames(tickers);
          next = cleanFocus(tickers.map((ticker) => ({ ticker, name: names[ticker] ?? "" })));
        }
      }
      if (!live) return;
      setItems(next);
      setLoaded(true);
      if (!sample) writeLocalFocus(scope, next);
    })();
    return () => {
      live = false;
    };
  }, [getToken, loaded, sample, scope, server]);

  // The main workspace's list belongs to the account: a copy in this browser (falcon.focus.v1) that differs from
  // the account's (an old hand-edited focus list, another member's, a list cleared elsewhere) gives way to it.
  useEffect(() => {
    // Funnel test mode never saves to the account: this page visit's list is the only copy.
    if (!server || FUNNEL_TEST_MODE) return;
    let live = true;
    void (async () => {
      const token = await getToken();
      const tickers = token ? await fetchServerFocus(token) : null;
      // null: the server did not answer, so the local copy stays for now.
      if (!live || tickers === null || editedRef.current) return;
      setItems((prev) => {
        if (prev.map((f) => f.ticker).join(",") === tickers.join(",")) return prev;
        const byTicker = new Map(prev.map((f) => [f.ticker, f.name]));
        const next = cleanFocus(tickers.map((ticker) => ({ ticker, name: byTicker.get(ticker) ?? "" })));
        writeLocalFocus(scope, next);
        return next;
      });
    })();
    return () => {
      live = false;
    };
  }, [getToken, scope, server]);

  // Fill in names an import or an old save left out.
  useEffect(() => {
    const missing = items.filter((f) => !f.name).map((f) => f.ticker);
    if (!missing.length) return;
    let live = true;
    void fetchNames(missing).then((names) => {
      if (!live || !Object.keys(names).length) return;
      setItems((prev) => prev.map((f) => (f.name ? f : { ...f, name: names[f.ticker] ?? "" })));
    });
    return () => {
      live = false;
    };
  }, [items]);

  const update = useCallback(
    (next: PortfolioItem[]) => {
      editedRef.current = true;
      const clean = cleanFocus(next);
      setItems(clean);
      if (sample) return;
      writeLocalFocus(scope, clean);
      if (server) void getToken().then((token) => (token ? saveServerFocus(token, clean) : undefined));
    },
    [getToken, sample, scope, server],
  );

  return { items, loaded, update };
}

function useLayout(userId: string) {
  const [layout, setLayout] = useState<WorkspaceLayout>(() => readLayout(userId));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    writeLayout(userId, layout);
  }, [layout, userId]);
  return [layout, setLayout] as const;
}

/** Adds `tab` (if missing) right after the active one, dropping the oldest tab not in view when full. */
function withTab(layout: WorkspaceLayout, tab: Tab): WorkspaceLayout {
  if (layout.tabs.some((t) => t.id === tab.id)) return layout;
  const at = layout.tabs.findIndex((t) => t.id === layout.activeId);
  let tabs = [...layout.tabs.slice(0, at + 1), tab, ...layout.tabs.slice(at + 1)];
  if (tabs.length > MAX_TABS) {
    // Drop the oldest tab that is not the one being opened or one on screen.
    const drop = tabs.findIndex((t) => t.id !== tab.id && t.id !== layout.activeId && t.id !== layout.split?.other);
    tabs = tabs.filter((_, i) => i !== drop);
  }
  return { ...layout, tabs };
}

/** Puts `tab` right after the active one (or focuses it if it is open). */
function openIn(layout: WorkspaceLayout, tab: Tab): WorkspaceLayout {
  return { ...withTab(layout, tab), activeId: tab.id };
}

type Section = "tab" | "sightings" | "help";
const SECTION_TARGETS: ReadonlySet<string> = new Set(["sightings", "help"]);

/** The tab a view target names: one already open, or one built from its id. */
function tabFromTarget(target: string, tabs: readonly Tab[]): Tab | null {
  const found = tabs.find((t) => t.id === target);
  if (found) return found;
  if (target === "dashboard" || target === "metrics" || target === "markets" || target === "graph" || target === "calendar" || target === "integrations") return { id: target, kind: target };
  if (target.startsWith("ticker:")) return { id: target, kind: "ticker", ticker: target.slice(7) };
  if (target.startsWith("sighting:")) return { id: target, kind: "sighting", cardId: target.slice(9) };
  if (target.startsWith("strategy:")) return { id: target, kind: "strategy", strategyId: target.slice(9) };
  return null;
}

function navOf(target: string | null, tabs: readonly Tab[]): NavId | null {
  if (!target) return null;
  if (target === "dashboard" || target === "metrics" || target === "markets" || target === "graph" || target === "calendar" || target === "integrations" || target === "sightings") return target;
  const kind = tabFromTarget(target, tabs)?.kind;
  // A stock page sits under Markets ("Markets > Company" in its header).
  return kind === "strategy" ? "strategy" : kind === "ticker" ? "markets" : null;
}

/** Picks the active workspace and mounts it under its own key, so switching reloads every piece of state. */
function WorkspaceReady({ viewer }: { viewer: Viewer }) {
  const workspaces = useWorkspaceIndex(viewer.userId);
  // Appearance is per user, not per workspace: switching keeps it.
  const appearance = useAppearanceState(viewer.userId);
  const id = workspaces.active.id;
  return (
    <AppearanceContext.Provider value={appearance}>
      <WorkspaceScoped
        key={id}
        viewer={viewer}
        scope={storageScope(viewer.userId, id)}
        main={id === MAIN_WORKSPACE_ID}
        workspaces={workspaces}
      />
    </AppearanceContext.Provider>
  );
}

type PaneRole = "single" | "primary" | "other";

function WorkspaceScoped({
  viewer,
  scope,
  main,
  workspaces,
}: {
  viewer: Viewer;
  /** Storage key for this workspace's portfolio, tabs and strategies. */
  scope: string;
  main: boolean;
  workspaces: WorkspaceSwitcherApi;
}) {
  const getToken = useAccessToken(viewer.client);
  const preview = viewer.userId === "preview";
  const { items: portfolio, loaded: portfolioLoaded, update: setPortfolio } = usePortfolio({ scope, server: main && !preview, sample: main && preview }, getToken);
  const portfolioTickers = useMemo(() => portfolio.map((f) => f.ticker), [portfolio]);
  const portfolioSet = useMemo(() => new Set(portfolioTickers), [portfolioTickers]);
  const sightings = useSightings(portfolioTickers, { getToken, enabled: portfolioLoaded });
  // Sizes and live prices: the stored portfolio for the signed-in main workspace, quotes only elsewhere (lib/workspace/holdings.ts).
  const holdingsApi = useHoldings({ mode: holdingsMode({ main, preview, signedIn: viewer.client !== null }), tickers: portfolioTickers, enabled: portfolioLoaded }, getToken);
  const [layout, setLayout] = useLayout(scope);
  const strategies = useStrategies(scope);
  // Sightings and Help open in the card without being tabs; any tab action returns to the tab.
  const [section, setSection] = useState<Section>("tab");
  const [guideOpen, setGuideOpen] = useState(false);
  /** Integrations' connect page is open: it brings its own header, so the page header steps aside. */
  const [integrationsConnecting, setIntegrationsConnecting] = useState(false);
  const closeGuide = useCallback(() => setGuideOpen(false), []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The section Settings opens on when something asks for one ("All positions" opens Portfolio).
  const [settingsSection, setSettingsSection] = useState<"portfolio" | null>(null);
  const openSettings = useCallback((section?: "portfolio") => {
    setSettingsSection(section ?? null);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    // Back to the account row in the sidebar, whichever way Settings opened.
    setTimeout(() => document.querySelector<HTMLElement>("[data-settings-trigger]")?.focus(), 0);
  }, []);

  // The sample Workspace (?preview=1) has no account to restart; a local server keeps the key there for testing.
  useRestartOnboardingKey(!preview || process.env.NODE_ENV !== "production");

  // ⌘, (Ctrl+, elsewhere) opens Settings, as in most desktop apps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "," && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSettings]);

  // Development only: ⌘P (Ctrl+P elsewhere) swaps a random test portfolio in and out (lib/workspace/holdings.ts). Production keeps the browser's print.
  const toggleTest = holdingsApi.toggleTest;
  useEffect(() => {
    if (!TEST_PORTFOLIO_ON) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "p" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        toggleTest();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleTest]);
  const [focusedRole, setFocused] = useState<"primary" | "other">("primary");
  const help = useHelp();
  const areaRef = useRef<HTMLDivElement>(null);

  /* ----------------------------------------------- what is on screen */
  const primary: string | null = section !== "tab" ? section : layout.activeId || null;
  const split = layout.split && primary && layout.split.other !== primary ? layout.split : null;
  const focused = split ? focusedRole : "primary";
  const focusedTarget = focused === "other" && split ? split.other : primary;
  const primaryRef = useRef(primary);
  primaryRef.current = primary;
  const splitRef = useRef(split);
  splitRef.current = split;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  const goPrimary = useCallback(
    (target: string) => {
      if (SECTION_TARGETS.has(target)) {
        setSection(target as Section);
        return;
      }
      setSection("tab");
      setLayout((l) => {
        const tab = tabFromTarget(target, l.tabs);
        return tab ? openIn(l, tab) : l;
      });
    },
    [setLayout],
  );

  const setOther = useCallback(
    (target: string, side?: Side) =>
      setLayout((l) => {
        const tab = SECTION_TARGETS.has(target) ? null : tabFromTarget(target, l.tabs);
        if (!tab && !SECTION_TARGETS.has(target)) return l;
        const base = tab ? withTab(l, tab) : l;
        return { ...base, split: { other: target, side: side ?? l.split?.side ?? "right", ratio: l.split?.ratio ?? 0.5 } };
      }),
    [setLayout],
  );

  // The main pane's earlier pages, newest last, for a stock page's back arrow (this page visit only; views have no URL).
  const backRef = useRef<string[]>([]);
  const lastPrimaryRef = useRef(primary);
  const goingBackRef = useRef(false);
  useEffect(() => {
    const prev = lastPrimaryRef.current;
    lastPrimaryRef.current = primary;
    if (goingBackRef.current) {
      goingBackRef.current = false;
      return;
    }
    if (prev && prev !== primary) backRef.current = [...backRef.current.filter((t) => t !== prev), prev].slice(-30);
  }, [primary]);

  /** The back arrow: the main pane's previous page (Markets when there is none); a split's other pane goes to Markets. */
  const goBack = useCallback(
    (role: PaneRole) => {
      if (role === "other") return setOther("markets");
      let prev: string | undefined;
      while ((prev = backRef.current.pop()) !== undefined && prev === primaryRef.current);
      goingBackRef.current = true;
      goPrimary(prev ?? "markets");
    },
    [goPrimary, setOther],
  );

  /** Shows `target` in the focused pane, or focuses the pane that already shows it. */
  const navigate = useCallback(
    (target: string) => {
      const sp = splitRef.current;
      if (sp) {
        if (target === primaryRef.current) return setFocused("primary");
        if (target === sp.other) return setFocused("other");
        if (focusedRef.current === "other") return setOther(target);
      }
      goPrimary(target);
    },
    [goPrimary, setOther],
  );

  const open = useCallback((tab: Tab) => navigate(tab.id), [navigate]);
  const openStrategy = useCallback(
    (strategyId: string) => open({ id: tabId({ kind: "strategy", strategyId }), kind: "strategy", strategyId }),
    [open],
  );

  const close = useCallback(
    (id: string) =>
      setLayout((l) => {
        const index = l.tabs.findIndex((t) => t.id === id);
        if (index === -1) return l;
        const tabs = l.tabs.filter((t) => t.id !== id);
        const activeId = l.activeId === id ? (tabs[index] ?? tabs[index - 1])?.id ?? "" : l.activeId;
        // A split loses its second pane when that pane closes or would now show the same view.
        const split = l.split && l.split.other !== id && l.split.other !== activeId ? l.split : null;
        return { ...l, tabs, activeId, split };
      }),
    [setLayout],
  );

  const move = useCallback(
    (id: string, to: number) =>
      setLayout((l) => {
        const from = l.tabs.findIndex((t) => t.id === id);
        if (from === -1) return l;
        const tabs = [...l.tabs];
        const [tab] = tabs.splice(from, 1);
        tabs.splice(Math.max(0, Math.min(tabs.length, to)), 0, tab);
        return { ...l, tabs };
      }),
    [setLayout],
  );

  // The sidebar collapsed to its icons, per user (lib/workspace/layout.ts); expanded by default.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readSidebarCollapsed(viewer.userId));
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((c) => {
      writeSidebarCollapsed(viewer.userId, !c);
      return !c;
    });
  }, [viewer.userId]);
  const openIntegrations = useCallback(
    ({ collapseRail = false }: { collapseRail?: boolean } = {}) => {
      if (collapseRail) {
        setSidebarCollapsed(true);
        writeSidebarCollapsed(viewer.userId, true);
      }
      navigate("integrations");
    },
    [navigate, viewer.userId],
  );

  const api: WorkspaceApi = useMemo(
    () => ({
      feed: sightings.feed,
      feedStatus: sightings.status,
      sample: sightings.sample,
      loadedAt: sightings.loadedAt,
      refreshFeed: sightings.refresh,
      portfolio,
      portfolioSet,
      portfolioLoaded,
      openTicker: (ticker) => open({ id: tabId({ kind: "ticker", ticker }), kind: "ticker", ticker }),
      openSighting: (cardId) => {
        const card = sightings.feed?.cards.find((c) => c.id === cardId);
        const title = card ? `${card.event.ticker} ${cardExplain(card).kicker.toLowerCase()}` : undefined;
        const tab: Tab = { id: tabId({ kind: "sighting", cardId }), kind: "sighting", cardId, title };
        // Keep the card's title with the tab so it reads well before the feed loads.
        setLayout((l) => withTab(l, tab));
        open(tab);
      },
      openTab: (kind) => (kind === "strategy" ? openStrategy("lab") : open({ id: kind, kind } as Tab)),
      openSightings: () => navigate("sightings"),
      userId: scope,
      strategies,
      openStrategy,
      closeTab: close,
      deleteStrategy: (strategyId) => {
        close(tabId({ kind: "strategy", strategyId }));
        deleteStrategy(scope, strategyId);
      },
      setPortfolio,
      getToken,
      holdings: holdingsApi.holdings,
      saveImport: holdingsApi.saveImport,
      clearHoldings: holdingsApi.clearHoldings,
      refreshHoldings: holdingsApi.refreshHoldings,
      createPaper: holdingsApi.createPaper,
      clearPaper: holdingsApi.clearPaper,
      openSettings,
      openIntegrations,
    }),
    // `sightings.refresh` is rebuilt every render; the rest decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [close, portfolio, portfolioLoaded, portfolioSet, getToken, holdingsApi.holdings, holdingsApi.saveImport, holdingsApi.clearHoldings, holdingsApi.refreshHoldings, holdingsApi.createPaper, holdingsApi.clearPaper, openSettings, openIntegrations, navigate, open, openStrategy, scope, setPortfolio, setLayout, sightings.feed, sightings.loadedAt, sightings.sample, sightings.status, strategies],
  );

  // `/app?ticker=AAPL` (the admin's ticker links, lib/workspace/ticker-link.ts) opens that ticker page once.
  useEffect(() => {
    const ticker = takeTickerParam();
    if (ticker) api.openTicker(ticker);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const titleFor = useCallback(
    (tab: Tab): string => {
      switch (tab.kind) {
        case "dashboard":
          return "Today";
        case "metrics":
          return "Metrics";
        case "markets":
          return "Markets";
        case "graph":
          return "Graph";
        case "calendar":
          return "Calendar";
        case "integrations":
          return "Integrations";
        case "strategy":
          return "Falcon AI";
        case "ticker":
          return tab.ticker;
        case "sighting": {
          const card = sightings.feed?.cards.find((c) => c.id === tab.cardId);
          return card ? `${card.event.ticker} ${cardExplain(card).kicker.toLowerCase()}` : tab.title ?? "Sighting";
        }
      }
    },
    [sightings.feed],
  );

  const labelFor = useCallback(
    (target: string): string => {
      if (target === "sightings") return "Sightings";
      if (target === "help") return "Help";
      const tab = tabFromTarget(target, layout.tabs);
      return tab ? titleFor(tab) : target;
    },
    [layout.tabs, titleFor],
  );

  /** What the help chat is told the person is looking at. */
  const describe = useCallback(
    (target: string | null): string => {
      if (!target) return "";
      if (target === "sightings") return "Sightings list";
      if (target === "help") return "";
      const tab = tabFromTarget(target, layout.tabs);
      if (!tab) return "";
      if (tab.kind === "dashboard") return "Dashboard (Today)";
      if (tab.kind === "metrics") return "Dashboard (Metrics)";
      if (tab.kind === "markets") return "Markets";
      if (tab.kind === "graph") return "Graph";
      if (tab.kind === "calendar") return "Calendar";
      if (tab.kind === "integrations") return "Integrations (connect a brokerage)";
      if (tab.kind === "ticker") return `Ticker page for ${tab.ticker}`;
      if (tab.kind === "sighting") {
        const card = sightings.feed?.cards.find((c) => c.id === tab.cardId);
        return card ? `Sighting: ${cardExplain(card).title}` : `Sighting: ${titleFor(tab)}`;
      }
      return "Falcon AI (research chat)";
    },
    [layout.tabs, sightings.feed, titleFor],
  );
  const helpView = describe(focusedTarget === "help" ? (focused === "other" ? primary : split?.other ?? null) : focusedTarget);

  const signOut = useMemo(() => {
    const client = viewer.client;
    if (!client) return null;
    return () => {
      void client.auth.signOut().finally(() => window.location.assign("/sign-in"));
    };
  }, [viewer.client]);

  // The old tabs, minus Dashboard (Today, Metrics), Markets, Graph and Calendar which are nav items of their own.
  const openItems: OpenItem[] = useMemo(
    () =>
      layout.tabs
        .filter((t) => t.kind !== "dashboard" && t.kind !== "metrics" && t.kind !== "markets" && t.kind !== "graph" && t.kind !== "calendar" && t.kind !== "integrations")
        .map((t) => ({ id: t.id, kind: t.kind, title: titleFor(t), ticker: t.kind === "ticker" ? t.ticker : t.kind === "sighting" ? titleFor(t).split(" ")[0] : undefined })),
    [layout.tabs, titleFor],
  );

  const current = navOf(focusedTarget, layout.tabs);

  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  /** Lab (empty while it is rebuilt): an open Lab tab, else the stable "lab" one. */
  const labTarget = useCallback((): string => {
    const openOne = [...layout.tabs].reverse().find((t) => t.kind === "strategy");
    return openOne ? openOne.id : tabId({ kind: "strategy", strategyId: "lab" });
  }, [layout.tabs]);

  const nav = useCallback((id: NavId) => navigate(id === "strategy" ? labTarget() : id), [labTarget, navigate]);

  /** The round split button: next to the current view, or in place of the pane not in focus. */
  const splitWith = useCallback(
    (target: string) => {
      const sp = splitRef.current;
      if (!sp) {
        if (target !== primaryRef.current) setOther(target, "right");
        return;
      }
      if (target === primaryRef.current) return setFocused("primary");
      if (target === sp.other) return setFocused("other");
      if (focusedRef.current === "primary") setOther(target);
      else goPrimary(target);
    },
    [goPrimary, setOther],
  );

  /** Closes the pane showing `target`; the other one fills the card. */
  const closePane = useCallback(
    (target: string) => {
      const sp = splitRef.current;
      if (!sp) return;
      setFocused("primary");
      setLayout((l) => ({ ...l, split: null }));
      if (target === primaryRef.current) goPrimary(sp.other);
    },
    [goPrimary, setLayout],
  );

  const swapSides = useCallback(() => setLayout((l) => (l.split ? { ...l, split: { ...l.split, side: l.split.side === "left" ? "right" : "left", ratio: 1 - l.split.ratio } } : l)), [setLayout]);

  /* ------------------------------------- Falcon AI operating the app */
  const isDesk = useCallback((t: string | null | undefined) => !!t && t.startsWith("strategy:"), []);
  /** Shows `target` beside the Desk when the Desk is on screen (so the chat stays), else where the member is. */
  const showFromDesk = useCallback(
    (target: string) => {
      const sp = splitRef.current;
      const p = primaryRef.current;
      if (isDesk(p)) return setOther(target, sp?.side ?? "right");
      if (sp && isDesk(sp.other)) return goPrimary(target);
      navigate(target);
    },
    [goPrimary, isDesk, navigate, setOther],
  );
  /** The last non-Desk view, so "the stock I'm looking at" still works after switching to the Desk. */
  const lastView = useRef<string | null>(null);
  useEffect(() => {
    const seen = [primary, split?.other].find((t) => t && !isDesk(t) && t !== "help");
    if (seen) lastView.current = seen;
  }, [isDesk, primary, split]);
  // A Sighting on screen, however it was opened: the Dashboard's setup card counts it as done.
  useEffect(() => {
    if ([primary, split?.other].some((t) => t?.startsWith("sighting:"))) markSightingOpened(scope);
  }, [primary, scope, split]);
  const bridgeState = useRef({ layout, primary, split, describe, feed: sightings.feed, portfolioTickers });
  bridgeState.current = { layout, primary, split, describe, feed: sightings.feed, portfolioTickers };
  const bridge = useMemo(
    () => ({
      run: (a: AppAction) => {
        switch (a.type) {
          case "open_ticker":
            return showFromDesk(tabId({ kind: "ticker", ticker: a.ticker }));
          case "open_dashboard":
            return showFromDesk("dashboard");
          case "open_sightings":
            return showFromDesk("sightings");
          case "open_sighting": {
            const tab: Tab = { id: tabId({ kind: "sighting", cardId: a.cardId }), kind: "sighting", cardId: a.cardId, title: a.title };
            setLayout((l) => withTab(l, tab));
            return showFromDesk(tab.id);
          }
          case "show_in_graph":
          case "set_graph_filters":
            pushGraphFilters(scope, a.type === "show_in_graph" ? showInGraphFilters(a) : a.filters);
            return showFromDesk("graph");
        }
      },
      snapshot: () => deskSnapshot(bridgeState.current, lastView.current, scope),
      // The Desk opens beside the view the member asked from, so both stay on screen.
      openDesk: () => {
        const t = labTarget();
        const p = primaryRef.current;
        if (p && p !== t && splitRef.current?.other !== t && !isDesk(p) && p !== "help") return setOther(t, "right");
        navigate(t);
      },
    }),
    [isDesk, labTarget, navigate, scope, setLayout, setOther, showFromDesk],
  );
  useAppBridge(bridge);

  const helpOnScreen = primary === "help" || split?.other === "help";
  const openHelp = useCallback(() => {
    if (primaryRef.current === "help") return setFocused("primary");
    if (splitRef.current?.other === "help") return setFocused("other");
    setHelpFloating(true);
  }, []);
  const dockHelp = useCallback(
    (side: Side = "right") => {
      if (primaryRef.current === "help") return;
      setHelpFloating(false);
      setOther("help", side);
      setFocused("other");
    },
    [setOther],
  );
  const undockHelp = useCallback(() => {
    setHelpFloating(true);
    if (splitRef.current) closePane("help");
    else goPrimary("dashboard");
  }, [closePane, goPrimary]);

  const onDrop = useCallback(
    ({ payload, zone }: DropResult) => {
      const t = payload.target;
      const sp = splitRef.current;
      const prim = primaryRef.current;
      if (!zone) {
        // A pane dragged out of the main area leaves the split; the help chat floats again.
        if (payload.from === "pane") {
          if (t === "help") undockHelp();
          else closePane(t);
        }
        return;
      }
      if (t === "help") setHelpFloating(false);
      if (!sp) {
        if (t === prim || !prim) return;
        setOther(t, zone);
        setFocused("other");
        return;
      }
      const primarySide: Side = sp.side === "left" ? "right" : "left";
      if (t === sp.other || t === prim) {
        if ((t === sp.other ? sp.side : primarySide) !== zone) swapSides();
        return;
      }
      if (zone === sp.side) {
        setOther(t);
        setFocused("other");
      } else if (SECTION_TARGETS.has(t) && !SECTION_TARGETS.has(sp.other)) {
        // Sightings and Help take the saved slot, so a reload keeps them; the tab there moves over.
        goPrimary(sp.other);
        setOther(t, zone);
        setFocused("other");
      } else {
        goPrimary(t);
        setFocused("primary");
      }
    },
    [closePane, goPrimary, setOther, swapSides, undockHelp],
  );

  const status = sightings.status === "loading" && !sightings.loadedAt ? "Loading sightings" : "";

  /* ------------------------------------------------------ pane views */

  /** "…" menu and close button for a pane header. */
  const paneActions = (target: string, role: PaneRole) => {
    // Single view has no pane menu; split panes keep only their undock/close buttons.
    if (role === "single") return null;
    const name = labelFor(target);
    return (
      <>
        {target === "help" ? <IconButton label="Undock help chat" icon={PictureInPicture2} onClick={undockHelp} /> : null}
        <IconButton label={`Close ${name} pane`} icon={X} onClick={() => closePane(target)} />
      </>
    );
  };

  /** The pane's page header: the page's sidebar icon and name (with its detail), and the pane's actions at the right. */
  const stripFor = (target: string | null, role: PaneRole): PageStripProps | null => {
    if (!target) return null;
    const actions = paneActions(target, role);
    if (target === "sightings") {
      return {
        icon: TAB_ICON.sighting,
        name: "Sightings",
        actions: (
          <>
            <TextButton icon={BookOpen} onClick={() => setGuideOpen(true)}>
              How to read
            </TextButton>
            {actions}
          </>
        ),
      };
    }
    if (target === "help") return { icon: CircleHelp, name: "Help", actions };
    const tab = tabFromTarget(target, layout.tabs);
    if (!tab) return null;
    switch (tab.kind) {
      case "dashboard":
        return { icon: TAB_ICON.dashboard, name: "Today", detail: <TodayDate />, actions };
      case "metrics":
        return { icon: TAB_ICON.metrics, name: "Metrics", actions };
      case "markets":
        return { icon: TAB_ICON.markets, name: "Markets", actions };
      case "integrations":
        if (integrationsConnecting) return null;
        return { icon: TAB_ICON[tab.kind], name: titleFor(tab), actions };
      case "graph":
      case "calendar":
        return { icon: TAB_ICON[tab.kind], name: titleFor(tab), actions };
      case "strategy":
        return { icon: TAB_ICON.strategy, name: ASSISTANT_NAME, detail: <ChatTitle tabId={tab.id} />, actions };
      case "ticker":
        return {
          icon: TAB_ICON.ticker,
          name: tab.ticker,
          trail: {
            onBack: () => goBack(role),
            parent: "Markets",
            onParent: () => (role === "other" ? setOther("markets") : goPrimary("markets")),
            current: <CompanyCrumb ticker={tab.ticker} />,
          },
          actions,
        };
      case "sighting":
        return {
          icon: TAB_ICON.sighting,
          name: titleFor(tab),
          actions: (
            <>
              {role === "single" ? (
                <TextButton icon={X} onClick={() => close(tab.id)}>
                  Close
                </TextButton>
              ) : null}
              {actions}
            </>
          ),
        };
    }
  };

  const renderTarget = (target: string | null, role: PaneRole) => {
    if (!target) {
      return (
        <>
          <CardHeader title="Workspace" hideTitle />
          <NoTabs onOpen={(kind) => api.openTab(kind)} />
        </>
      );
    }
    // The page header (stripFor) names the page and carries the pane's buttons; the views below add only their own.
    if (target === "sightings") return <SightingsListView />;
    if (target === "help") return <HelpThread view={helpView} autoFocus />;
    const tab = tabFromTarget(target, layout.tabs);
    if (!tab) return renderTarget(null, role);
    if (tab.kind === "strategy") return <StrategyTab key={tab.id} tabId={tab.id} />;
    if (tab.kind === "ticker") {
      // The stock page lays out its own two panels, each scrolling on its own.
      return (
        <div key={tab.id} role="region" aria-label={titleFor(tab)} className="relative flex min-h-0 flex-1 flex-col">
          <TickerTab ticker={tab.ticker} />
        </div>
      );
    }
    if (tab.kind === "integrations") {
      return (
        <div key={tab.id} role="region" aria-label={titleFor(tab)} className="relative flex min-h-0 flex-1 flex-col">
          <IntegrationsView onConnectPage={setIntegrationsConnecting} />
        </div>
      );
    }
    if (tab.kind === "dashboard" || tab.kind === "metrics" || tab.kind === "markets") {
      // Today starts with the greeting, the Falcon AI composer and suggestions; Metrics and Markets are empty for now.
      return (
        <div key={tab.id} role="region" aria-label={titleFor(tab)} className="relative flex min-h-0 flex-1 flex-col">
          {tab.kind === "dashboard" ? <TodayHome signedIn={viewer.client !== null} /> : null}
        </div>
      );
    }
    return (
      <div key={tab.id} role="region" aria-label={titleFor(tab)} className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          <CardBody fill={tab.kind === "graph" || tab.kind === "calendar"}>
            <TabContent tab={tab} />
          </CardBody>
        </div>
      </div>
    );
  };

  // A stock page alone in the main frame (not in a split) gets the split-screen layout below.
  const primaryTab = !split && primary ? tabFromTarget(primary, layout.tabs) : null;
  const stockTicker = primaryTab?.kind === "ticker" ? primaryTab.ticker : null;

  // What the feedback form says the person is looking at: "Today", "NVDA stock page", "Graph and Calendar".
  const pageName = (target: string | null): string => {
    if (!target) return "Workspace";
    const tab = tabFromTarget(target, layout.tabs);
    if (tab?.kind === "ticker") return `${tab.ticker} stock page`;
    if (tab?.kind === "dashboard") return "Today";
    return labelFor(target);
  };
  const feedbackPage = split ? `${pageName(primary)} and ${pageName(split.other)}` : pageName(primary);

  const pane = (target: string | null, role: PaneRole) => (
    <Pane
      key={role === "single" ? "single" : `${role}:${target}`}
      role={role}
      target={target}
      label={target ? labelFor(target) : "Workspace"}
      focused={role !== "single" && (role === focused)}
      onFocus={() => role !== "single" && setFocused(role)}
    >
      {(() => {
        const strip = stripFor(target, role);
        return strip ? <PageStrip {...strip} /> : null;
      })()}
      {renderTarget(target, role)}
    </Pane>
  );

  return (
    <WorkspaceContext.Provider value={api}>
      <HowToReadFirstVisit />
      <HowToReadDialog open={guideOpen} onClose={closeGuide} />
      <SettingsDialog
        open={settingsOpen}
        initialSection={settingsSection ?? undefined}
        onClose={closeSettings}
        onHelp={() => {
          setSettingsOpen(false);
          openHelp();
        }}
      />
      <div className="lg:hidden">
        <CompactToday />
      </div>

      <DragDockProvider areaRef={areaRef} onDrop={onDrop}>
        {/* The dark banner on top; under it the app (sidebar and main frame) in a rounded card on the banner's dark backdrop. */}
        <div className={`hidden h-[100dvh] flex-col overflow-hidden lg:flex ${BANNER_BG}`} style={{ fontFamily: GEIST }}>
          <AppBanner page={feedbackPage} />
          <div className={`flex min-h-0 flex-1 overflow-hidden bg-page text-fore ${APP_FRAME}`}>
            <Sidebar
              items={RAILS.portfolio}
              current={current}
              onNav={nav}
              split={{
                marked: split && primary ? new Set([primary, split.other]) : EMPTY_SET,
                primaryTarget: primary,
                targetOf: navTarget,
                onSplit: (id) => splitWith(id === "strategy" ? labTarget() : id),
                onCloseSplit: closePane,
              }}
              onHelp={openHelp}
              onSignOut={signOut}
              app={{
                collapsed: sidebarCollapsed,
                onToggleCollapsed: toggleSidebar,
                search: ({ expanded, tip }) => <StockSearch expanded={expanded} hint={mac ? "⌘K" : "Ctrl K"} tip={tip} />,
                // The selector is off for now (the app stays on the current workspace); flip SHOW_WORKSPACE_SWITCHER to bring it back.
                account: ({ expanded, tip }) => <AccountRow email={viewer.email} expanded={expanded} tip={tip} onSettings={() => openSettings()} onSignOut={signOut} />,
                workspace: SHOW_WORKSPACE_SWITCHER ? ({ expanded, tip }) => <WorkspaceSwitcher api={workspaces} expanded={expanded} tip={tip} /> : undefined,
              }}
              status={
                <>
                  {status}
                  {sightings.sample ? <span className="block text-warn">Sample data, development only</span> : null}
                </>
              }
            />
            {stockTicker ? (
              // A stock page on its own is a split screen: two of the main frame side by side (the right one 352px wide), each with its
              // own header strip; the left carries the back arrow and "Markets > Company", the right holds the earnings card and Linked companies (stock/StockSide.tsx).
              // With nothing for the right frame (no earnings card, no links) it folds away and the left one takes the width (StockScreen).
              <StockScreen key={stockTicker} ticker={stockTicker} areaRef={areaRef} label={labelFor(primary ?? "")} strip={stripFor(primary, "single")} />
            ) : (
              // One white frame beside the sidebar, from the top of the app frame down; the panes fill it.
              <div className={`my-3 mr-3 flex-1 ${MAIN_FRAME}`}>
                <div ref={areaRef} className={`flex min-h-0 min-w-0 flex-1 ${split ? "p-1.5" : ""}`}>
                  {split ? (
                    <SplitArea
                      ratio={split.ratio}
                      onRatio={(ratio) => setLayout((l) => (l.split ? { ...l, split: { ...l.split, ratio } } : l))}
                      left={split.side === "left" ? pane(split.other, "other") : pane(primary, "primary")}
                      right={split.side === "left" ? pane(primary, "primary") : pane(split.other, "other")}
                    />
                  ) : (
                    pane(primary, "single")
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        {help.floating && !helpOnScreen ? <FloatingHelp userId={viewer.userId} view={helpView} onClose={() => setHelpFloating(false)} onDock={() => dockHelp("right")} /> : null}
      </DragDockProvider>
    </WorkspaceContext.Provider>
  );
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/** The white frame beside the sidebar (the stock page shows two of them side by side). */
const MAIN_FRAME = "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]";

/**
 * A stock page on its own: two main frames side by side, the right one 352px
 * (earnings card and Linked companies, stock/StockSide.tsx). The right frame
 * stays while its data loads; when both answers are empty its column eases to
 * zero (COLLAPSE_MS) and then goes, so the left frame has the full width.
 */
function StockScreen({ ticker, areaRef, label, strip }: { ticker: string; areaRef: React.RefObject<HTMLDivElement>; label: string; strip: PageStripProps | null }) {
  const side = useSideFrame(ticker);
  const cols = side.gone ? "grid-cols-[minmax(0,1fr)]" : side.collapsing ? "grid-cols-[minmax(0,1fr)_0px] gap-x-0" : "grid-cols-[minmax(0,1fr)_352px] gap-x-2.5";
  return (
    <div
      ref={areaRef}
      className={`my-3 mr-3 grid min-w-0 flex-1 transition-[grid-template-columns,column-gap] ease-out motion-reduce:transition-none ${cols}`}
      style={{ transitionDuration: `${COLLAPSE_MS}ms` }}
    >
      <section aria-label={label} className={MAIN_FRAME}>
        {strip ? <PageStrip {...strip} /> : null}
        <StockMain ticker={ticker} />
      </section>
      {side.gone ? null : (
        <section
          aria-label={`${ticker} earnings and linked companies`}
          aria-hidden={side.collapsing || undefined}
          className={`${MAIN_FRAME} transition-opacity ease-out motion-reduce:transition-none ${side.collapsing ? "opacity-0" : ""}`}
          style={{ transitionDuration: `${COLLAPSE_MS}ms` }}
        >
          <div className="h-[54px] shrink-0 border-b border-line/[0.08]" />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <StockSide data={side.data} />
          </div>
        </section>
      )}
    </div>
  );
}

type PageStripProps = {
  icon: Icon;
  name: string;
  detail?: React.ReactNode;
  actions?: React.ReactNode;
  /** A page under another (a stock page under Markets): a back arrow and "Parent > current" in place of the icon and name. */
  trail?: { onBack: () => void; parent: string; onParent: () => void; current: React.ReactNode };
};

/**
 * A pane's page header: a 54px strip with the page's sidebar icon, its name in
 * semibold and a detail in regular weight after a comma ("Today, Dec 10,
 * 2026"), the pane's buttons at the right, and a hairline under it. It is the
 * pane's drag handle in split view (`data-pane-header`).
 */
function PageStrip({ icon: I, name, detail, actions, trail }: PageStripProps) {
  if (trail) {
    return (
      <div data-pane-header className="flex h-[54px] shrink-0 items-center gap-3 border-b border-line/[0.08] pl-3 pr-2">
        <button
          type="button"
          onClick={trail.onBack}
          aria-label="Back"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-line/[0.05] text-fore-2 outline-none transition-colors hover:bg-line/[0.09] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} size={32} strokeWidth={ICON_STROKE} color="currentColor" style={{ width: 16, height: 16 }} aria-hidden />
        </button>
        <span aria-hidden className="h-5 w-px shrink-0 bg-line/[0.1]" />
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center">
          <ol className="flex min-w-0 items-center gap-1.5 text-fs-14 leading-fs-20">
            <li className="shrink-0">
              <button
                type="button"
                onClick={trail.onParent}
                className="rounded text-fore-3 outline-none transition-colors hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
              >
                {trail.parent}
              </button>
            </li>
            <li aria-hidden className="shrink-0 text-faint">
              <ChevronRight width={14} height={14} strokeWidth={ICON_STROKE} />
            </li>
            <li className="min-w-0">
              <h1 aria-current="page" className="truncate font-medium text-fore">
                {trail.current}
              </h1>
            </li>
          </ol>
        </nav>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
    );
  }
  return (
    <div data-pane-header className="flex h-[54px] shrink-0 items-center gap-3 border-b border-line/[0.08] pl-4 pr-2">
      <h1 className="flex min-w-0 flex-1 items-center gap-2 text-fs-14 leading-fs-20 text-fore">
        <I width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          <span className="font-semibold">{name}</span>
          {detail}
        </span>
      </h1>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  );
}

/** ", <text>" after a page name in its header, in regular weight; nothing when there is no text. */
function StripDetail({ text }: { text: string | null | undefined }) {
  return text ? <span className="text-fore-3">, {text}</span> : null;
}

/** Today's date in New York ("Dec 10, 2026"); rechecked every minute, so it turns over at midnight. */
function TodayDate() {
  const fmt = useMemo(() => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }), []);
  const [date, setDate] = useState(() => fmt.format(new Date()));
  useEffect(() => {
    const t = setInterval(() => setDate(fmt.format(new Date())), 60_000);
    return () => clearInterval(t);
  }, [fmt]);
  return <StripDetail text={date} />;
}

/** A stock page's company name in its header trail; the ticker until the name loads. */
function CompanyCrumb({ ticker }: { ticker: string }) {
  return <>{useCompanyName(ticker) ?? ticker}</>;
}

/** The open Falcon AI chat's title, when it is short and on one line; the chat list shows just "Falcon AI". */
function ChatTitle({ tabId }: { tabId: string }) {
  const title = useOpenChat(tabId)?.title.trim() ?? "";
  return <StripDetail text={title && title.length <= 48 && !/[\r\n]/.test(title) ? title : null} />;
}

/** The sidebar's workspace selector (WorkspaceSwitcher.tsx), hidden for now; its menu and the workspace index stay in place. */
const SHOW_WORKSPACE_SWITCHER = false;

/** One view in the main frame; in split view a pane whose header drags (out to undock, onto the other half to swap). */
function Pane({
  role,
  target,
  label,
  focused,
  onFocus,
  children,
}: {
  role: PaneRole;
  target: string | null;
  label: string;
  focused: boolean;
  onFocus: () => void;
  children: React.ReactNode;
}) {
  const { begin } = useDragDock();
  return (
    <section
      aria-label={role === "single" ? undefined : `${label} pane${focused ? ", in focus" : ""}`}
      // Inside the main frame: one pane fills it flush; split, each pane is outlined only while in focus.
      className={`flex min-w-0 flex-1 flex-col bg-surface ${
        role === "single" ? "" : `rounded-lg border transition-colors ${focused ? "border-line/[0.16]" : "border-transparent"}`
      }`}
      onPointerDownCapture={onFocus}
      onFocusCapture={onFocus}
      onPointerDown={(e) => {
        if (role === "single" || !target) return;
        const el = e.target as HTMLElement;
        if (!el.closest("[data-pane-header]") || el.closest("button, a, input, textarea, select, [role=combobox], [role=listbox], [role=menu]")) return;
        begin(e, { target, label, from: "pane" });
      }}
    >
      {children}
    </section>
  );
}

function TabContent({ tab }: { tab: Tab }) {
  switch (tab.kind) {
    case "dashboard":
    case "metrics":
    case "markets":
    case "integrations":
      // Rendered in renderTarget.
      return null;
    case "graph":
      return <GraphTab />;
    case "calendar":
      return <CalendarView />;
    case "ticker":
      return <TickerTab ticker={tab.ticker} />;
    case "sighting":
      return <SightingTab cardId={tab.cardId} />;
    case "strategy":
      return <StrategyTab />;
  }
}

function NoTabs({ onOpen }: { onOpen: (kind: "dashboard" | "graph") => void }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onOpen("dashboard")}
          className="inline-flex h-9 items-center rounded-lg bg-solid px-4 text-fs-13 text-solid-ink outline-none transition-colors hover:bg-solid-hover focus-visible:ring-2 focus-visible:ring-line/30"
        >
          Open dashboard
        </button>
        <button
          type="button"
          onClick={() => onOpen("graph")}
          className="inline-flex h-9 items-center rounded-lg border border-line/10 px-4 text-fs-13 text-fore outline-none transition-colors hover:bg-surface-hover focus-visible:border-line/40"
        >
          Open graph
        </button>
      </div>
    </div>
  );
}

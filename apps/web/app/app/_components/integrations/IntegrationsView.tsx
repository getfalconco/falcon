"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { CheckmarkCircle02Icon, Compass01Icon, FilterHorizontalIcon, Search01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  BROKERS,
  REGIONS,
  REGION_LABEL,
  TEST_BROKER,
  TEST_BROKER_DESCRIPTION,
  TEST_BROKER_INTEGRATION,
  brokerDescription,
  filterBrokers,
  testBrokerImport,
  type Broker,
  type BrokerRegion,
} from "@/lib/integrations";
import { holdingsOf } from "@/lib/portfolio-holdings";
import { fetchPortfolioSources, importBrokerHoldings, openBrokerWindow, type PortfolioSources } from "@/lib/portfolio-client";
import { useWorkspace } from "../context";
import { PaperStartForm } from "../today/PaperStartForm";
import { ConnectPage } from "./ConnectPage";

/**
 * Integrations: the brokerages Falcon imports from (lib/integrations.ts), as
 * cards in a grid under one category, Brokers. Browse lists them all;
 * Connected lists connected ones (only Falcon Paper once its account
 * exists: the import is one-time and keeps no link). Search filters by name as you type; Filters
 * narrows by region.
 *
 * Connect runs the read-only SnapTrade import (lib/portfolio-client.ts
 * importBrokerHoldings): a
 * window opens on SnapTrade's Connection Portal at that broker's login; the
 * positions come back into the portfolio and nothing stays linked.
 *
 * Falcon Paper: its Connect opens the starting balance field in the card
 * (PaperStartForm, the Today feed's) and creates the paper account (in memory
 * in the preview); with one already, the card shows Connected.
 *
 * A card's Connect first opens ConnectPage for that integration in place of
 * the grid and its top row; `onConnectPage` tells the Workspace so it hides
 * the page header too. The page's own Connect button runs the import.
 *
 * Robinhood [TEST] (TEST_BROKER_INTEGRATION in lib/integrations.ts), after
 * Falcon Paper: its Connect skips SnapTrade and saves a sample Robinhood
 * import through the same steps as a real one (connectTest).
 *
 * Entrance: the top row, the heading and the cards fade and rise one after
 * another (.today-in in globals.css; no delays under reduced motion).
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const STEP_MS = 45;
const enter = (step: number) => ({ "--today-delay": `${step * STEP_MS}ms` }) as CSSProperties;
/** The secondary button of the stock page header (Trade), shared look. */
const SECONDARY =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line/[0.12] bg-white px-3 text-fs-13 font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#F7F7F6] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-surface-hover";

/** Falcon's own paper account, first in the grid. Not a SnapTrade broker: its Connect creates the paper account. */
export const FALCON_PAPER: Broker = {
  slug: "falcon-paper",
  name: "Falcon Paper",
  regions: REGIONS,
  icon: { kind: "app", src: "/brand/falcon-icon-on-light.png", inset: true, zoom: 0.6 },
  snaptrade: "",
};
const FALCON_PAPER_DESCRIPTION = "Practice trading with a paper account.";
const CATALOG: Broker[] = TEST_BROKER_INTEGRATION ? [FALCON_PAPER, TEST_BROKER, ...BROKERS] : [FALCON_PAPER, ...BROKERS];
const DESCRIPTION: Record<string, string> = { [FALCON_PAPER.slug]: FALCON_PAPER_DESCRIPTION, [TEST_BROKER.slug]: TEST_BROKER_DESCRIPTION };

type Tab = "browse" | "connected";
type Note = { tone: "ok" | "error"; text: string };

function Hi({ icon, px, className }: { icon: IconSvgElement; px: number; className?: string }) {
  return <HugeiconsIcon icon={icon} size={32} strokeWidth={2} color="currentColor" className={className} style={{ width: px, height: px }} aria-hidden />;
}

export function IntegrationsView({ onConnectPage }: { onConnectPage?: (open: boolean) => void } = {}) {
  const { getToken, setPortfolio, saveImport, userId, holdings } = useWorkspace();
  const [tab, setTab] = useState<Tab>("browse");
  const [query, setQuery] = useState("");
  const [regions, setRegions] = useState<ReadonlySet<BrokerRegion>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [sources, setSources] = useState<PortfolioSources | null>(null);
  const [opened, setOpened] = useState<Broker | null>(null);
  const [paperOpen, setPaperOpen] = useState(false);
  const paperConnected = holdings.paper !== null;
  const abortRef = useRef<AbortController | null>(null);
  const preview = userId === "preview" || userId.startsWith("preview:");

  useEffect(() => {
    let live = true;
    void fetchPortfolioSources().then((s) => live && setSources(s));
    return () => {
      live = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    onConnectPage?.(opened !== null);
  }, [onConnectPage, opened]);
  useEffect(() => () => onConnectPage?.(false), [onConnectPage]);
  const closePage = useCallback(() => setOpened(null), []);

  const shown = useMemo(
    () => filterBrokers(tab === "browse" ? CATALOG : paperConnected ? [FALCON_PAPER] : [], query, regions),
    [tab, query, regions, paperConnected],
  );

  const connect = useCallback(
    async (broker: Broker) => {
      if (busy) return;
      setNote(null);
      if (preview) return setNote({ tone: "error", text: "Sign in to connect a broker." });
      if (sources && !sources.broker) return setNote({ tone: "error", text: "Broker connections aren't available yet." });
      // Opened inside the click so pop-up blockers allow it; pointed at SnapTrade once the link is back.
      const popup = openBrokerWindow();
      if (!popup) return setNote({ tone: "error", text: "Allow pop-ups for this site to connect your broker." });
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setBusy(broker.slug);
      try {
        const token = await getToken();
        if (!token) throw new Error("Sign in again to connect a broker.");
        const result = await importBrokerHoldings(popup, { Authorization: `Bearer ${token}` }, { broker: broker.snaptrade, signal: ctrl.signal });
        if (!result) return; // The window was closed before finishing.
        const holdings = result.holdings ?? [];
        if (!holdings.length) throw new Error("No holdings came back from your broker. Try again.");
        setPortfolio(holdings.map((h) => ({ ticker: h.ticker, name: h.name })));
        if (result.import) await saveImport(result.import);
        setNote({ tone: "ok", text: `Imported ${holdings.length} ${holdings.length === 1 ? "position" : "positions"} from your broker.` });
      } catch (err) {
        if (!popup.closed) popup.close();
        if (ctrl.signal.aborted) return;
        setNote({ tone: "error", text: err instanceof Error ? err.message : "We couldn't connect your broker." });
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
        setBusy(null);
      }
    },
    [busy, getToken, preview, saveImport, setPortfolio, sources],
  );

  /** Robinhood [TEST]: the sample import, saved like a real one (in memory in the preview). */
  const connectTest = useCallback(async () => {
    if (busy) return;
    setNote(null);
    setBusy(TEST_BROKER.slug);
    try {
      const imp = testBrokerImport();
      const holdings = holdingsOf(imp);
      setPortfolio(holdings.map((h) => ({ ticker: h.ticker, name: h.name })));
      await saveImport(imp, { keepInMemory: preview });
      setNote({ tone: "ok", text: `Imported ${holdings.length} ${holdings.length === 1 ? "position" : "positions"} from your broker.` });
    } catch (err) {
      setNote({ tone: "error", text: err instanceof Error ? err.message : "We couldn't connect your broker." });
    } finally {
      setBusy(null);
    }
  }, [busy, preview, saveImport, setPortfolio]);

  if (opened) {
    return (
      <ConnectPage
        broker={opened}
        busy={busy === opened.slug}
        note={note}
        onBack={closePage}
        onConnect={opened === TEST_BROKER ? () => void connectTest() : () => void connect(opened)}
      />
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1000px] px-8 pb-12 pt-6">
        <div className="today-in flex flex-wrap items-center justify-between gap-3" style={enter(0)}>
          <Tabs value={tab} onChange={setTab} />
          <div className="flex items-center gap-2">
            <FiltersMenu value={regions} onChange={setRegions} />
            <label className="flex h-8 w-[220px] items-center gap-2 rounded-lg border border-line/[0.1] bg-surface px-2.5 text-quiet transition-colors focus-within:border-line/[0.2] dark:bg-raised">
              <Hi icon={Search01Icon} px={15} className="shrink-0" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                aria-label="Search integrations"
                className="min-w-0 flex-1 bg-transparent text-fs-13 text-fore outline-none placeholder:text-faint-2 [&::-webkit-search-cancel-button]:hidden"
              />
            </label>
          </div>
        </div>

        {note ? (
          <p role={note.tone === "error" ? "alert" : "status"} className={`mt-4 rounded-lg px-3 py-2 text-fs-13 leading-fs-18 ${note.tone === "error" ? "bg-line/[0.05] text-fore-2" : "bg-line/[0.05] text-fore"}`}>
            {note.text}
          </p>
        ) : null}

        {tab === "browse" || shown.length ? (
          <section aria-labelledby="integrations-brokers" className="mt-7">
            <h2 id="integrations-brokers" className="today-in text-fs-13 font-medium leading-fs-20 text-fore-3" style={enter(1)}>
              Brokers
            </h2>
            {shown.length ? (
              <ul className="mt-2.5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,272px),1fr))] gap-3">
                {shown.map((b, i) => {
                  const paper = b === FALCON_PAPER;
                  return (
                    <li key={b.slug} className="today-in" style={enter(2 + i)}>
                      <BrokerCard
                        broker={b}
                        description={DESCRIPTION[b.slug]}
                        busy={busy === b.slug}
                        disabled={busy !== null || (paper && paperOpen)}
                        connected={paper && paperConnected}
                        onConnect={paper ? () => setPaperOpen(true) : () => setOpened(b)}
                      >
                        {paper && paperOpen && !paperConnected ? <PaperStartForm onCancel={() => setPaperOpen(false)} className="mt-3" /> : null}
                      </BrokerCard>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2.5 text-fs-13 text-quiet">No brokers match {query.trim() ? `"${query.trim()}"` : "these filters"}.</p>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** Browse / Connected, in the app's segmented style; arrow keys move the choice. */
function Tabs({ value, onChange }: { value: Tab; onChange: (t: Tab) => void }) {
  const items: { value: Tab; label: string; icon: IconSvgElement }[] = [
    { value: "browse", label: "Browse", icon: Compass01Icon },
    { value: "connected", label: "Connected", icon: CheckmarkCircle02Icon },
  ];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: ReactKeyboardEvent, i: number) => {
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (i + delta + items.length) % items.length;
    onChange(items[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label="Integrations" className="flex h-8 items-center gap-0.5 rounded-[10px] bg-line/[0.05] p-[3px]">
      {items.map((t, i) => {
        const on = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={`inline-flex h-full items-center gap-1.5 rounded-[8px] border px-2.5 text-fs-13 font-medium transition-colors ${FOCUS} ${
              on ? "border-line/[0.12] bg-surface text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-line/[0.1] dark:shadow-none" : "border-transparent text-fore-3 hover:text-fore"
            }`}
          >
            <Hi icon={t.icon} px={14} className={on ? "text-fore" : "text-quiet"} />
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/** Filters: a small menu of regions (checkboxes); the button shows how many are on. */
function FiltersMenu({ value, onChange }: { value: ReadonlySet<BrokerRegion>; onChange: (v: ReadonlySet<BrokerRegion>) => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    itemRefs.current[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const toggle = (r: BrokerRegion) => {
    const next = new Set(value);
    if (next.has(r)) next.delete(r);
    else next.add(r);
    onChange(next);
  };
  const onMenuKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      setOpen(false);
      if (e.key === "Escape") buttonRef.current?.focus();
      return;
    }
    const delta = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const items = itemRefs.current.filter((el): el is HTMLButtonElement => el !== null);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + delta + items.length) % items.length]?.focus();
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-8 items-center gap-1.5 rounded-lg border border-line/[0.1] bg-surface px-2.5 text-fs-13 font-medium text-fore-2 transition-colors hover:text-fore dark:bg-raised ${FOCUS}`}
      >
        <Hi icon={FilterHorizontalIcon} px={15} className="text-quiet" />
        Filters
        {value.size ? <span className="ml-0.5 rounded-full bg-line/[0.08] px-1.5 text-fs-11 leading-fs-16 tabular-nums text-fore">{value.size}</span> : null}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Filter by region"
          onKeyDown={onMenuKey}
          className="absolute right-0 top-full z-20 mt-1.5 w-52 rounded-lg border border-line/[0.1] bg-surface p-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)] dark:border-line/[0.14] dark:bg-raised dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
        >
          <p className="px-2 pb-1 pt-1.5 text-fs-11 font-medium uppercase tracking-[0.06em] text-faint">Region</p>
          {REGIONS.map((r, i) => {
            const on = value.has(r);
            return (
              <button
                key={r}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => toggle(r)}
                className={`flex h-8 w-full items-center justify-between rounded-md px-2 text-left text-fs-13 text-fore transition-colors hover:bg-line/[0.05] focus-visible:bg-line/[0.05] ${FOCUS}`}
              >
                {REGION_LABEL[r]}
                {on ? <Hi icon={Tick02Icon} px={14} className="text-fore" /> : null}
              </button>
            );
          })}
          {value.size ? (
            <>
              <div className="my-1 h-px bg-line/[0.08]" />
              <button
                ref={(el) => {
                  itemRefs.current[REGIONS.length] = el;
                }}
                type="button"
                role="menuitem"
                onClick={() => onChange(new Set())}
                className={`flex h-8 w-full items-center rounded-md px-2 text-left text-fs-13 text-fore-3 transition-colors hover:bg-line/[0.05] hover:text-fore focus-visible:bg-line/[0.05] ${FOCUS}`}
              >
                Clear filters
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function BrokerCard({
  broker,
  description,
  busy,
  disabled,
  connected = false,
  onConnect,
  children,
}: {
  broker: Broker;
  description?: string;
  busy: boolean;
  disabled: boolean;
  connected?: boolean;
  onConnect: () => void;
  children?: ReactNode;
}) {
  return (
    <article className="flex h-full flex-col rounded-xl border border-line/[0.08] bg-surface p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:bg-raised dark:shadow-none">
      <div className="flex items-start justify-between gap-3">
        <BrokerTile broker={broker} />
        {connected ? (
          <span className="inline-flex h-8 shrink-0 items-center gap-1.5 px-1 text-fs-13 font-medium text-fore-3">
            <Hi icon={CheckmarkCircle02Icon} px={15} className="text-up" />
            Connected
          </span>
        ) : (
          <button
            type="button"
            onClick={onConnect}
            disabled={disabled}
            aria-busy={busy || undefined}
            aria-label={`Connect ${broker.name}`}
            className={`${SECONDARY} ${FOCUS}`}
          >
            {busy ? <span aria-hidden className="h-3 w-3 animate-spin rounded-full border-2 border-line/20 border-t-fore/70 motion-reduce:animate-none" /> : null}
            {busy ? "Connecting" : "Connect"}
          </button>
        )}
      </div>
      <h3 className="mt-3 text-fs-14 font-medium leading-fs-20 text-fore">{broker.name}</h3>
      <p className="mt-0.5 text-fs-13 leading-fs-18 text-quiet">
        {/* "Read-only." never breaks at its hyphen. */}
        {(description ?? brokerDescription(broker))
          .split(/(Read-only\.)/)
          .map((part, i) => (part === "Read-only." ? <span key={i} className="whitespace-nowrap">{part}</span> : part))}
      </p>
      {children}
    </article>
  );
}

/** The broker's app icon on a rounded tile (a faint edge keeps white icons' shape); wordmark-only brokers show their first letter. */
export function BrokerTile({ broker }: { broker: Broker }) {
  const icon = broker.icon;
  return (
    <span
      aria-hidden
      className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-black/[0.06] bg-white dark:border-white/[0.08]"
      style={icon.kind === "app" && icon.bg ? { background: icon.bg } : undefined}
    >
      {icon.kind === "app" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here.
        <img
          src={icon.src}
          alt=""
          width={40}
          height={40}
          decoding="async"
          className={icon.inset ? "h-7 w-7 object-contain" : "h-full w-full object-cover"}
          style={icon.zoom ? { transform: `scale(${icon.zoom})` } : undefined}
        />
      ) : (
        <svg viewBox={icon.viewBox} className="h-[22px] w-[22px]">
          <image href={icon.src} width={icon.width} height={icon.height} />
        </svg>
      )}
    </span>
  );
}

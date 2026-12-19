"use client";

import { useRef, useState } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  BankIcon,
  Bookmark01Icon,
  Building03Icon,
  CpuIcon,
  CubeIcon,
  Factory01Icon,
  Medicine02Icon,
  MoreHorizontalIcon,
  OilBarrelIcon,
  PlugSocketIcon,
  ShoppingBag01Icon,
  ShoppingBasket01Icon,
  Wifi01Icon,
} from "@hugeicons/core-free-icons";
import { ORDER_EXECUTION_ENABLED } from "@/lib/features";
import { companyNameFor } from "@/lib/workspace/feed";
import { useSymbolName } from "@/lib/workspace/symbols";
import { useCompanySector } from "@/lib/workspace/company-sector";
import { useWorkspace } from "../context";
import { ICON_BUTTON } from "../shell/ui";
import { StockChart } from "../stock/StockChart";
import { StockOverview } from "../stock/StockOverview";
import { COLLAPSE_MS, StockSide, useSideFrame } from "../stock/StockSide";
import { TradeSheet } from "../stock/TradeSheet";
import { PositionLogo } from "./PositionLogo";

/**
 * Company name for a ticker: the symbol lists first (the same data as the top
 * bar search), then the portfolio and the feed, then the ticker itself.
 * `null` while the lists are still answering.
 */
export function useCompanyName(ticker: string): string | null {
  const { feed, portfolio } = useWorkspace();
  const listed = useSymbolName(ticker);
  if (listed !== null) return listed ?? null;
  return portfolio.find((p) => p.ticker === ticker)?.name || companyNameFor(feed, ticker) || ticker;
}

/** A Hugeicons free icon drawn at 32 and fitted to `px`, like the sidebar's icons (Sidebar.tsx DashboardIcon). */
function Hi({ icon, px, className }: { icon: IconSvgElement; px: number; className?: string }) {
  return <HugeiconsIcon icon={icon} size={32} strokeWidth={2} color="currentColor" className={className} style={{ width: px, height: px }} aria-hidden />;
}

/** One small icon per sector (scripts/sic-sectors.mjs names); an office building for anything else. */
const SECTOR_ICON: Record<string, IconSvgElement> = {
  "Communication Services": Wifi01Icon,
  "Consumer Discretionary": ShoppingBag01Icon,
  "Consumer Staples": ShoppingBasket01Icon,
  Energy: OilBarrelIcon,
  Financials: BankIcon,
  "Health Care": Medicine02Icon,
  Industrials: Factory01Icon,
  "Information Technology": CpuIcon,
  Materials: CubeIcon,
  "Real Estate": Building03Icon,
  Utilities: PlugSocketIcon,
};

/**
 * The stock page is a split screen (Workspace.tsx): two frames side by side,
 * each with its own header strip. The left frame (two thirds) carries the back
 * arrow and "Markets > Company", then this column; the right one holds the
 * earnings card and Linked companies (stock/StockSide.tsx). Trade in the
 * header opens the order ticket as a side sheet (stock/TradeSheet.tsx); it is
 * hidden while ORDER_EXECUTION_ENABLED (lib/features.ts) is false.
 */

/** The left frame's body: the company header, the chart and the overview; scrolls on its own. */
export function StockMain({ ticker }: { ticker: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-ticker={ticker}>
      <CompanyHeader ticker={ticker} />
      <StockChart ticker={ticker} />
      <StockOverview ticker={ticker} />
    </div>
  );
}

/**
 * The stock page inside one pane of a workspace split: the same two columns, a hairline between them. Like the
 * page on its own (Workspace.tsx StockScreen), an empty right column folds away once its data has answered.
 */
export function TickerTab({ ticker }: { ticker: string }) {
  const side = useSideFrame(ticker);
  const cols = side.gone ? "grid-cols-[minmax(0,1fr)]" : side.collapsing ? "grid-cols-[minmax(0,2fr)_minmax(0,0fr)]" : "grid-cols-[minmax(0,2fr)_minmax(0,1fr)]";
  return (
    <div className={`grid min-h-0 flex-1 transition-[grid-template-columns] ease-out motion-reduce:transition-none ${cols}`} style={{ transitionDuration: `${COLLAPSE_MS}ms` }}>
      <div className="flex min-h-0 flex-col">
        <StockMain ticker={ticker} />
      </div>
      {side.gone ? null : (
        <div aria-hidden={side.collapsing || undefined} className="min-h-0 overflow-y-auto border-l border-line/[0.08]">
          <StockSide data={side.data} />
        </div>
      )}
    </div>
  );
}

/** Logo tile, company name, sector line, and the bookmark and more buttons at the bottom right. */
function CompanyHeader({ ticker }: { ticker: string }) {
  const name = useCompanyName(ticker);
  const sector = useCompanySector(ticker);
  const label = name || ticker;
  return (
    // Phone (below lg): the buttons go to their own row under the name, so the name keeps the width.
    <header className="flex items-center gap-5 px-7 pb-6 pt-7 max-lg:flex-wrap max-lg:gap-4 max-lg:px-5 max-lg:pt-5">
      <PositionLogo row={{ kind: "stock", ticker, symbol: ticker, label }} size={56} tile={{ size: 92, radius: 18 }} />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-fs-28 font-medium max-lg:line-clamp-2 max-lg:whitespace-normal max-lg:text-fs-24 leading-tight tracking-[-0.01em] text-fore">{name ?? ticker}</h2>
        {sector ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-fs-14 leading-fs-20 text-fore-3">
            <Hi icon={SECTOR_ICON[sector] ?? Building03Icon} px={16} className="shrink-0 text-faint" />
            <span className="truncate">{sector}</span>
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 self-end max-lg:w-full">
        {ORDER_EXECUTION_ENABLED ? <TradeButton ticker={ticker} /> : null}
        <WatchButton ticker={ticker} name={name && name !== ticker ? name : ""} />
        <button
          type="button"
          aria-label="More"
          // TODO: the stock page's menu (alerts, share, open in Graph); nothing yet.
          onClick={() => undefined}
          className={ICON_BUTTON}
        >
          <Hi icon={MoreHorizontalIcon} px={18} />
        </button>
      </div>
    </header>
  );
}

/** Trade: opens the order ticket as a side sheet over the page; focus comes back here when it closes. */
function TradeButton({ ticker }: { ticker: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="mr-1.5 inline-flex h-8 items-center rounded-md border border-line/[0.12] bg-white px-3 text-fs-13 font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition-colors hover:bg-[#F7F7F6] focus-visible:ring-2 focus-visible:ring-line/20 dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-surface-hover"
      >
        Trade
      </button>
      <TradeSheet ticker={ticker} open={open} onClose={() => setOpen(false)} returnFocus={ref} />
    </>
  );
}

/**
 * Bookmark: adds the ticker to the member's ticker list or takes it off (the
 * portfolio list, onboarding_responses.watchlist through setPortfolio; in
 * memory only in the preview). A ticker with a stored position stays: taking
 * it off the list would delete that position (/api/onboarding prunes them).
 */
function WatchButton({ ticker, name }: { ticker: string; name: string }) {
  const { portfolio, portfolioSet, portfolioLoaded, setPortfolio, holdings } = useWorkspace();
  const on = portfolioSet.has(ticker);
  const held = holdings.data?.positions.some((p) => p.ticker === ticker) ?? false;
  const locked = on && held;
  const toggle = () => {
    if (!portfolioLoaded || locked) return;
    setPortfolio(on ? portfolio.filter((p) => p.ticker !== ticker) : [...portfolio, { ticker, name }]);
  };
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-disabled={!portfolioLoaded || locked || undefined}
      aria-label={locked ? `${ticker} is held in your portfolio` : on ? `Remove ${ticker} from watchlist` : `Add ${ticker} to watchlist`}
      title={locked ? "Held in your portfolio" : on ? "Remove from watchlist" : "Add to watchlist"}
      onClick={toggle}
      className={`${ICON_BUTTON} ${on ? "text-fore" : ""} aria-disabled:cursor-default`}
    >
      <Hi icon={Bookmark01Icon} px={18} className={on ? "[&_path]:fill-current" : undefined} />
    </button>
  );
}

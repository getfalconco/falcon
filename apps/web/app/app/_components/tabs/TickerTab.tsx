"use client";

import { companyNameFor } from "@/lib/workspace/feed";
import { useSymbolName } from "@/lib/workspace/symbols";
import { useWorkspace } from "../context";
import { EarningsCard, useEarningsMove } from "./EarningsCard";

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

/** The ticker page's title in the pane header: the company name, not the ticker. */
export function TickerTitle({ ticker }: { ticker: string }) {
  const name = useCompanyName(ticker);
  return <span title={ticker}>{name ?? ""}</span>;
}

/** The ticker page body: the earnings card top right when a report is near (loaded after the page); other sections go in this column. */
export function TickerTab({ ticker }: { ticker: string }) {
  const earnings = useEarningsMove(ticker);
  return (
    <div className="mx-auto flex w-full max-w-[var(--f-w-ticker)] flex-col gap-6 px-7 py-6" data-ticker={ticker}>
      {earnings ? (
        <div className="flex justify-end">
          <EarningsCard card={earnings} />
        </div>
      ) : null}
    </div>
  );
}

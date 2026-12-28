"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import PerformanceChart from "./PerformanceChart";
import Positions from "./Positions";
import RefreshButton from "./RefreshButton";
import StatsStrip from "./StatsStrip";
import StockStrip from "./StockStrip";
import SignalDetail from "./SignalDetail";
import { tradeDetail, tradeKey } from "./TradeLog";
import { NO_CHOICES, assetOf, keepExisting, matches, type Choices } from "./choices";
import type { Portfolio } from "./portfolio";
import styles from "./portfolio.module.css";
import { useEscape } from "./useEscape";

/** The title row stays in place; everything under it scrolls. */
export default function PortfolioOverview({ loaded }: { loaded: Portfolio }) {
  const [portfolio, setPortfolio] = useState(loaded);
  const [loading, setLoading] = useState(false);
  // Null is all of them. Only the label in the strip follows this for now: there is one set of numbers.
  const [account, setAccount] = useState<string | null>(null);
  /** The signal of the selected position. Once that is closed, the whole portfolio is back. */
  const [selected, setSelected] = useState<string | null>(null);
  /** What the buttons above the chart choose. Lasts until the page is loaded again. */
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  /** The trade whose detail is open: its numbers follow a refresh. */
  const [openTrade, setOpenTrade] = useState<string | null>(null);
  const trade = portfolio.trades.find((t) => tradeKey(t) === openTrade);
  const holding = portfolio.holdings.find((h) => h.signal.id === selected && !h.closed);
  const deselect = () => setSelected(null);
  useEscape(holding !== undefined, deselect);
  const choose = (next: Choices) => {
    setChoices(next);
    // A filter that leaves the selected position out ends its selection; one set before does not.
    if (holding && matches(choices, assetOf(holding)) && !matches(next, assetOf(holding))) deselect();
  };
  const load = (loaded: Portfolio) => {
    setPortfolio(loaded);
    setChoices((c) => keepExisting(c, loaded));
  };
  const { accounts } = portfolio;
  const accountName = accounts.find((a) => a.id === account)?.name ?? "All accounts";
  return (
    <>
      <header className={styles.head}>
        <h1>Portfolio Overview</h1>
        <div className={styles.headControls}>
          {accounts.length > 0 && (
            <div className={styles.accounts} role="group" aria-label="Account">
              <button type="button" aria-pressed={account === null} onClick={() => setAccount(null)}>
                All
              </button>
              {accounts.map(({ id, name }) => (
                <button key={id} type="button" aria-pressed={account === id} onClick={() => setAccount(id)}>
                  {name}
                  <HugeiconsIcon icon={ArrowDown01Icon} size={13} strokeWidth={2} />
                </button>
              ))}
            </div>
          )}
          <RefreshButton onLoading={setLoading} onLoaded={load} />
          <button type="button" className={styles.square} aria-label="Add account">
            <HugeiconsIcon icon={PlusSignIcon} size={15} strokeWidth={2} />
          </button>
        </div>
      </header>
      <div className={styles.body}>
        {holding ? (
          <StockStrip key={holding.signal.id} portfolio={portfolio} holding={holding} onClose={deselect} />
        ) : (
          <StatsStrip portfolio={portfolio} account={accounts.length > 0 ? accountName : undefined} />
        )}
        <PerformanceChart portfolio={portfolio} loading={loading} holding={holding} onDeselect={deselect} choices={choices} onChoose={choose} onOpenTrade={setOpenTrade} />
        <Positions portfolio={portfolio} choices={choices} selected={holding?.signal.id} onSelect={setSelected} onOpenTrade={setOpenTrade} />
      </div>
      {trade && <SignalDetail detail={tradeDetail(trade)} onClose={() => setOpenTrade(null)} />}
    </>
  );
}

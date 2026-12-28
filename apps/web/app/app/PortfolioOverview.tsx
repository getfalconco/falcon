"use client";

import { useState } from "react";
import PerformanceChart from "./PerformanceChart";
import Positions from "./Positions";
import TradeLog from "./TradeLog";
import Value from "./Value";
import { RANGES, daysIn, summaryOf, type Range } from "./chart-range";
import type { Overview } from "./overview";
import styles from "./overview.module.css";
import { money } from "./portfolio";

export default function PortfolioOverview({ portfolio }: { portfolio: Overview }) {
  const [range, setRange] = useState<Range>("All");
  /** The trade that a square or a row of the table points at. */
  const [picked, setPicked] = useState<string | null>(null);
  const [log, setLog] = useState(false);
  const days = daysIn(range, portfolio.days);
  const said = summaryOf(days, portfolio.lastDay);
  const count = log ? portfolio.trades.length : portfolio.positions.length;
  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <div>
          <h1>Portfolio</h1>
          <Value dollars={portfolio.value} />
          <p className={styles.summary}>
            <b className={styles[said.tone]}>{said.change}</b> {said.since} <span className={styles[said.lastTone]}>{said.lastDay}</span>
          </p>
        </div>
        <div className={styles.ranges} role="group" aria-label="Range">
          {RANGES.map((name) => (
            <button key={name} type="button" aria-pressed={name === range} onClick={() => setRange(name)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <PerformanceChart key={range} days={days} openings={portfolio.openings} picked={picked} onPick={setPicked} />
      <section aria-label={log ? "Trade log" : "Positions"}>
        <div className={styles.title}>
          <h2>
            {log ? "Trade log" : "Positions"} <span>{count.toLocaleString("en-US")}</span>
          </h2>
          <button type="button" onClick={() => setLog(!log)}>
            {log ? "Positions" : "Trade log"}
          </button>
          <span>{money(portfolio.cash, { decimals: 0 })} in cash</span>
        </div>
        {log ? <TradeLog trades={portfolio.trades} /> : <Positions positions={portfolio.positions} lines={portfolio.lines} picked={picked} onPick={setPicked} />}
      </section>
    </div>
  );
}

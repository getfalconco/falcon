"use client";

import { useState, type ReactNode } from "react";
import Cards from "./Cards";
import Following, { Corrections } from "./Following";
import InMarket from "./InMarket";
import PerformanceChart from "./PerformanceChart";
import Positions, { detailOf } from "./Positions";
import SignalDetail from "./SignalDetail";
import Sources from "./Sources";
import Unanswered from "./decisions/Unanswered";
import TradeLog, { logOf, passedLog } from "./TradeLog";
import Value from "./Value";
import { RANGES, daysIn, summaryOf, type Range } from "./chart-range";
import type { Held, Overview } from "./overview";
import styles from "./overview.module.css";

type Props = { portfolio: Overview; /** Whether the Analyst chat is on. */ analyst: boolean; /** The list of followed companies. */ following?: ReactNode };

/** What the page showed before anything else was asked for: the value, and why it is what it is. */
export default function PortfolioOverview({ portfolio, analyst, following }: Props) {
  const [range, setRange] = useState<Range>("All");
  /** The trade that a square or a row of the table points at. */
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Held | null>(null);
  const days = daysIn(range, portfolio.days);
  const said = summaryOf(days, portfolio.lastDay);
  const { positions, closed } = portfolio;
  const openings = [...closed.map((t) => ({ ...t, open: false })), ...positions.map((p) => ({ ...p, open: true }))].sort((a, b) => a.opened.localeCompare(b.opened));
  return (
    <div className={styles.page} data-chat={analyst || undefined}>
      <section className={`${styles.panel} ${styles.main}`} aria-label="Value">
        <div className={styles.top}>
          <div>
            <h1>Portfolio</h1>
            <Value dollars={portfolio.value} />
            <p className={styles.summary}>
              <b className={styles[said.tone]}>{said.change}</b> {said.since} <span className={styles[said.lastTone]}>{said.lastDay}</span>
            </p>
          </div>
          {portfolio.said.length > 0 && (
            <p className={styles.said}>
              {portfolio.said.map((sentence, i) => (
                <span key={i}>
                  {sentence.map(({ text, tone }, j) => (tone ? <b key={j} className={styles[tone]}>{text}</b> : text))}{" "}
                </span>
              ))}
            </p>
          )}
        </div>
        <div className={styles.ranges} role="group" aria-label="Range">
          {RANGES.map((name) => (
            <button key={name} type="button" className={styles.pill} aria-pressed={name === range} onClick={() => setRange(name)}>
              {name}
            </button>
          ))}
        </div>
        <PerformanceChart key={range} days={days} notes={portfolio.notes[range]} openings={openings} picked={picked} onPick={setPicked} />
      </section>
      {portfolio.unanswered && <Unanswered count={portfolio.unanswered} />}
      <Cards portfolio={portfolio} analyst={analyst} onOpen={setOpen} />
      <Positions positions={positions} lines={portfolio.lines} picked={picked} onPick={setPicked} onOpen={setOpen} />
      {following}
      <div className={styles.halves}>
        <Sources sources={portfolio.sources} />
        <InMarket portfolio={portfolio} />
      </div>
      <Corrections texts={portfolio.corrected} />
      <More portfolio={portfolio} />
      {open && <SignalDetail detail={detailOf(open)} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** What else there is to know, quietly at the end: what is waited for, every trade, and the signals that led to none. */
function More({ portfolio }: { portfolio: Overview }) {
  const { positions, closedCount, waiting, coming, passed, passedCount } = portfolio;
  const log = logOf(portfolio);
  const views = [
    { name: "Waiting for", count: null, listed: null, there: waiting.length + coming.signals.length > 0, body: <Following portfolio={portfolio} /> },
    { name: "Trade log", count: positions.length + 2 * closedCount, listed: log.length, there: true, body: <TradeLog log={log} /> },
    { name: "Signals without a trade", count: passedCount, listed: passed.length, there: passedCount > 0, body: <TradeLog log={passedLog(passed)} /> },
  ].filter((v) => v.there);
  const [at, setAt] = useState(views[0].name);
  const { name, count, listed, body } = views.find((v) => v.name === at) ?? views[0];
  return (
    <section className={`${styles.panel} ${styles.more}`} aria-label={name}>
      <div className={styles.title}>
        <h2>
          {name} {count !== null && <span>{count.toLocaleString("en-US")}</span>}
        </h2>
        {views.length > 1 && (
          <div className={styles.views} role="group" aria-label="What to list">
            {views.map((v) => (
              <button key={v.name} type="button" className={styles.pill} aria-pressed={v.name === name} onClick={() => setAt(v.name)}>
                {v.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {body}
      {listed !== null && listed < count! && <p className={styles.none}>The newest {listed.toLocaleString("en-US")} are listed.</p>}
    </section>
  );
}

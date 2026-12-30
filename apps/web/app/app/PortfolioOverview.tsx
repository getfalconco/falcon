"use client";

import { useState } from "react";
import PerformanceChart from "./PerformanceChart";
import Value from "./Value";
import Card from "./card/Card";
import { RANGES, daysIn, summaryOf, type Range } from "./chart-range";
import type { Overview } from "./overview";
import styles from "./overview.module.css";

type Props = { portfolio: Overview; /** Whether the Analyst chat is on. */ analyst: boolean };

/** What the page showed before anything else was asked for: the value, and why it is what it is. */
export default function PortfolioOverview({ portfolio, analyst }: Props) {
  const [range, setRange] = useState<Range>("All");
  /** What a square of the chart, a row or a piece of the ring points at. */
  const [picked, setPicked] = useState<string | null>(null);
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
      <Card portfolio={portfolio} picked={picked} onPick={setPicked} />
    </div>
  );
}

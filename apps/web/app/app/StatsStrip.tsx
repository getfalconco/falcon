"use client";

import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { closes, dayReturn, decimal, direction, fullDate, grossShare, money, percent, sortRows, toRows, type Portfolio } from "./portfolio";
import styles from "./portfolio.module.css";

/** A signed percentage in its color. */
function Percent({ value }: { value: number }) {
  const shown = percent(value, { plus: true });
  return <span className={styles[direction(shown)]}>{shown}</span>;
}

export function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.metric}>
      <span className={styles.label}>{label}</span>
      <span className={styles.metricValue}>{children}</span>
    </div>
  );
}

/** A row that scrolls sideways when it does not fit, with a button for each way. */
export function Scroller({ name, children }: { name: string; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ fits: true, start: true, end: false });

  useEffect(() => {
    // Kept here: when the page is left, the refs are empty a moment before the observer stops.
    const [box, el] = [wrap.current!, view.current!];
    const update = () => {
      const fits = el.firstElementChild!.scrollWidth <= box.clientWidth;
      const start = el.scrollLeft <= 1;
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setState((s) => (s.fits === fits && s.start === start && s.end === end ? s : { fits, start, end }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(box);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);

  const move = (way: 1 | -1) => {
    const el = view.current!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: way * el.clientWidth * 0.85, behavior: still ? "auto" : "smooth" });
  };

  return (
    <div className={styles.scroller} ref={wrap}>
      <div className={styles.scrollView} ref={view} tabIndex={state.fits ? undefined : 0} role="group" aria-label={name}>
        <div className={styles.metrics}>{children}</div>
      </div>
      {!state.fits && (
        <div className={styles.arrows}>
          {/* aria-disabled, not disabled: the keyboard focus stays on the button at the end of the row. */}
          <button type="button" aria-label="Scroll metrics left" aria-disabled={state.start} onClick={() => move(-1)}>
            <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={2} />
          </button>
          <button type="button" aria-label="Scroll metrics right" aria-disabled={state.end} onClick={() => move(1)}>
            <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2} />
          </button>
        </div>
      )}
    </div>
  );
}

/** What kind of portfolio this is, like "Virtual money". */
export const Notes = ({ texts }: { texts: string[] }) => (
  <>
    {texts.map((text) => (
      <span key={text} className={styles.note}>
        {text}
      </span>
    ))}
  </>
);

/** The big number, with the last day's change beside it. */
export function Value({ dollars, change, share = 0, since, children }: { dollars: number; change?: number; share?: number; since?: string; children?: ReactNode }) {
  const [whole, cents] = money(dollars).slice(1).split(".");
  const shown = change === undefined ? null : money(change, { plus: true });
  return (
    <span className={styles.value}>
      <span>
        <span className={styles.currency}>$</span>
        <strong>{whole}</strong>.{cents}
      </span>
      {shown && (
        <span className={`${styles.change} ${styles[direction(shown)]}`}>
          {shown} ({percent(share, { plus: true })})
        </span>
      )}
      {since && (
        <span className={styles.period} title={since}>
          1D
        </span>
      )}
      {children}
    </span>
  );
}

export default function StatsStrip({ portfolio: p, account }: { portfolio: Portfolio; account?: string }) {
  // A stock without a price today has neither won nor lost.
  const byToday = sortRows(
    toRows(p).filter((r) => !r.staleSince),
    "todayPct",
    true,
  );
  const before = closes(p.points).at(-2);
  return (
    <section className={styles.strip} aria-label="Portfolio summary">
      <div className={styles.total}>
        {account && <span className={styles.label}>{account}</span>}
        <span className={`${styles.label} ${styles.valueLabel}`}>
          Portfolio Value
          <Notes texts={p.labels} />
        </span>
        <Value dollars={p.value} change={p.dayChange} share={dayReturn(p)} since={before && `Since the close on ${fullDate(before.date)}`} />
      </div>
      <Scroller name="Portfolio metrics">
        <Metric label="Portfolio return">
          <Percent value={p.portfolioReturn} />
        </Metric>
        {[
          { label: "Current winner", row: byToday.at(0) },
          { label: "Current loser", row: byToday.at(-1) },
        ].map(({ label, row }) => (
          <Metric key={label} label={label}>
            {row && <span className={`${styles.ticker} ${styles[direction(percent(row.todayPct))]}`}>{row.symbol}</span>}
            <Percent value={row?.todayPct ?? 0} />
          </Metric>
        ))}
        <Metric label="Best all-time">
          <Percent value={p.bestAllTime} />
        </Metric>
        <Metric label="Max drawdown">
          <span className={styles[direction(percent(-p.maxDrawdown))]}>{percent(p.maxDrawdown)}</span>
        </Metric>
        <Metric label="Sharpe">{p.sharpe === null ? "n/a" : decimal(p.sharpe)}</Metric>
        <Metric label="Net exposure">{percent(p.netExposure)}</Metric>
        <Metric label="Gross exposure">{percent(grossShare(p))}</Metric>
      </Scroller>
    </section>
  );
}

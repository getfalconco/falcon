"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import InformationCircleIcon from "@hugeicons/core-free-icons/InformationCircleIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useState } from "react";
import SignalDetail, { type Detail } from "./SignalDetail";
import { Metric, Notes, Scroller, Value } from "./StatsStrip";
import { companyPath } from "./events/types";
import { tradingDayAfter } from "./market";
import { closes, direction, fullDate, money, percent, ratio, shortDate, toRows, type Holding, type Portfolio, type Row } from "./portfolio";
import styles from "./portfolio.module.css";

const positionDetail = (row: Row, { signal, opened }: Holding): Detail => ({
  signal,
  heading: `${signal.direction === "long" ? "Long" : "Short"} position, opened on ${fullDate(opened)}`,
  note: row.staleSince ? { title: "Stale price", text: `No price since ${fullDate(row.staleSince)}. The position is valued at that day's close.` } : undefined,
  facts: [],
});

/** Dollars and, against what they are measured, a percentage. */
function Profit({ dollars, share }: { dollars: number; share: number }) {
  const shown = money(dollars, { plus: true });
  return (
    <span className={styles[direction(shown)]}>
      {shown} ({percent(share, { plus: true })})
    </span>
  );
}

/** The strip while one position is selected: the stock's price, and what it has brought us. */
export default function StockStrip({ portfolio, holding, onClose }: { portfolio: Portfolio; holding: Holding; onClose: () => void }) {
  const [detailed, setDetailed] = useState(false);
  const { signal, opened, invested, costs, fees, profits } = holding;
  const row = toRows(portfolio).find((r) => r.signal?.id === signal.id)!;
  const total = profits[profits.length - 1];
  const move = row.price - row.previousClose;
  const days = closes(portfolio.points).map((p) => p.date);
  const today = days[days.length - 1];
  const held = days.filter((date) => date >= opened).length;
  const ends = tradingDayAfter(opened, signal.horizonDays);
  const long = signal.direction === "long";
  return (
    <section className={styles.strip} aria-label={`${signal.company}, selected position`}>
      <div className={`${styles.total} ${styles.stock}`}>
        <span className={`${styles.label} ${styles.valueLabel}`}>
          <span className={styles.stockName}>
            <Link href={companyPath(signal.ticker)} prefetch={false} className={`${styles.ticker} ${styles.flat}`} style={{ cursor: "var(--cursor-pointing-hand)" }} title={`Open ${signal.company}`}>
              {signal.ticker}
            </Link>
            <strong>{signal.company}</strong>
          </span>
          <button type="button" className={styles.small} aria-label="Signal details" aria-haspopup="dialog" onClick={() => setDetailed(true)}>
            <HugeiconsIcon icon={InformationCircleIcon} size={14} strokeWidth={1.75} />
          </button>
          <button type="button" className={styles.small} aria-label="Back to the whole portfolio" onClick={onClose}>
            <HugeiconsIcon icon={Cancel01Icon} size={13} strokeWidth={2} />
          </button>
          <Notes texts={portfolio.labels} />
        </span>
        {row.staleSince ? (
          <Value dollars={row.price}>
            <span className={`${styles.percentChip} ${styles.flat}`} title={`No price since ${fullDate(row.staleSince)}`}>
              Stale, {shortDate(row.staleSince)}
            </span>
          </Value>
        ) : (
          <Value dollars={row.price} change={move} share={ratio(move, row.previousClose)} since={opened === today ? "Since we opened it" : "Since the previous close"} />
        )}
      </div>
      <Scroller name="Position metrics">
        <Metric label="Total P&L">
          <Profit dollars={total} share={ratio(total, invested)} />
        </Metric>
        <Metric label="Today's P&L">{row.staleSince ? "-" : <Profit dollars={row.today} share={row.todayPct} />}</Metric>
        <Metric label="Unrealized P&L">
          <Profit dollars={row.unrealized} share={row.unrealizedPct} />
        </Metric>
        <Metric label="Direction">{long ? "Long" : "Short"}</Metric>
        <Metric label="Entry price">{money(row.entry)}</Metric>
        <Metric label="Quantity">{row.quantity.toLocaleString("en-US")}</Metric>
        <Metric label="Market value">{money(row.marketValue)}</Metric>
        <Metric label="Weight">{percent(row.weight)}</Metric>
        <Metric label={long ? "Costs paid" : "Costs and borrow fee paid"}>{money(costs + fees)}</Metric>
        <Metric label="Held">
          {held} of {signal.horizonDays} trading days
        </Metric>
        {ends && <Metric label="Planned close">{fullDate(ends)}</Metric>}
      </Scroller>
      {detailed && <SignalDetail detail={positionDetail(row, holding)} onClose={() => setDetailed(false)} />}
    </section>
  );
}

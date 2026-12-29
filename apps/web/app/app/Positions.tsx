"use client";

import Link from "next/link";
import { LINE_BOX } from "./chart-line";
import { companyPath } from "./events/types";
import type { Held } from "./overview";
import styles from "./overview.module.css";
import { direction, fullDate, money, percent, shortDate } from "./portfolio";
import type { Reason } from "./workflows/reasons";

const openedText = ({ short, opened, staleSince }: Held) => `${short ? "Short since" : "Bought"} ${shortDate(opened)}${staleSince ? `, no price since ${shortDate(staleSince)}` : ""}`;
const endsText = ({ early, ends, day, days }: Held) => (early && ends ? `Ends ${shortDate(ends)}` : `${day} of ${days} days`);

/** The event behind a trade, as a link to its filing where there is one. It stands above the link of the row. */
export function Why({ reason: { text, url } }: { reason: Reason }) {
  if (!url) return <span title={text}>{text}</span>;
  return (
    <a className={styles.filing} href={url} target="_blank" rel="noopener noreferrer" title={text}>
      {text}
    </a>
  );
}

type Props = { positions: Held[]; /** Whether there is a column for the small lines. */ lines: boolean; picked: string | null; onPick: (id: string | null) => void };

/** The open positions. A row is a link to the company's page, and points at its square on the chart. */
export default function Positions({ positions, lines, picked, onPick }: Props) {
  if (positions.length === 0) return <p className={styles.none}>No open positions.</p>;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">Stock</th>
          <th scope="col" className={styles.text}>
            Why
          </th>
          <th scope="col" className={styles.text}>
            Opened
          </th>
          {lines && (
            <th scope="col" className={styles.small}>
              Last 90 days
            </th>
          )}
          <th scope="col">Value</th>
          <th scope="col">Profit</th>
        </tr>
      </thead>
      <tbody>
        {positions.map((p) => {
          const profit = money(p.profit, { plus: true, decimals: 0 });
          return (
            <tr key={p.id} data-on={p.id === picked || undefined} onPointerEnter={() => onPick(p.id)} onPointerLeave={() => onPick(null)}>
              <th scope="row">
                <Link href={companyPath(p.ticker)} prefetch={false} className={styles.stock} onFocus={() => onPick(p.id)} onBlur={() => onPick(null)}>
                  <span className={styles.ticker}>{p.ticker}</span>
                  <span className={styles.name}>
                    {p.name}
                    <small aria-hidden>{p.reason.text}</small>
                    <small aria-hidden>
                      {openedText(p)}, {endsText(p)}
                    </small>
                  </span>
                </Link>
              </th>
              <td className={`${styles.text} ${styles.why}`}>
                <Why reason={p.reason} />
                <small>{p.by.name}</small>
              </td>
              <td className={styles.text}>
                {openedText(p)}
                <small title={p.early ?? (p.ends ? `Planned to end at the open on ${fullDate(p.ends)}` : undefined)}>{endsText(p)}</small>
              </td>
              {lines && (
                <td className={styles.small}>
                  <svg width={LINE_BOX.width} height={LINE_BOX.height} viewBox={`0 0 ${LINE_BOX.width} ${LINE_BOX.height}`} aria-hidden>
                    <path d={p.line} />
                  </svg>
                </td>
              )}
              <td>{money(p.value, { decimals: 0 })}</td>
              <td className={styles[direction(profit)]}>
                {profit}
                <span className={styles.share}>{percent(p.share, { plus: true, decimals: 1 })}</span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

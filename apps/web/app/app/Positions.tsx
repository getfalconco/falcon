"use client";

import { LINE_BOX } from "./chart-line";
import type { Detail } from "./SignalDetail";
import ByYou, { whose } from "./decisions/ByYou";
import type { Held } from "./overview";
import styles from "./overview.module.css";
import { direction, fullDate, money, percent, shortDate } from "./portfolio";
import shared from "./portfolio.module.css";

/** What comes first of a position: its planned end, or its company's results, which nobody announced for that day. */
export function nextOf({ ends, results, early, short }: Held): { day: string | null; text: string } {
  if (results && (!ends || results < ends)) return { day: results, text: "Results expected" };
  return { day: ends, text: `The ${short ? "short" : "trade"} closes${early ? " early" : ""}` };
}

/** All that is known about a position: it opens on a click on its row. */
export function detailOf(p: Held): Detail {
  const profit = money(p.profit, { plus: true, decimals: 0 });
  return {
    ticker: p.ticker,
    company: p.name,
    heading: `${p.short ? "Shorted" : "Bought"} on ${fullDate(p.opened)}`,
    ...(p.early && { note: { title: "Why it closes early", text: `${p.early}.` } }),
    reason: p.reason,
    facts: [
      whose(p.by),
      { name: "Amount", value: money(p.invested, { decimals: 0 }) },
      { name: "Value now", value: money(p.value, { decimals: 0 }) },
      { name: "Profit after costs", value: `${profit}, ${percent(p.share, { plus: true, decimals: 1 })}`, tone: shared[direction(profit)] },
      { name: "Time in trade", value: `${p.day} of ${p.days} days` },
      ...(p.ends ? [{ name: "Planned end", value: `At the open on ${fullDate(p.ends)}` }] : []),
      ...(p.results ? [{ name: "Next results", value: `Expected around ${fullDate(p.results)}` }] : []),
      ...(p.staleSince ? [{ name: "Last price", value: `From ${fullDate(p.staleSince)}` }] : []),
    ],
  };
}

type Props = { positions: Held[]; /** Whether there is a column for the small lines. */ lines: boolean; picked: string | null; onPick: (id: string | null) => void; onOpen: (position: Held) => void };

/** The open positions, what comes first at the top. A row points at its square on the chart, and opens what is known about it. */
export default function Positions({ positions, lines, picked, onPick, onOpen }: Props) {
  return (
    <section className={`${styles.panel} ${styles.positions}`} aria-label="Positions">
      <div className={styles.title}>
        <h2>
          Positions <span>{positions.length}</span>
        </h2>
        {positions.length > 1 && <span>What comes first is at the top</span>}
      </div>
      {positions.length === 0 ? (
        <p className={styles.none}>No open positions.</p>
      ) : (
        <div className={styles.wide}>
          <table className={styles.table} data-lines={lines || undefined}>
            <thead>
              <tr>
                <th scope="col">Stock</th>
                <th scope="col" className={styles.text}>
                  What comes next
                </th>
                <th scope="col" className={styles.text}>
                  Time in trade
                </th>
                {lines && (
                  <th scope="col" className={styles.small}>
                    Last 90 days
                  </th>
                )}
                <th scope="col" className={styles.worth}>
                  Value
                </th>
                <th scope="col">Profit</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => {
                const profit = money(p.profit, { plus: true, decimals: 0 });
                const { day, text } = nextOf(p);
                const value = money(p.value, { decimals: 0 });
                const time = `${p.day} of ${p.days} days`;
                return (
                  <tr key={p.id} data-on={p.id === picked || undefined} onPointerEnter={() => onPick(p.id)} onPointerLeave={() => onPick(null)}>
                    <th scope="row">
                      <button type="button" className={styles.stock} aria-haspopup="dialog" onClick={() => onOpen(p)} onFocus={() => onPick(p.id)} onBlur={() => onPick(null)}>
                        <span className={styles.ticker}>{p.ticker}</span>
                        <span className={styles.name}>
                          <span className={styles.company} title={p.name}>
                            {p.name}
                          </span>
                          {p.short && ", short"}
                          <ByYou by={p.by} />
                          <small>
                            {day && shortDate(day)} {text}
                          </small>
                          <small>
                            {time}, worth {value}
                          </small>
                        </span>
                      </button>
                    </th>
                    <td className={styles.text}>
                      <span className={styles.when}>{day ? shortDate(day) : "Later"}</span>
                      {text}
                      {p.staleSince && <span className={styles.stale}>No price since {shortDate(p.staleSince)}</span>}
                    </td>
                    <td className={styles.text}>
                      <span className={styles.time}>
                        <span aria-hidden>
                          <span style={{ width: `${(100 * p.day) / p.days}%` }} />
                        </span>
                        {time}
                      </span>
                    </td>
                    {lines && (
                      <td className={styles.small}>
                        <svg width={LINE_BOX.width} height={LINE_BOX.height} viewBox={`0 0 ${LINE_BOX.width} ${LINE_BOX.height}`} aria-hidden>
                          <path d={p.line} />
                        </svg>
                      </td>
                    )}
                    <td className={styles.worth}>{value}</td>
                    <td className={styles[direction(profit)]}>
                      {profit}
                      <span className={styles.share}>{percent(p.share, { plus: true, decimals: 1 })}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

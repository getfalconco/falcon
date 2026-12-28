"use client";

import { useState } from "react";
import SignalDetail, { opens, type Detail } from "./SignalDetail";
import type { Logged } from "./overview";
import styles from "./overview.module.css";
import { direction, fullDate, money, shortDate } from "./portfolio";
import shared from "./portfolio.module.css";

const DONE: Record<Logged["action"], string> = { Buy: "Bought", Sell: "Sold", Short: "Shorted", Cover: "Bought back", Trim: "Trimmed", Skipped: "Skipped" };
const NOTE_TITLES: Partial<Record<Logged["action"], string>> = { Sell: "Why it closed", Cover: "Why it closed", Trim: "Why it was cut", Skipped: "Why it was skipped" };

const result = (t: Logged, decimals?: number) => (t.result === null ? "-" : money(t.result, { plus: true, decimals }));
const tradeKey = (t: Logged) => `${t.date} ${t.action} ${t.signal.id}`;

const detailOf = (t: Logged): Detail => ({
  signal: t.signal,
  heading: `${DONE[t.action]} on ${fullDate(t.date)}`,
  note: t.note ? { title: NOTE_TITLES[t.action]!, text: `${t.note}.` } : undefined,
  facts:
    t.amount === null
      ? []
      : [
          { name: "Amount", value: money(t.amount) },
          { name: "Trading cost", value: money(t.cost) },
          ...(t.result === null ? [] : [{ name: "Result after costs", value: result(t), tone: shared[direction(result(t))] }]),
        ],
});

/** Every trade and every skipped signal. A row opens what is known about it. */
export default function TradeLog({ trades }: { trades: Logged[] }) {
  const [open, setOpen] = useState<Logged | null>(null);
  return (
    <>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Stock</th>
            <th scope="col" className={styles.text}>
              Trade
            </th>
            <th scope="col" className={styles.text}>
              Why
            </th>
            <th scope="col">Amount</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => {
            const done = `${DONE[t.action]} ${shortDate(t.date)}`;
            const why = t.note || t.signal.reason;
            return (
              <tr key={tradeKey(t)} onClick={opens(() => setOpen(t)).onClick}>
                <th scope="row">
                  <button type="button" className={styles.stock} aria-haspopup="dialog">
                    <span className={styles.ticker}>{t.signal.ticker}</span>
                    <span className={styles.name}>
                      {t.signal.company}
                      <small aria-hidden>{done}</small>
                    </span>
                  </button>
                </th>
                <td className={styles.text}>{done}</td>
                <td className={`${styles.text} ${styles.why}`} title={why}>
                  {why}
                </td>
                <td>{t.amount === null ? "-" : money(t.amount, { decimals: 0 })}</td>
                <td className={styles[direction(result(t, 0))]}>{result(t, 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {open && <SignalDetail detail={detailOf(open)} onClose={() => setOpen(null)} />}
    </>
  );
}

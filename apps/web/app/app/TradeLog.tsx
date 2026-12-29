"use client";

import { useState } from "react";
import SignalDetail, { opens, type Detail } from "./SignalDetail";
import type { By, Overview } from "./overview";
import styles from "./overview.module.css";
import { direction, fullDate, money, shortDate } from "./portfolio";
import shared from "./portfolio.module.css";
import type { Reason } from "./workflows/reasons";

/** Something that happened to a stock on one day: it was bought or shorted, that ended, or a signal led to no trade. */
type Logged = { id: string; day: string; done: string; ticker: string; name: string; by: By; reason: Reason; /** Why it ended or was skipped. */ note?: { title: string; text: string }; amount: number | null; costs?: number; /** Null: not known. */ result?: number | null };

/** The newest first; on one day what ended before what was opened, as at the open itself. */
export function logOf({ positions, closed }: Pick<Overview, "positions" | "closed">): Logged[] {
  const log = [
    ...closed.map((t): Logged => ({ ...t, id: `${t.id} end`, day: t.closed, done: t.short ? "Bought back" : "Sold", note: { title: "Why it closed", text: t.note }, amount: t.invested, result: t.profit })),
    ...[...positions, ...closed].map(({ id, ticker, name, by, reason, opened, short, invested }): Logged => ({ id, ticker, name, by, reason, day: opened, done: short ? "Shorted" : "Bought", amount: invested })),
  ];
  return log.sort((a, b) => b.day.localeCompare(a.day));
}

const resultOf = ({ result }: Logged) => (result === undefined ? "-" : result === null ? "Not known" : money(result, { plus: true, decimals: 0 }));

const detailOf = (t: Logged): Detail => ({
  ticker: t.ticker,
  company: t.name,
  heading: `${t.done} on ${fullDate(t.day)}`,
  note: t.note && { ...t.note, text: `${t.note.text}.` },
  reason: t.reason,
  facts: [
    { name: "Workflow", value: `${t.by.name}, version ${t.by.version}${t.by.deleted ? ", deleted" : ""}` },
    ...(t.amount === null ? [] : [{ name: "Amount", value: money(t.amount, { decimals: 0 }) }]),
    ...(t.costs === undefined ? [] : [{ name: "Costs", value: money(t.costs, { decimals: 0 }) }]),
    ...(t.result === undefined ? [] : [{ name: "Result after costs", value: resultOf(t), tone: shared[direction(resultOf(t))] }]),
  ],
});

/** Every trade, or signals that led to none. A row opens what is known about it. */
export default function TradeLog({ log }: { log: Logged[] }) {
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
          {log.map((t) => {
            const done = `${t.done} ${shortDate(t.day)}`;
            const why = t.note?.text ?? t.reason.text;
            return (
              <tr key={t.id} onClick={opens(() => setOpen(t)).onClick}>
                <th scope="row">
                  <button type="button" className={styles.stock} aria-haspopup="dialog">
                    <span className={styles.ticker}>{t.ticker}</span>
                    <span className={styles.name}>
                      {t.name}
                      <small aria-hidden>{done}</small>
                    </span>
                  </button>
                </th>
                <td className={styles.text}>{done}</td>
                <td className={`${styles.text} ${styles.why}`} title={why}>
                  {why}
                </td>
                <td>{t.amount === null ? "-" : money(t.amount, { decimals: 0 })}</td>
                <td className={styles[direction(resultOf(t))]}>{resultOf(t)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {open && <SignalDetail detail={detailOf(open)} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The signals that led to no trade, and why. Only the newest are listed. */
export function Passed({ portfolio: { passed, passedCount } }: { portfolio: Pick<Overview, "passed" | "passedCount"> }) {
  if (passedCount === 0) return null;
  return (
    <section aria-label="Signals without a trade">
      <div className={styles.title}>
        <h2>
          Signals without a trade <span>{passedCount.toLocaleString("en-US")}</span>
        </h2>
        {passed.length < passedCount && <span>The newest {passed.length} are listed</span>}
      </div>
      <TradeLog log={passed.map((s) => ({ ...s, done: "Skipped", note: { title: "Why it was skipped", text: s.note }, amount: null }))} />
    </section>
  );
}

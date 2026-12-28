"use client";

import { opens, type Detail } from "./SignalDetail";
import { direction, fullDate, money, type Trade } from "./portfolio";
import styles from "./portfolio.module.css";

const COLUMNS = [
  { name: "Date", width: 112 },
  { name: "Action", width: 84 },
  { name: "Company", width: 220 },
  { name: "Price", width: 92 },
  { name: "Amount", width: 108 },
  { name: "Result", width: 112 },
  { name: "Reason", width: 420 },
];

const price = (t: Trade) => (t.price === null ? "-" : money(t.price));
const amount = (t: Trade) => (t.amount === null ? "-" : money(t.amount));
const result = (t: Trade) => (t.result === null ? "-" : money(t.result, { plus: true }));

const NOTE_TITLES: Partial<Record<Trade["action"], string>> = { Sell: "Why it closed", Cover: "Why it closed", Trim: "Why it was cut", Skipped: "Why it was skipped" };

export const tradeKey = (t: Trade) => `${t.date} ${t.action} ${t.signal.id}`;

export const tradeDetail = (t: Trade): Detail => ({
  signal: t.signal,
  heading: `${t.action} on ${fullDate(t.date)}`,
  note: t.note ? { title: NOTE_TITLES[t.action]!, text: `${t.note}.` } : undefined,
  facts:
    t.price === null
      ? []
      : [
          { name: "Shares", value: t.shares.toLocaleString("en-US") },
          { name: "Price", value: price(t) },
          { name: "Amount", value: amount(t) },
          { name: "Trading cost", value: money(t.cost) },
          ...(t.result === null ? [] : [{ name: "Result after costs", value: result(t), tone: styles[direction(result(t))] }]),
        ],
});

function Numbers({ all, of, tinted, trade }: { all: Trade[]; of: (t: Trade) => string; tinted?: boolean; trade: Trade }) {
  return (
    <td>
      <span className={styles.numbers}>
        <span className={`${styles.number} ${tinted ? styles[direction(of(trade))] : ""}`} style={{ minWidth: `${Math.max(...all.map((t) => of(t).length))}ch` }}>
          {of(trade)}
        </span>
      </span>
    </td>
  );
}

/** Every trade and every skipped signal, the newest first. */
export default function TradeLog({ trades, filtered, onOpen }: { trades: Trade[]; filtered: boolean; onOpen: (key: string) => void }) {
  return (
    <div className={styles.tableBox} tabIndex={0} role="group" aria-label="Trade log table">
      <table className={`${styles.table} ${styles.log}`}>
        <colgroup>
          {COLUMNS.map((c) => (
            <col key={c.name} style={{ width: c.width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {COLUMNS.map(({ name }, i) => (
              <th key={name} scope="col" className={i === 0 ? styles.symbol : undefined}>
                <span className={styles.columnHead}>{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {trades
            .map((t) => (
              <tr key={tradeKey(t)} {...opens(() => onOpen(tradeKey(t)))}>
                <th scope="row" className={styles.symbol}>
                  <button type="button" aria-haspopup="dialog" aria-label={`${fullDate(t.date)}, ${t.action} ${t.signal.company}, details`}>
                    {fullDate(t.date)}
                  </button>
                </th>
                <td>
                  <span className={`${styles.percentChip} ${styles.flat}`}>{t.action}</span>
                </td>
                <td className={styles.words} title={t.signal.company}>
                  <span className={styles.symbolContent}>
                    <span className={`${styles.ticker} ${styles.flat}`}>{t.signal.ticker}</span>
                    <span className={styles.company}>{t.signal.company}</span>
                  </span>
                </td>
                <Numbers all={trades} of={price} trade={t} />
                <Numbers all={trades} of={amount} trade={t} />
                <Numbers all={trades} of={result} trade={t} tinted />
                <td className={styles.words} title={t.note || t.signal.reason}>
                  {t.note || t.signal.reason}
                </td>
              </tr>
            ))
            .reverse()}
        </tbody>
      </table>
      {trades.length === 0 && <p className={styles.noRows}>{filtered ? "No trades match these filters" : "No trades yet"}</p>}
    </div>
  );
}

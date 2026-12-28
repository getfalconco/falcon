"use client";

import ArrowDown02Icon from "@hugeicons/core-free-icons/ArrowDown02Icon";
import ArrowUp02Icon from "@hugeicons/core-free-icons/ArrowUp02Icon";
import InformationCircleIcon from "@hugeicons/core-free-icons/InformationCircleIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { opens } from "./SignalDetail";
import TradeLog from "./TradeLog";
import { assetOf, filtered, matches, type Choices } from "./choices";
import { direction, fullDate, money, percent, shortDate, sortRows, toRows, type Portfolio, type Row, type SortKey } from "./portfolio";
import styles from "./portfolio.module.css";

/** `text` makes a column of numbers; the other columns are drawn in the row below. */
const COLUMNS: { key: SortKey; name: string; width: number; text?: (r: Row) => string }[] = [
  { key: "symbol", name: "Symbol", width: 204 },
  { key: "quantity", name: "Quantity", width: 84, text: (r) => r.quantity.toLocaleString("en-US") },
  { key: "entry", name: "Entry Price", width: 104, text: (r) => money(r.entry) },
  { key: "price", name: "Price", width: 96, text: (r) => money(r.price) },
  { key: "marketValue", name: "Market value", width: 112, text: (r) => money(r.marketValue) },
  { key: "today", name: "Today's P&L $", width: 116, text: (r) => (r.staleSince ? "-" : money(r.today, { plus: true })) },
  { key: "todayPct", name: "Today's P&L %", width: 116 },
  { key: "unrealized", name: "Unrealized P&L", width: 156, text: (r) => money(r.unrealized, { plus: true }) },
  { key: "weight", name: "Weight", width: 100, text: (r) => percent(r.weight) },
  { key: "sector", name: "Sector", width: 116 },
  { key: "broker", name: "Broker", width: 108 },
];

const TINTED: SortKey[] = ["today", "unrealized"];

function PercentChip({ value }: { value: number }) {
  const shown = percent(value, { plus: true });
  return <span className={`${styles.percentChip} ${styles[direction(shown)]}`}>{shown}</span>;
}

function Cell({ row, column, digits, selected }: { row: Row; column: (typeof COLUMNS)[number]; digits: number; selected: boolean }) {
  if (column.text) {
    return (
      <td>
        <span className={styles.numbers}>
          {/* As wide as the column's longest number: centered like the header, decimals in line. */}
          <span className={`${styles.number} ${TINTED.includes(column.key) ? styles[direction(column.text(row))] : ""}`} style={{ minWidth: `${digits}ch` }}>
            {column.text(row)}
          </span>
          {column.key === "unrealized" && <PercentChip value={row.unrealizedPct} />}
        </span>
      </td>
    );
  }
  if (column.key === "symbol") {
    const content = (
      <span className={styles.symbolContent}>
        <span className={`${styles.ticker} ${styles[direction(money(row.today))]}`} title={row.name}>
          {row.symbol}
        </span>
        {row.name && <span className={styles.company}>{row.name}</span>}
      </span>
    );
    return (
      <th scope="row" className={styles.symbol}>
        {row.signal ? (
          <button type="button" aria-pressed={selected} aria-label={`${row.symbol}, ${row.name}`}>
            {content}
          </button>
        ) : (
          content
        )}
      </th>
    );
  }
  if (column.key === "todayPct") {
    return (
      <td>
        {row.staleSince ? (
          <span className={`${styles.percentChip} ${styles.flat}`} title={`No price since ${fullDate(row.staleSince)}`}>
            Stale, {shortDate(row.staleSince)}
          </span>
        ) : (
          <PercentChip value={row.todayPct} />
        )}
      </td>
    );
  }
  const text = String(row[column.key]);
  return (
    <td className={styles.words} title={text}>
      {text}
    </td>
  );
}

/** `selected` is the signal of the position the strip and the chart show alone. */
type Props = { portfolio: Portfolio; choices: Choices; selected?: string; onSelect: (id: string | null) => void; onOpenTrade: (key: string) => void };

export default function Positions({ portfolio, choices, selected, onSelect, onOpenTrade }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: "symbol", descending: false });
  const [view, setView] = useState<"Positions" | "Trade Log">("Positions");
  const limited = filtered(choices);
  const trades = portfolio.trades.filter((t) => matches(choices, assetOf(t)));
  const all = toRows(portfolio);
  const shown = all.filter((r) => matches(choices, { type: r.type ?? "Stocks", sector: r.sector, direction: r.quantity < 0 ? "short" : "long" }));
  const [some, whole] = view === "Positions" ? [shown.length, all.length] : [trades.length, portfolio.trades.length];
  const stale = all.filter((r) => r.staleSince).length;
  const rows = sortRows(shown, sort.key, sort.descending);
  const weight = all.reduce((sum, r) => sum + r.weight, 0);
  return (
    <section className={styles.positions} aria-label={view}>
      <div className={styles.positionsHead}>
        <div className={styles.facts}>
          <h2>{view}</h2>
          <span className={styles.fact}>
            <b>{limited ? `${some} of ${whole}` : whole}</b>
          </span>
          <span className={styles.weight}>
            Weight {percent(weight)}
            <span className={styles.weightBar} aria-hidden>
              <span style={{ width: `${Math.min(1, weight) * 100}%` }} />
            </span>
          </span>
          {[
            { name: "Total value", value: portfolio.value },
            { name: "Cash", value: portfolio.cash },
            { name: "Buying power", value: portfolio.buyingPower },
          ].map(({ name, value }) => (
            <span key={name} className={styles.fact}>
              {name} <b>{money(value)}</b>
            </span>
          ))}
          {stale > 0 && (
            <span className={styles.fact}>
              Stale prices <b>{stale}</b>
            </span>
          )}
        </div>
        <div className={styles.joined} role="group" aria-label="View">
          <button type="button" aria-pressed={view === "Positions"} onClick={() => setView("Positions")}>
            Positions
          </button>
          <button type="button" aria-pressed={view === "Trade Log"} disabled={portfolio.trades.length === 0} onClick={() => setView("Trade Log")}>
            Trade Log
          </button>
          {/* No data yet. */}
          <button type="button" aria-pressed={false} disabled>
            Activity
          </button>
        </div>
      </div>
      {view === "Trade Log" ? (
        <TradeLog trades={trades} filtered={limited} onOpen={onOpenTrade} />
      ) : (
        <div className={styles.tableBox} tabIndex={0} role="group" aria-label="Positions table">
          <table className={styles.table}>
            <colgroup>
              {COLUMNS.map((c) => (
                <col key={c.key} className={c.key === "symbol" ? styles.symbolColumn : undefined} style={c.key === "symbol" ? undefined : { width: c.width }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((c) => {
                  const active = sort.key === c.key;
                  return (
                    <th key={c.key} scope="col" className={c.key === "symbol" ? styles.symbol : undefined} aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}>
                      <span className={styles.columnHead}>
                        <button type="button" onClick={() => setSort({ key: c.key, descending: active && !sort.descending })}>
                          {c.name}
                          {active && <HugeiconsIcon icon={sort.descending ? ArrowDown02Icon : ArrowUp02Icon} size={14} strokeWidth={2} />}
                        </button>
                        {c.key === "weight" && (
                          <button type="button" className={styles.info} aria-label="Share of portfolio value">
                            <HugeiconsIcon icon={InformationCircleIcon} size={13} strokeWidth={1.5} />
                          </button>
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const on = row.signal !== undefined && row.signal.id === selected;
                return (
                  <tr key={row.symbol} data-selected={on || undefined} {...(row.signal && opens(() => onSelect(on ? null : row.signal!.id)))}>
                    {COLUMNS.map((c) => (
                      <Cell key={c.key} row={row} column={c} digits={c.text ? Math.max(...all.map((r) => c.text!(r).length)) : 0} selected={on} />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <p className={styles.noRows}>{all.length > 0 ? "No open positions match these filters" : "No positions yet"}</p>}
        </div>
      )}
    </section>
  );
}

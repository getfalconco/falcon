/** Small parts of a company's page, and what of it comes after the rest (later.tsx): how they look. */
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { secPage } from "../events/types";
import { direction, fullDate, money, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { EVENTS, type Rule } from "../workflows/model";
import styles from "./company.module.css";
import type { Yours } from "./yours";

/** Why something is not there. */
export const Empty = ({ children }: { children: ReactNode }) => <p className={styles.unknown}>{children}</p>;

/** `width` in percent. `right`: a column of numbers. */
export type Column = { name: string; width: number; right?: true };
/** The page's table. Narrower than `least` it scrolls by itself, never the page; on a phone its first column then stands over the others. */
export const Table = ({ label, columns, least, children }: { label: string; columns: Column[]; least?: number; children: ReactNode }) => (
  <div className={styles.scroll} data-stacked={least ? "" : undefined} tabIndex={least ? 0 : undefined} role="group" aria-label={`${label} table`}>
    <table className={styles.table} style={{ "--least": `${least ?? 0}px`, "--cells": columns.length - 1 } as CSSProperties}>
      <thead>
        <tr>
          {columns.map(({ name, width, right }) => (
            <th key={name} scope="col" className={right && styles.right} style={{ width: `${width}%` }}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
export const Num = ({ children, className = "" }: { children: ReactNode; className?: string }) => <td className={`${styles.right} ${className}`}>{children}</td>;
export function Source({ url }: { url: string | null }) {
  const page = url && secPage(url);
  return (
    <td className={styles.right}>
      {page ? (
        <a className={styles.link} href={page} target="_blank" rel="noopener noreferrer">
          SEC filing
        </a>
      ) : (
        "-"
      )}
    </td>
  );
}
/** A day of a filing: with its year when it is long before `now`. */
export const dayOf = (at: number, now: string) => {
  const day = new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return Date.parse(now) - Date.parse(day) > 330 * 86_400_000 ? fullDate(day) : shortDate(day);
};

const ASKS: Partial<Record<Rule["rule"], string>> = { size: "how much is traded", move: "how it moved before", news: "whether the news had it", held: "whether it is held already", volume: "how much is traded", trend: "how the market stands", debt: "its debt and cash" };
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

export function YoursView({ yours: { positions, reacts, on } }: { yours: Yours }) {
  const gain = (n: number) => {
    const shown = money(n, { plus: true, decimals: 0 });
    return <span className={shared[direction(shown)]}>{shown}</span>;
  };
  const asks = (r: Yours["reacts"][number]) => listed([...new Set(r.asks.flatMap((a) => ASKS[a] ?? []))]);
  const nothing = on === 0 ? "No workflow is on" : "No workflow holds it or waits for it";
  if (positions.length + reacts.length === 0) return <Empty>{nothing}</Empty>;
  return (
    <ul className={styles.yours}>
      {positions.map((p) => (
        <li key={`${p.workflow} ${p.opened}`}>
          <Link className={styles.link} href={p.hand ? "/decisions" : `/workflows?id=${encodeURIComponent(p.workflow)}`} prefetch={false}>
            {p.name}
          </Link>{" "}
          {p.side} it on {fullDate(p.opened)}
          {p.worth !== undefined && p.profit !== undefined && (
            <>
              , {money(p.worth, { decimals: 0 })}, {gain(p.profit)}
            </>
          )}
        </li>
      ))}
      {reacts.map((r) => (
        <li key={r.workflow}>
          <Link className={styles.link} href={`/workflows?id=${encodeURIComponent(r.workflow)}`} prefetch={false}>
            {r.name}
          </Link>{" "}
          waits for {listed(r.events.map((e) => EVENTS[e].short))}
          {r.asks.length > 0 && `, then asks ${asks(r)}`}
        </li>
      ))}
    </ul>
  );
}

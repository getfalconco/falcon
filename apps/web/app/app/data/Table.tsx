import type { ReactNode } from "react";
import shared from "../portfolio.module.css";
import styles from "./data.module.css";

export type Column = { name: string; width: number };

/** The app's table, with the first column staying in view while the rest scrolls sideways. */
export function Table({ label, columns, children, empty }: { label: string; columns: Column[]; children: ReactNode; empty?: string }) {
  return (
    <div className={shared.tableBox} tabIndex={0} role="group" aria-label={`${label} table`}>
      <table className={`${shared.table} ${shared.log}`}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.name} style={{ width: c.width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map(({ name }, i) => (
              <th key={name} scope="col" className={i === 0 ? shared.symbol : undefined}>
                <span className={shared.columnHead}>{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <p className={shared.noRows}>{empty}</p>}
    </div>
  );
}

export const Head = ({ children }: { children: ReactNode }) => (
  <th scope="row" className={shared.symbol}>
    {children}
  </th>
);

export const Words = ({ children }: { children: string }) => (
  <td className={shared.words} title={children || undefined}>
    {children || "-"}
  </td>
);

/** A day or a time. */
export const When = ({ children }: { children: string | null }) => <td className={styles.when}>{children ?? "-"}</td>;

export const Num = ({ children }: { children: ReactNode }) => (
  <td>
    <span className={shared.number}>{children ?? "-"}</span>
  </td>
);

export const Chip = ({ children }: { children: ReactNode }) => (
  <td>
    <span className={`${shared.percentChip} ${shared.flat}`}>{children}</span>
  </td>
);

export const Company = ({ ticker, name }: { ticker: string | null; name: string | null }) => (
  <td className={shared.words} title={name ?? undefined}>
    <span className={shared.symbolContent}>
      {ticker && <span className={`${shared.ticker} ${shared.flat}`}>{ticker}</span>}
      <span className={shared.company}>{name ?? "-"}</span>
    </span>
  </td>
);

/** The two parts of a company's page that come after the rest (later.tsx): how they look. */
import Link from "next/link";
import { Head, Num, Table } from "../data/Table";
import data from "../data/data.module.css";
import { direction, fullDate, money } from "../portfolio";
import shared from "../portfolio.module.css";
import { EVENTS, type Rule } from "../workflows/model";
import styles from "./company.module.css";
import type { Multiple, Valuation } from "./valuation";
import type { Yours } from "./yours";

export const Note = ({ children }: { children: React.ReactNode }) => <p className={styles.note}>{children}</p>;
export const Empty = ({ children }: { children: React.ReactNode }) => <p className={`${data.empty} ${styles.none}`}>{children}</p>;

const NAMES = { profit: { name: "Price to earnings", loss: "No profit" }, sales: { name: "Price to sales", loss: "No sales" }, free: { name: "Price to free cash flow", loss: "None left over" } } as const;
const times = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: n < 100 ? 1 : 0, maximumFractionDigits: n < 100 ? 1 : 0 });
const nowOf = (now: Multiple, loss: string) => (now === null ? <td className={styles.unknown}>Not known</td> : now === "loss" ? <td>{loss}</td> : <Num>{times(now)}</Num>);

export function ValuationTable({ valuation, newer }: { valuation: Valuation; newer: string | null }) {
  if ("none" in valuation) return <Empty>{valuation.none}</Empty>;
  const { rows, day, upTo, sector } = valuation;
  const past = rows.find((r) => r.past)?.past;
  return (
    <>
      <Table
        label="Valuation"
        columns={[
          { name: "", width: 158 },
          { name: "Today", width: 104 },
          { name: "Its own past", width: 176 },
          { name: "Middle of its sector", width: 190 },
        ]}
      >
        {rows.map((r) => (
          <tr key={r.by}>
            <Head>{NAMES[r.by].name}</Head>
            {nowOf(r.now, NAMES[r.by].loss)}
            {r.past ? (
              <td>
                <span className={shared.number}>{times(r.past.middle)}</span>
                <small className={styles.beside}>
                  {times(r.past.low)} to {times(r.past.high)}
                </small>
              </td>
            ) : (
              <td className={styles.unknown}>Not known</td>
            )}
            {r.sector ? (
              <td>
                <span className={shared.number}>{times(r.sector.middle)}</span>
                <small className={styles.beside}>{r.sector.count.toLocaleString("en-US")} companies</small>
              </td>
            ) : (
              <td className={styles.unknown}>Not known</td>
            )}
          </tr>
        ))}
      </Table>
      <Note>
        All shares at the close of {fullDate(day)}, against 12 months of its reports, up to {upTo}. {newer && `${newer} `}20 means: the price of the whole company is 20 times a year&apos;s profit.
        {past && ` Its own past: the middle, the lowest and the highest at the last ${past.count} quarter ends since ${fullDate(past.since)}, each with what was known then.`}
        {sector && ` Its sector is ${sector}; companies without a profit are not in the middle.`}
      </Note>
    </>
  );
}

const ASKS: Partial<Record<Rule["rule"], string>> = { size: "how much is traded", move: "how it moved before", news: "whether the news had it", held: "whether it is held already", volume: "how much is traded", trend: "how the market stands", debt: "its debt and cash" };
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

export function YoursView({ yours: { positions, reacts, on } }: { yours: Yours }) {
  const gain = (n: number) => {
    const shown = money(n, { plus: true, decimals: 0 });
    return <span className={shared[direction(shown)]}>{shown}</span>;
  };
  const asks = (r: Yours["reacts"][number]) => listed([...new Set(r.asks.flatMap((a) => ASKS[a] ?? []))]);
  return (
    <div className={styles.yours}>
      {positions.length === 0 ? (
        <p>None of your workflows holds it now.</p>
      ) : (
        positions.map((p) => (
          <p key={`${p.workflow} ${p.opened}`}>
            <Link href={p.hand ? "/decisions" : `/workflows?id=${encodeURIComponent(p.workflow)}`} prefetch={false}>
              {p.name}
            </Link>{" "}
            {p.side} it on {fullDate(p.opened)}
            {p.worth !== undefined && p.profit !== undefined && (
              <>
                {" "}
                and {p.hand ? "have" : "has"} {money(p.worth, { decimals: 0 })} in it, {gain(p.profit)} so far
              </>
            )}
            .
          </p>
        ))
      )}
      {reacts.length > 0 ? (
        <>
          <p>{reacts.length === 1 ? "One of your workflows" : `${reacts.length} of your workflows`} would look at it when one of these happens:</p>
          <ul>
            {reacts.map((r) => (
              <li key={r.workflow}>
                <Link href={`/workflows?id=${encodeURIComponent(r.workflow)}`} prefetch={false}>
                  {r.name}
                </Link>
                <span>
                  {listed(r.events.map((e) => EVENTS[e].short))}
                  {r.asks.length > 0 && `. It then asks ${asks(r)}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{on === 0 ? "You have no workflow that is on." : "None of your workflows waits for something at this company."}</p>
      )}
    </div>
  );
}

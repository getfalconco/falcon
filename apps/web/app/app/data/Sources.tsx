import { fullDate, fullTime } from "../portfolio";
import shared from "../portfolio.module.css";
import { Head, Num, Table, When, Words } from "./Table";
import styles from "./data.module.css";
import type { Health } from "./read";

const COLUMNS = [
  { name: "Source", width: 104 },
  { name: "Status", width: 134 },
  { name: "Last success", width: 164 },
  { name: "Latest day", width: 118 },
  { name: "Rows that day", width: 112 },
  { name: "Normal day", width: 104 },
  { name: "Note", width: 380 },
];

const usd = (n: number) => `$${n.toFixed(2)}`;
const count = (n: number | undefined | null) => n?.toLocaleString("en-US");

/** One line per source, and what Databento has cost this month. */
export default function Sources({ health }: { health: Health }) {
  return (
    <section className={`${shared.positions} ${styles.section}`} aria-label="Sources">
      <div className={shared.positionsHead}>
        <div className={shared.facts}>
          <h2>Sources</h2>
          <span className={shared.fact}>New York time</span>
        </div>
        <div className={shared.facts}>
          Databento this month
          <span className={shared.fact}>
            <b>{usd(health.spent)}</b> of {usd(health.limit)}
          </span>
        </div>
      </div>
      <Table label="Sources" columns={COLUMNS}>
        {health.sources.map((s) => (
          <tr key={s.name}>
            <Head>{s.name}</Head>
            <td>
              <span className={`${shared.percentChip} ${styles.status}`} data-status={s.status}>
                {s.status}
              </span>
            </td>
            <When>{s.lastOk && fullTime(s.lastOk.toISOString())}</When>
            <When>{s.latest && fullDate(s.latest.day)}</When>
            <Num>{count(s.latest?.rows)}</Num>
            <Num>{count(s.normal)}</Num>
            <Words>{s.note}</Words>
          </tr>
        ))}
      </Table>
    </section>
  );
}

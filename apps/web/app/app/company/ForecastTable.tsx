import type { ForecastRow, ShownForecast } from "../forecast/types";
import styles from "./company.module.css";
import { priceAt } from "./bars";
import { Num, Table } from "./parts";

const PRICE = "Price";

/** How the forecast comes to its price: each line in the last 12 months, and in the low, the middle and the high case. `now`: the last close, which the color goes by. */
export default function ForecastTable({ forecast: { rows, close, low, mid, high, until, record }, now }: { forecast: Exclude<ShownForecast, { none: string }>; now: number }) {
  const say = priceAt(close);
  const cells = ({ last, low, mid, high }: Omit<ForecastRow, "name">, way?: string) => (
    <>
      <Num className={last === null ? styles.unknown : ""}>{last ?? "Not known"}</Num>
      <Num>{low}</Num>
      <Num className={styles.middle}>{way ? <span data-way={way}>{mid}</span> : mid}</Num>
      <Num>{high}</Num>
    </>
  );
  return (
    <>
      <h2>Falcon Forecast</h2>
      <Table
        label="Falcon Forecast"
        least={600}
        columns={[
          { name: "", width: 32 },
          { name: "Last 12 months", width: 17, right: true },
          { name: "Low", width: 17, right: true },
          { name: `${until.slice(0, 4)} forecast`, width: 17, right: true },
          { name: "High", width: 17, right: true },
        ]}
      >
        {rows
          .filter((r) => r.name !== PRICE)
          .map((r) => (
            <tr key={r.name}>
              <th scope="row">
                {r.name}
                {r.note && <small>{r.note}</small>}
              </th>
              {cells(r)}
            </tr>
          ))}
        <tr className={styles.sum}>
          <th scope="row">{PRICE}</th>
          {cells({ last: say(close), low: say(low), mid: say(mid), high: say(high) }, mid === now ? "same" : mid > now ? "up" : "down")}
        </tr>
      </Table>
      {record && <p className={styles.record}>{record}</p>}
    </>
  );
}

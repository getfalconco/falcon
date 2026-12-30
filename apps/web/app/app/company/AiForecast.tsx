import type { AiHorizon, AiReason, ShownForecast } from "../forecast/types";
import { direction, percent, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { endName, priceAt } from "./bars";
import styles from "./company.module.css";
import { Num, Table } from "./parts";

type Forecast = Required<Exclude<ShownForecast, { none: string }>>;

const change = (n: number) => percent(n / 100, { plus: true, decimals: 1 });
const Sources = ({ of }: { of: AiReason["sources"] }) =>
  of.map(({ title, link, date }, i) => (
    <span key={`${title} ${date}`}>
      {i > 0 && "; "}
      {link ? (
        <a className={styles.link} href={link} target="_blank" rel="noopener noreferrer">
          {title}
        </a>
      ) : (
        title
      )}
      , {shortDate(date)}
    </span>
  ));

/** The AI's forecast: both horizons, its reasons with where they are from, and what it said before. */
export default function AiForecast({ forecast: { close, until, record, ai } }: { forecast: Omit<Forecast, "record"> & { record: string | null } }) {
  const say = priceAt(close);
  const { months3, months12, before } = ai;
  const row = (name: string, h: AiHorizon, last?: true) => {
    const shown = change(h.change);
    return (
      <tr className={last && styles.sum}>
        <th scope="row">
          {name}
          {h.nothingNew && <small>nothing new</small>}
        </th>
        <Num className={shared[direction(shown)]}>{shown}</Num>
        <Num>{say(h.low)}</Num>
        <Num className={styles.middle}>{say(h.mid)}</Num>
        <Num>{say(h.high)}</Num>
      </tr>
    );
  };
  const reasons = [...months3.reasons.map((r) => ({ ...r, at: "3 months" })), ...months12.reasons.map((r) => ({ ...r, at: "12 months" }))];
  return (
    <>
      <h2>Falcon AI Forecast</h2>
      <Table
        label="Falcon AI Forecast"
        least={600}
        columns={[
          { name: "", width: 32 },
          { name: "Change", width: 17, right: true },
          { name: "Low", width: 17, right: true },
          { name: "Forecast", width: 17, right: true },
          { name: "High", width: 17, right: true },
        ]}
      >
        {row("3 months", months3)}
        {row(endName(until), months12, true)}
      </Table>
      {reasons.length > 0 && (
        <ul className={styles.reasons}>
          {reasons.map(({ at, text, sources }) => (
            <li key={`${at} ${text}`}>
              {text}
              <span>
                {at}: <Sources of={sources} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {before && (
        <p className={styles.record}>
          Since {shortDate(before.day)}: 3 months {change(before.months3)} to {change(months3.change)}, 12 months {change(before.months12)} to {change(months12.change)}. New: {before.news.length > 0 && <Sources of={before.news} />}
          {before.moved && (before.news.length > 0 ? "; the price" : "the price")}
        </p>
      )}
      {record && <p className={styles.record}>{record}</p>}
    </>
  );
}

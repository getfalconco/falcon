import type { ReactNode } from "react";
import { Numbers } from "../numbers/Numbers";
import { direction, fullDate, percent, shortDate } from "../portfolio";
import overview from "../overview.module.css";
import shared from "../portfolio.module.css";
import Chart from "./Chart";
import Fold from "./Fold";
import AiForecastTable from "./AiForecast";
import ForecastTable from "./ForecastTable";
import { endName, price, priceAt } from "./bars";
import styles from "./company.module.css";
import type { CompanyData, Prices, Shown } from "./load";
import { Growing, Next, People } from "./questions";

type Last = NonNullable<Prices["last"]>;
type Forecast = Exclude<NonNullable<CompanyData["forecast"]>, { none: string }>;
const isThere = (forecast: CompanyData["forecast"]): forecast is Forecast => !!forecast && !("none" in forecast);

/** A price with what is behind the point in grey. */
function Big({ text, way }: { text: string; way?: string }) {
  const [whole, rest] = text.split(".");
  return (
    <p className={styles.big} data-way={way}>
      {whole}
      {rest && <span>.{rest}</span>}
    </p>
  );
}

const Changed = ({ by, decimals = 1, why }: { by: number | null; decimals?: number; why?: string }) => {
  if (by === null) return <i>{why}</i>;
  const shown = percent(by, { plus: true, decimals });
  return <b className={shared[direction(shown)]}>{shown}</b>;
};

/** The last close and how far it is from earlier ones. */
function Close({ last: { day, close, behind, changes } }: { last: Last }) {
  const [one, year] = changes;
  return (
    <div>
      <Big text={price(close)} />
      <p className={styles.under}>
        <span>
          {one.change !== null && <Changed by={one.change} />} {(behind ? fullDate : shortDate)(day)}
        </span>
        <span>
          {year.change === null ? (
            <Changed by={null} why={year.why} />
          ) : (
            <>
              <Changed by={year.change} /> 1 year
            </>
          )}
        </span>
      </p>
    </div>
  );
}

function Ahead({ forecast, now }: { forecast: NonNullable<CompanyData["forecast"]>; now: number }) {
  if ("none" in forecast)
    return (
      <div>
        <p className={`${styles.big} ${styles.no}`}>No forecast</p>
        <p className={styles.under}>
          <span>
            <strong>Falcon Forecast</strong> {forecast.none}
          </span>
        </p>
      </div>
    );
  const { mid, until, ai } = forecast;
  return (
    <div>
      <Big text={priceAt(forecast.close)(mid)} way={wayOf(mid, now)} />
      <p className={styles.under}>
        <span>
          <strong>{ai ? "Falcon AI Forecast" : "Falcon Forecast"}</strong> {endName(until)}
        </span>
        <span>
          <Changed by={mid / now - 1} decimals={0} />
        </span>
      </p>
    </div>
  );
}
const wayOf = (then: number, now: number) => (then === now ? "same" : then > now ? "up" : "down");

type Props = {
  data: CompanyData;
  shown: Shown;
  today: string;
  /** What can be done with it: Follow and Order. */
  buttons?: ReactNode;
  /** The question that takes longer. Only with the right to see prices. */
  expensive?: ReactNode;
  /** Marks the reader's own trades in the chart (Chart.tsx, Trades). */
  trades?: ReactNode;
  /** What stands behind "All events and figures" (Everything.tsx). */
  children?: ReactNode;
};

/** The page of one company. What comes from prices is only there when `data` has it, and nothing says that it is missing. */
export default function Company({ data: { company, out, figures, reach, results, records, prices, forecast }, shown, today, buttons, expensive, trades, children }: Props) {
  const { ticker, name, sector, industry } = company;
  const last = prices?.last;
  const there = last && isThere(forecast) ? forecast : null;
  return (
    <div className={`${overview.page} ${styles.company}`}>
      <section className={`${overview.panel} ${styles.first}`} aria-label={name}>
        <div className={styles.head}>
          <div>
            <h1>
              {name} <span>{ticker}</span>
            </h1>
            {(industry ?? sector) && <p>{industry ?? sector}</p>}
          </div>
          <div className={styles.buttons}>{buttons}</div>
        </div>
        {(prices || out.length > 0) && (
          <div className={styles.values}>
            {prices && (
              <div>
                {last ? <Close last={last} /> : <p className={`${styles.big} ${styles.no}`}>{results ? "No prices of this company" : "The prices could not be read"}</p>}
                {last && forecast && <Ahead forecast={forecast} now={last.close} />}
              </div>
            )}
            {out.length > 0 && (
              <p className={styles.out}>
                {out.map((o) => (
                  <span key={o.id}>{o.text} </span>
                ))}
              </p>
            )}
          </div>
        )}
        {prices?.chart && (
          <Chart {...prices.chart} name={name} cik={prices.after.cik} ahead={there && { months3: there.months3, low: there.low, mid: there.mid, high: there.high, close: there.close, month: endName(there.until) }}>
            {trades}
          </Chart>
        )}
      </section>
      {there && (
        <section className={`${overview.panel} ${styles.forecast}`} aria-label="Falcon Forecast">
          {there.ai ? <AiForecastTable forecast={{ ...there, ai: there.ai }} /> : <ForecastTable forecast={there} now={last!.close} />}
        </section>
      )}
      <section className={`${overview.panel} ${styles.questions}`} aria-label="Four questions">
        <Growing figures={figures} reach={reach} today={today} />
        {expensive}
        <People ticker={ticker} records={records} shown={shown} />
        <Next results={results} moves={prices?.moves} />
      </section>
      {/* In a panel of their own. */}
      {prices?.numbers && <Numbers readings={prices.numbers} />}
      <div className={`${overview.panel} ${styles.questions}`}>
        <Fold title="All events and figures" open={shown.events}>
          {children}
        </Fold>
      </div>
    </div>
  );
}

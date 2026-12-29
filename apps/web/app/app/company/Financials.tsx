"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { Head, Table } from "../data/Table";
import data from "../data/data.module.css";
import { secPage } from "../events/types";
import { percent } from "../portfolio";
import shared from "../portfolio.module.css";
import { money } from "../workflows/known";
import { barsOf, endName } from "./bars";
import styles from "./company.module.css";
import type { Figures, Period, Told } from "./figures";
import type { CompanyData } from "./load";

const signed = (n: number, currency: string) => (n < 0 ? `-${money(-n, currency)}` : money(n, currency));
/** For the side of a chart: "$1.5 b". */
const short = (n: number) => {
  const [by, word] = ([[1e12, " tn"], [1e9, " bn"], [1e6, " m"], [1e3, " k"], [1, ""]] as const).find(([by]) => Math.abs(n) >= by) ?? [1, ""];
  return `${(n / by).toLocaleString("en-US", { maximumFractionDigits: 2 })}${word}`;
};

type Chart = { name: string; of: (p: Period) => { value: number; worked?: true } | null; say: (n: number) => string; axis: (n: number) => string };
const chartsOf = ({ currency }: Figures): Chart[] => [
  { name: "Sales", of: (p) => p.sales, say: (n) => signed(n, currency), axis: short },
  { name: "Net income", of: (p) => p.profit, say: (n) => signed(n, currency), axis: short },
  { name: "Free cash flow", of: (p) => p.free, say: (n) => signed(n, currency), axis: short },
  { name: "Net margin", of: (p) => (p.margin === null ? null : { value: p.margin, ...((p.sales?.worked || p.profit?.worked) && { worked: true as const }) }), say: (n) => percent(n, { decimals: 1 }), axis: (n) => percent(n, { decimals: 0 }) },
];

/** One figure over time. All of them share the period that is looked at, so its values stand over each other. */
function Bars({ chart: { name, of, say, axis }, periods, on, yearly }: { chart: Chart; periods: Period[]; on: number; yearly: boolean }) {
  const all = periods.map(of);
  const drawn = barsOf(all.map((v) => v?.value ?? null));
  if (!drawn) return null;
  const now = all[on];
  return (
    <figure className={styles.bars}>
      <figcaption>
        {name}
        <b>{now ? say(now.value) : "Not known"}</b>
        <span>
          {yearly ? "Year" : "Quarter"} to {endName(periods[on].end)}
          {now?.worked && ", worked out"}
        </span>
      </figcaption>
      <div className={styles.barPlot}>
        {drawn.levels.map((l) => (
          <span key={l.value} className={styles.level} data-zero={l.value === 0 || undefined} style={{ top: `${l.at}%` }}>
            <span>{axis(l.value)}</span>
          </span>
        ))}
        <div className={styles.columns}>
          {drawn.bars.map((b, i) => (
            <span key={periods[i].end} data-at={i} data-on={i === on || undefined}>
              {b && <i data-worked={all[i]!.worked} data-below={b.below || undefined} style={{ top: `${b.top}%`, height: `max(${b.height}%, 1.5px)` }} />}
            </span>
          ))}
        </div>
      </div>
      <div className={styles.barEnds} aria-hidden>
        <span>{endName(periods[0].end)}</span>
        <span>{endName(periods[periods.length - 1].end)}</span>
      </div>
    </figure>
  );
}

const FEW = 4;

/** What it earned and spent, by quarter and by year: bars, and every number with its filing in the table below. */
export default function Financials({ figures, reach, name }: { figures: Figures; reach: CompanyData["reach"]; name: string }) {
  const [yearly, setYearly] = useState(figures.quarters.length === 0);
  const [all, setAll] = useState(false);
  const periods = yearly ? figures.years : figures.quarters;
  const [on, setOn] = useState(periods.length - 1);
  const [byKey, setByKey] = useState(false);
  const charts = chartsOf(figures).filter((c) => periods.some(c.of));
  const worked = periods.some((p) => p.sales?.worked || p.profit?.worked || p.free?.worked);
  const missing = periods.some((p) => charts.some((c) => c.of(p) === null));
  const { currency } = figures;

  const point = (e: PointerEvent) => {
    const at = (e.target as Element).closest<HTMLElement>("[data-at]")?.dataset.at;
    setByKey(false);
    if (at !== undefined) setOn(Number(at));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const next = { ArrowLeft: on - 1, ArrowRight: on + 1, Home: 0, End: periods.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setByKey(true);
    setOn(Math.max(0, Math.min(periods.length - 1, next)));
  };
  const choose = (yearly: boolean) => () => {
    setYearly(yearly);
    setOn((yearly ? figures.years : figures.quarters).length - 1);
  };
  const cell = (key: string, t: Told | null) => (
    <td key={key}>
      {t === null ? (
        <span className={styles.unknown}>Not known</span>
      ) : (
        <a className={`${shared.number} ${styles.toFiling}`} href={secPage(t.url) ?? undefined} target="_blank" rel="noopener noreferrer" aria-label={`${signed(t.value, currency)}${t.worked ? ", worked out" : ""}. Read the filing at SEC`}>
          {signed(t.value, currency)}
          {t.worked && "*"}
        </a>
      )}
    </td>
  );
  // By hand: these columns share what is left, so that the table has no empty side.
  const columns = [{ name: yearly ? "Year to" : "Quarter to", width: 104 }, ...charts.map((c) => ({ name: c.name, width: 132 }))];
  const rows = periods.toReversed();
  return (
    <>
      {reach.newer && <p className={styles.say}>{reach.newer}</p>}
      {figures.quarters.length > 0 && figures.years.length > 0 && (
        <div className={shared.joined} role="group" aria-label="Periods">
          <button type="button" aria-pressed={!yearly} onClick={choose(false)}>
            By quarter
          </button>
          <button type="button" aria-pressed={yearly} onClick={choose(true)}>
            By year
          </button>
        </div>
      )}
      <div className={styles.charts} tabIndex={0} role="application" aria-label={`${charts.map((c) => c.name).join(", ")} of ${name}, ${yearly ? "by year" : "by quarter"}. The left and right arrows read them, the table below has every number.`} onPointerMove={point} onPointerDown={point} onKeyDown={onKeyDown}>
        {charts.map((c) => (
          <Bars key={c.name} chart={c} periods={periods} on={on} yearly={yearly} />
        ))}
      </div>
      <span className={shared.announced} aria-live="polite">
        {byKey && `${endName(periods[on].end)}: ${charts.map((c) => `${c.name} ${c.of(periods[on]) ? c.say(c.of(periods[on])!.value) : "not known"}`).join(", ")}`}
      </span>
      {(worked || missing) && (
        <p className={styles.key}>
          {worked && (
            <span>
              <i data-worked />
              Worked out from other numbers in its filings, marked * below
            </span>
          )}
          {missing && <span>No bar: not known</span>}
        </p>
      )}
      <Table label="Financials" columns={columns}>
        {(all ? rows : rows.slice(0, FEW)).map((p) => (
          <tr key={p.end}>
            <Head>{endName(p.end)}</Head>
            {charts.map((c) =>
              c.name === "Net margin" ? (
                <td key={c.name}>{p.margin === null ? <span className={styles.unknown}>Not known</span> : <span className={shared.number}>{percent(p.margin, { decimals: 1 })}</span>}</td>
              ) : (
                cell(c.name, c.name === "Sales" ? p.sales : c.name === "Net income" ? p.profit : p.free)
              ),
            )}
          </tr>
        ))}
      </Table>
      {rows.length > FEW && !all && (
        <button type="button" className={`${shared.filter} ${styles.all}`} onClick={() => setAll(true)}>
          Show all {rows.length} {yearly ? "years" : "quarters"}
        </button>
      )}
      <p className={`${styles.note} ${data.section}`}>
        {figures.note && `${figures.note} `}
        {currency !== "USD" && `The amounts are in ${currency}. `}
        {reach.upTo && `Up to ${reach.upTo}. `}
        As the company first filed it. Each number opens its filing. {charts.some((c) => c.name === "Free cash flow") && "Free cash flow is cash from operations less what went into property, equipment and the like, as the company's own line has it. "}
        {charts.some((c) => c.name === "Net margin") && "Net margin is net income as a share of sales."}
      </p>
    </>
  );
}

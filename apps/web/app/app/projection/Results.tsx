import type { ReactNode } from "react";
import company from "../company/company.module.css";
import { Head, Num, Table } from "../data/Table";
import data from "../data/data.module.css";
import { fullDate } from "../portfolio";
import { HORIZONS, type Held, type Outcome } from "./read";

const COLUMNS = [
  { name: "Model", width: 150 },
  { name: "Weeks", width: 80 },
  { name: "Outcomes", width: 110 },
  { name: "In the 50% range", width: 150 },
  { name: "In the 80% range", width: 150 },
  { name: "Left the market", width: 140 },
  { name: "Not known", width: 110 },
];

const share = (n: number, of: number) => (of === 0 ? null : `${((n / of) * 100).toFixed(1)}%`);
const count = (n: number) => n.toLocaleString("en-US");
const Note = ({ children }: { children: ReactNode }) => <p className={company.note}>{children}</p>;

function Outcomes({ name, rows }: { name: string; rows: Outcome[] }) {
  const line = (key: string, label: string, o: Outcome, in50: number, in80: number) => (
    <tr key={key}>
      <Head>{label}</Head>
      <Num>{count(o.weeks)}</Num>
      <Num>{count(o.finished)}</Num>
      <Num>{share(in50, o.finished)}</Num>
      <Num>{share(in80, o.finished)}</Num>
      <Num>{count(o.early)}</Num>
      <Num>{count(o.unknown)}</Num>
    </tr>
  );
  // The simple method is measured on the outcomes of the version that has the most of them.
  const most = rows.reduce((a, b) => (b.finished > a.finished ? b : a));
  return (
    <Table label={`After ${name}`} columns={COLUMNS}>
      {rows.map((o) => line(o.version, `Version ${o.version}`, o, o.in50, o.in80))}
      {line("simple", "Simple method", most, most.simple50, most.simple80)}
    </Table>
  );
}

/** How the locked projections turned out. Nothing is said of a horizon before its first outcome but the day on which it comes. */
export default function Results({ data: { weeks, missed, since, first, outcomes } }: { data: Held }) {
  if (weeks === 0) return <p className={data.empty}>No projections are locked yet.</p>;
  if (outcomes.length === 0) return <p className={data.empty}>The first results come on {fullDate(first![HORIZONS[0].sessions])}.</p>;
  return (
    <>
      {HORIZONS.map(({ sessions, name }) => {
        const rows = outcomes.filter((o) => o.sessions === sessions);
        return (
          <section key={sessions} className={company.section} aria-label={`After ${name}`}>
            <h2>After {name}</h2>
            {rows.length > 0 ? <Outcomes name={name} rows={rows} /> : <p className={data.empty}>The first results come on {fullDate(first![sessions])}.</p>}
          </section>
        );
      })}
      <Note>
        A good 50% range holds about half of the outcomes, a good 80% range about 8 of 10. Every projection was locked before its outcome was known and never changed: {count(weeks)} {weeks === 1 ? "week" : "weeks"} since {fullDate(since!)}
        {missed > 0 && `, ${count(missed)} more missed`}. The weeks overlap, so they say less than their number suggests.
      </Note>
      <Note>The simple method takes the last close and how much the stock moved in the last year. Companies that left the market count with their last price. Not known: a split whose ratio is not certain, or no prices.</Note>
    </>
  );
}

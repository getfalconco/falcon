import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import type { ReactNode } from "react";
import AfterCompany from "../after/AfterCompany";
import { KINDS, isKind } from "../after/kinds";
import { Chip, Head, Num, Table, When } from "../data/Table";
import data from "../data/data.module.css";
import EventList from "../events/EventList";
import { companyPath, secPage } from "../events/types";
import { direction, fullDate, fullTime, percent, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { dateOf, money } from "../workflows/known";
import type { CompanyRecords } from "../workflows/pack-files";
import FanChart from "./FanChart";
import Financials from "./Financials";
import PriceChart from "./PriceChart";
import { price } from "./bars";
import styles from "./company.module.css";
import type { CompanyData, Prices, Shown } from "./load";
import { Empty, Note } from "./parts";
import { CAP, TESTED } from "./projection";
import { FORECAST_WARNING } from "./results";

const INSIDER = [
  { name: "Filed", width: 124 },
  { name: "Who", width: 160 },
  { name: "What", width: 100 },
  { name: "Dollars", width: 130 },
  { name: "Trading plan", width: 130 },
  { name: "Source", width: 76 },
];
const BUYBACKS = [
  { name: "Filed", width: 124 },
  { name: "What", width: 180 },
  { name: "Size", width: 150 },
  { name: "Source", width: 76 },
];
const SHEET = [
  { name: "Balance sheet of", width: 140 },
  { name: "Debt", width: 140 },
  { name: "Cash", width: 140 },
  { name: "Filed", width: 124 },
  { name: "Source", width: 76 },
];
const RESULTS = [
  { name: "Came on", width: 176 },
  { name: "Source", width: 76 },
];
/** Shown until somebody asks for all: a few companies have hundreds. */
const FEW = 5;

function Source({ url }: { url: string | null }) {
  const page = url && secPage(url);
  if (!page) return <td>-</td>;
  return (
    <td>
      <a className={data.source} href={page} target="_blank" rel="noreferrer">
        SEC
        <HugeiconsIcon icon={LinkSquare02Icon} size={12} strokeWidth={1.75} aria-hidden />
      </a>
    </td>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className={styles.section} aria-label={title}>
    <h2>{title}</h2>
    {children}
  </section>
);
/** A part of a section, under a smaller heading. */
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className={styles.part}>
    <h3>{title}</h3>
    {children}
  </div>
);
const More = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} prefetch={false} scroll={false} className={`${shared.filter} ${styles.all}`}>
    {children}
  </Link>
);

/** The address of this page with other things shown. */
function pathTo(ticker: string, { page, events, trades }: Shown) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  else if (events) params.set("events", "all");
  if (trades) params.set("trades", "all");
  return companyPath(ticker) + (params.size > 0 ? `?${params}` : "");
}

function Events({ ticker, events, shown }: { ticker: string; events: CompanyData["events"]; shown: Shown }) {
  if (!events) return <Empty>Could not read the events. Reload the page in a moment.</Empty>;
  const { groups, more, since } = events;
  const { page } = shown;
  const began = since && fullDate(since);
  if (groups.length === 0 && page === 1) return <Empty>{began ? `No events. Falcon collects them since ${began}. From before that day it only has earnings releases.` : "No events are stored yet."}</Empty>;
  const step = (to: number, name: string, icon: typeof ArrowLeft01Icon) => (
    <Link href={pathTo(ticker, { ...shown, page: to })} prefetch={false} scroll={false} className={data.step} aria-label={`${name} events`}>
      <HugeiconsIcon icon={icon} size={14} strokeWidth={1.75} />
    </Link>
  );
  return (
    <>
      {groups.length > 0 ? <EventList groups={shown.events ? groups : groups.slice(0, FEW)} held={[]} companyLinks={false} /> : <Empty>There are no older events.</Empty>}
      {!shown.events && (more || groups.length > FEW) && <More href={pathTo(ticker, { ...shown, events: true })}>Show all{more ? "" : ` ${groups.length}`}</More>}
      {shown.events && (page > 1 || more) && (
        <nav className={data.pages} aria-label="Pages of events">
          <span>Page {page}</span>
          <span className={data.steps}>
            {page > 1 && step(page - 1, "Newer", ArrowLeft01Icon)}
            {more && step(page + 1, "Older", ArrowRight01Icon)}
          </span>
        </nav>
      )}
      {began && <Note>Collected since {began}. From before that day there are only earnings releases.</Note>}
    </>
  );
}

const NOT_THERE = "Not known: Falcon does not have these filings right now.";

function Insider({ ticker, rows, line, from, through, shown }: { ticker: string; rows: CompanyRecords["insider"]; line: string | null; from: string; through: string | null; shown: Shown }) {
  if (!through) return <Empty>{NOT_THERE}</Empty>;
  const period = `${fullDate(from)} to ${fullDate(through)}`;
  if (rows.length === 0) return <Empty>None reported from {period}. People at foreign companies often do not have to report.</Empty>;
  const some = shown.trades ? rows : rows.slice(0, FEW);
  return (
    <>
      {line && <p className={styles.say}>{line}</p>}
      <Table label="Insider trades" columns={INSIDER}>
        {some.map((t) => (
          <tr key={t.url + t.side}>
            <Head>{dateOf(t.at)}</Head>
            <td>{t.role === "10% owner" ? "Owner of 10% or more" : t.role}</td>
            <Chip>{t.side === "bought" ? "Bought" : "Sold"}</Chip>
            <Num>{money(t.value)}</Num>
            <td>{t.planned ? "Planned before" : "Not marked"}</td>
            <Source url={t.url} />
          </tr>
        ))}
      </Table>
      {rows.length > some.length && <More href={pathTo(ticker, { ...shown, trades: true })}>Show all {rows.length.toLocaleString("en-US")}</More>}
      <Note>From SEC form 4, {period}. One row adds up what one filing bought or sold. The trades are often a few days older than the filing, and a purchase can be private. Later corrections are not counted.</Note>
    </>
  );
}

function Buybacks({ rows, from, through }: { rows: CompanyRecords["buybacks"]; from: string; through: string | null }) {
  if (!through) return <Empty>{NOT_THERE}</Empty>;
  const period = `${fullDate(from)} to ${fullDate(through)}`;
  if (rows.length === 0) return <Empty>None found from {period}. Only form 8-K is searched, and small programs are left out.</Empty>;
  return (
    <>
      <Table label="Buybacks" columns={BUYBACKS}>
        {rows.map((b) => (
          <tr key={b.url}>
            <Head>{dateOf(b.at)}</Head>
            <td>{b.kind === "new" ? "New program" : "Program made larger"}</td>
            {b.amount === null ? <td>Size not known</td> : <Num>{b.kind === "new" ? money(b.amount) : `${money(b.amount)} more`}</Num>}
            <Source url={b.url} />
          </tr>
        ))}
      </Table>
      <Note>Announced programs, not shares that were bought. Found by fixed rules in form 8-K, {period}: some are wrong or missing, and small programs are left out.</Note>
    </>
  );
}

function Sheet({ sheet, through, today }: { sheet: CompanyRecords["sheet"]; through: string | null; today: string }) {
  if (!through) return <Empty>{NOT_THERE}</Empty>;
  if (!sheet) return <Empty>Not known: no yearly or quarterly report was found up to {fullDate(through)}.</Empty>;
  const { debt, cash, currency } = sheet;
  const amount = (n: number | null) => (n === null ? <td>Not known</td> : <Num>{money(n, currency)}</Num>);
  return (
    <>
      <Table label="Debt and cash" columns={SHEET}>
        <tr>
          <Head>{fullDate(sheet.end)}</Head>
          {amount(debt)}
          {amount(cash)}
          <When>{dateOf(sheet.at)}</When>
          <Source url={sheet.url} />
        </tr>
      </Table>
      <Note>
        {today > sheet.until && "This report is old, and Falcon has no newer one. "}
        {(debt === null || cash === null) && "Not known: the report leaves it open or could not be read. For banks and insurers it is never read. "}
        Debt is loans, notes and bonds, without most leases. Cash is without short-term investments. As first filed, reports up to {fullDate(through)}.
      </Note>
    </>
  );
}

/** The last close and how far it is from earlier ones. */
function Last({ last }: { last: NonNullable<Prices["last"]> }) {
  return (
    <div className={styles.last}>
      <p>
        <b>{price(last.close)}</b>
        <span>
          Close of {fullDate(last.day)}. End of day, not live.
          {last.behind && ` It has not traded since: the other prices go to ${shortDate(last.behind)}.`}
        </span>
      </p>
      <dl>
        {last.changes.map(({ name, change, why }) => {
          const shown = change === null ? null : percent(change, { plus: true, decimals: 1 });
          return (
            <div key={name}>
              <dt>{name}</dt>
              <dd className={shown ? shared[direction(shown)] : styles.unknown}>{shown ?? why}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function Projection({ projection, name }: { projection: Prices["projection"]; name: string }) {
  if ("none" in projection) return <Empty>{projection.none}</Empty>;
  const { fan, words, day, late } = projection;
  return (
    <>
      <div className={styles.words}>
        <p>{words[0]}</p>
        <p>
          {words[1]} <em>Not tested yet: our prices only go back to July 2024.</em>
        </p>
      </div>
      {fan && <FanChart fan={fan} name={name} />}
      {fan?.capped && <Note>The fan is wider than the drawing, which ends at {price(fan.capped)}, about {CAP} times the close. The sentences above have the whole range.</Note>}
      <details className={styles.how}>
        <summary>How this is made</summary>
        <div>
          <p>It is a range, not a direction: Falcon does not know whether the price will go up or down. The middle is the last close, moved a little by what is below.</p>
          <p>What goes in: how much this price moved in the last year, how it did against the market, its value against its sales and profit, its growth and margin, cash and debt, purchases of insiders, and how it moved after its last results. What does not: news, products, management, or what anybody expects.</p>
          <p>
            How the test went: over 3 months, {percent(TESTED.half, { decimals: 0 })} of {TESTED.outcomes.toLocaleString("en-US")} outcomes from January to September 2026 ended in the range for half of them, and {percent(TESTED.most, { decimals: 0 })} in the one for 8 of 10. That is only {percent(TESTED.better, { decimals: 1 })} better than a range made from the past moves of the
            stock alone. When the whole market moves, most ranges are wrong together.
          </p>
          <p>Dividends are not counted. Made from the close of {fullDate(day)}, then locked{late && ", after the next day had begun"}. It is not changed until the next one a week later.</p>
          <p>
            <Link href="/projection" prefetch={false}>
              How the locked projections turned out
            </Link>
          </p>
        </div>
      </details>
    </>
  );
}

const middleOf = (all: number[]) => {
  const sorted = all.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

function Results({ results, prices }: { results: CompanyData["results"]; prices?: Prices }) {
  if (!results) return <Empty>Could not read these right now. Reload the page in a moment.</Empty>;
  const { next, releases } = results;
  const known = prices?.moves.flatMap((m) => (m?.move == null ? [] : [Math.abs(m.move)])) ?? [];
  const forecast = prices?.forecast;
  const about = (n: number) => percent(n, { decimals: 1 });
  return (
    <>
      <p className={styles.say}>
        {next ? (
          <>
            Next results: <b>expected around {fullDate(next)}</b>. That is Falcon&apos;s estimate from earlier years, not a day the company named.
          </>
        ) : (
          "Next results: not known when. Falcon only estimates a day from a regular pattern in earlier years."
        )}
      </p>
      {forecast && (
        <div className={styles.forecast}>
          <p>
            <b>Falcon&apos;s forecast for the next results: a move of about {about(forecast.middle)}, up or down.</b> Half of the outcomes lie between {about(forecast.half[0])} and {about(forecast.half[1])}, 8 of 10 between {about(forecast.most[0])} and {about(forecast.most[1])}. Locked on {fullDate(forecast.locked)}, before the results.
          </p>
          <p>{FORECAST_WARNING}</p>
        </div>
      )}
      {releases.length === 0 ? (
        <Empty>No results filed on form 8-K since July 2024. Foreign companies use another form.</Empty>
      ) : (
        <>
          <Table label="Results" columns={prices ? [RESULTS[0], { name: "Share moved", width: 180 }, RESULTS[1]] : RESULTS}>
            {releases.map((r, i) => {
              const move = prices?.moves[i];
              const shown = move?.move == null ? null : percent(move.move, { plus: true, decimals: 1 });
              return (
                <tr key={r.at}>
                  <Head>{fullTime(new Date(r.at).toISOString())}</Head>
                  {prices &&
                    (move && shown ? (
                      <td>
                        <span className={`${shared.percentChip} ${shared[direction(shown)]}`}>{shown}</span>
                        <small className={styles.beside}>on {shortDate(move.day)}</small>
                      </td>
                    ) : (
                      <td className={styles.unknown}>{move ? "Not known" : "No close since"}</td>
                    ))}
                  <Source url={r.url} />
                </tr>
              );
            })}
          </Table>
          <Note>
            Times in New York.
            {known.length > 3 && ` The middle of these moves is ${about(middleOf(known))}, up or down, and the largest ${about(Math.max(...known))}. Each is from the last close before the results to the first one after.`} Every filing of results counts, also of early ones.
          </Note>
        </>
      )}
    </>
  );
}

const kindName = (type: string) => (isKind(type) ? KINDS[type].name.toLowerCase() : type);

type Props = {
  data: CompanyData;
  shown: Shown;
  /** The day in New York. */
  today: string;
  /** What can be done with it: Follow. */
  buttons?: ReactNode;
  /** The parts that take longer. Without the right to see prices there is no `valuation`. */
  valuation?: ReactNode;
  yours?: ReactNode;
};

/** From what is most asked for down to the filings. What comes from prices is only there when `data` has it. */
export default function Company({ data: { company, out, figures, results, events, records, prices }, shown, today, buttons, valuation, yours }: Props) {
  const { ticker, name, sector, industry } = company;
  return (
    <>
      <div className={`${shared.head} ${styles.head}`}>
        <h1>
          <span className={`${shared.ticker} ${shared.flat}`}>{ticker}</span>
          {name}
        </h1>
        <div className={shared.headControls}>{buttons}</div>
      </div>
      <div className={shared.body}>
        <div className={styles.page}>
          <div className={styles.top}>
            <p className={styles.does}>
              {industry && <b>{industry}</b>}
              <span>{sector ?? "Sector not known"}</span>
            </p>
            {prices?.last && <Last last={prices.last} />}
          </div>
          {out.length > 0 && (
            <section className={styles.out} aria-label="What stands out">
              <h2>What stands out</h2>
              <ul>
                {out.map((o) => (
                  <li key={o.id}>{o.text}</li>
                ))}
              </ul>
            </section>
          )}
          {prices && (
            <>
              <Section title="Price">
                {prices.chart ? (
                  <>
                    <PriceChart {...prices.chart} name={name} />
                    <Note>
                      Daily closes, adjusted for splits, not for dividends. A dot is a day with a filing: click it to read it.
                      {prices.chart.left.length > 0 && ` Not marked, for there are too many: ${prices.chart.left.map(kindName).join(", ")}.`}
                      {prices.chart.cuts.length > 0 && " Where the line breaks, the prices before and after cannot be compared."}
                    </Note>
                  </>
                ) : (
                  <Empty>Falcon has no prices of this company.</Empty>
                )}
              </Section>
              <Section title="Falcon projection">
                <Projection projection={prices.projection} name={name} />
              </Section>
            </>
          )}
          <Section title="Results">
            <Results results={results} prices={prices} />
          </Section>
          <Section title="Financials">{figures ? <Financials figures={figures} name={name} /> : <Empty>Not known: Falcon found no yearly or quarterly report with these figures.</Empty>}</Section>
          {prices && valuation && <Section title="Valuation">{valuation}</Section>}
          <Section title="Events">
            <Events ticker={ticker} events={events} shown={shown} />
            {prices && (
              <Part title="After events like these">
                <AfterCompany {...prices.after} />
              </Part>
            )}
          </Section>
          {records === null || records === "none" ? (
            <Section title="Insider trades, buybacks, debt and cash">
              <Empty>{records ? "Not known: this company is not in the files that Falcon has for them." : "Could not read these right now. Reload the page in a moment."}</Empty>
            </Section>
          ) : (
            <>
              <Section title="Insider trades">
                <Insider ticker={ticker} rows={records.insider} line={records.line} from={records.from.insider} through={records.through.insider} shown={shown} />
              </Section>
              <Section title="Buybacks">
                <Buybacks rows={records.buybacks} from={records.from.buybacks} through={records.through.buybacks} />
              </Section>
              <Section title="Debt and cash">
                <Sheet sheet={records.sheet} through={records.through.sheet} today={today} />
              </Section>
            </>
          )}
          {yours && <Section title="Yours">{yours}</Section>}
        </div>
      </div>
    </>
  );
}

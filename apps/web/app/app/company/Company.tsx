import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import type { ReactNode } from "react";
import AfterCompany from "../after/AfterCompany";
import { Chip, Head, Num, Table, When } from "../data/Table";
import data from "../data/data.module.css";
import EventList from "../events/EventList";
import { companyPath, secPage } from "../events/types";
import { fullDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { dateOf, money } from "../workflows/known";
import type { CompanyRecords } from "../workflows/pack-files";
import CloseChart from "./CloseChart";
import styles from "./company.module.css";
import type { CompanyData, Shown } from "./load";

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
/** Insider trades shown until somebody asks for all: a few companies have hundreds. */
const FEW = 20;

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
const Note = ({ children }: { children: ReactNode }) => <p className={styles.note}>{children}</p>;
const Empty = ({ children }: { children: ReactNode }) => <p className={data.empty}>{children}</p>;

/** The address of this page with other things shown. */
function pathTo(ticker: string, { page, all }: Shown) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (all) params.set("trades", "all");
  return companyPath(ticker) + (params.size > 0 ? `?${params}` : "");
}

function Events({ ticker, events, shown, held }: { ticker: string; events: CompanyData["events"]; shown: Shown; held: string[] }) {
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
      {groups.length > 0 ? <EventList groups={groups} held={held} companyLinks={false} /> : <Empty>There are no older events.</Empty>}
      {(page > 1 || more) && (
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

function Insider({ ticker, rows, from, through, shown }: { ticker: string; rows: CompanyRecords["insider"]; from: string; through: string | null; shown: Shown }) {
  if (!through) return <Empty>{NOT_THERE}</Empty>;
  const period = `${fullDate(from)} to ${fullDate(through)}`;
  if (rows.length === 0) return <Empty>None reported from {period}. People at foreign companies often do not have to report.</Empty>;
  const some = shown.all ? rows : rows.slice(0, FEW);
  return (
    <>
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
      {rows.length > some.length && (
        <Link href={pathTo(ticker, { ...shown, all: true })} prefetch={false} scroll={false} className={`${shared.filter} ${styles.all}`}>
          Show all {rows.length.toLocaleString("en-US")}
        </Link>
      )}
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

/** `today`: the day in New York. `held`: tickers of open positions in the reader's demo portfolio. */
export default function Company({ data: { company, events, records, closes, after }, shown, today, held, follow }: { data: CompanyData; shown: Shown; today: string; held: string[]; /** The buttons to decide on a trade and to follow. */ follow?: ReactNode }) {
  const { ticker, name, sector } = company;
  return (
    <>
      <div className={`${shared.head} ${styles.head}`}>
        <h1>
          <span className={`${shared.ticker} ${shared.flat}`}>{ticker}</span>
          {name}
        </h1>
        <div className={shared.headControls}>
          <span className={styles.sector}>{sector ?? "Sector not known"}</span>
          {follow}
        </div>
      </div>
      <div className={shared.body}>
        <div className={styles.page}>
          {closes && (
            <Section title="Daily closes">
              <CloseChart {...closes} name={name} />
              <Note>
                Up to {fullDate(closes.days[closes.days.length - 1])}, the last day with a price. Adjusted for splits, not for dividends. A dot is a day with an event.
                {closes.cuts.length > 0 && " Where the line breaks, the prices before and after cannot be compared."}
              </Note>
            </Section>
          )}
          <Section title="Events">
            <Events ticker={ticker} events={events} shown={shown} held={held} />
          </Section>
          {after && (
            <Section title="After events like these">
              <AfterCompany {...after} />
            </Section>
          )}
          {records === null || records === "none" ? (
            <Section title="Insider trades, buybacks, debt and cash">
              <Empty>{records ? "Not known: this company is not in the files that Falcon has for them." : "Could not read these right now. Reload the page in a moment."}</Empty>
            </Section>
          ) : (
            <>
              <Section title="Insider trades">
                <Insider ticker={ticker} rows={records.insider} from={records.from.insider} through={records.through.insider} shown={shown} />
              </Section>
              <Section title="Buybacks">
                <Buybacks rows={records.buybacks} from={records.from.buybacks} through={records.through.buybacks} />
              </Section>
              <Section title="Debt and cash">
                <Sheet sheet={records.sheet} through={records.through.sheet} today={today} />
              </Section>
            </>
          )}
        </div>
      </div>
    </>
  );
}

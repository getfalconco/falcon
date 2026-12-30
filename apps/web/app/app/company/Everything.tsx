/** What stands behind "All events and figures": every table of the page, with its filings. */
import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import type { ReactNode } from "react";
import AfterCompany from "../after/AfterCompany";
import data from "../data/data.module.css";
import EventList from "../events/EventList";
import { direction, fullDate, fullTime, percent, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { money } from "../workflows/known";
import type { CompanyRecords } from "../workflows/pack-files";
import Financials from "./Financials";
import type { PARTS } from "./Fold";
import { endName } from "./bars";
import styles from "./company.module.css";
import type { CompanyData, Events, More, Prices, Shown } from "./load";
import { Empty, Num, Source, Table, dayOf } from "./parts";
import { pathTo } from "./path";
import { FORECAST_TESTED } from "./results";

/** Shown until somebody asks for all: a few companies have hundreds. */
const FEW = 5;

const Section = ({ id, title, children }: { id?: (typeof PARTS)[number]; title: string; children: ReactNode }) => (
  <section id={id} tabIndex={id && -1} className={styles.part} aria-label={title}>
    <h3>{title}</h3>
    {children}
  </section>
);

function EventsOf({ ticker, events, shown }: { ticker: string; events: Events; shown: Shown }) {
  if (!events) return <Empty>Could not read the events</Empty>;
  const { groups, more, since } = events;
  const { page } = shown;
  if (groups.length === 0 && page === 1) return <Empty>{since ? `No events since ${fullDate(since)}` : "No events yet"}</Empty>;
  const step = (to: number, name: string, icon: typeof ArrowLeft01Icon) => (
    <Link href={pathTo(ticker, { ...shown, page: to })} prefetch={false} scroll={false} className={data.step} aria-label={`${name} events`}>
      <HugeiconsIcon icon={icon} size={14} strokeWidth={1.75} />
    </Link>
  );
  return (
    <>
      {groups.length > 0 ? <EventList groups={shown.events ? groups : groups.slice(0, FEW)} held={[]} companyLinks={false} /> : <Empty>No older events</Empty>}
      {!shown.events && (more || groups.length > FEW) && (
        <Link href={pathTo(ticker, { ...shown, events: true })} prefetch={false} scroll={false} className={styles.all}>
          Show all{more ? "" : ` ${groups.length}`}
        </Link>
      )}
      {shown.events && (page > 1 || more) && (
        <nav className={data.pages} aria-label="Pages of events">
          <span>Page {page}</span>
          <span className={data.steps}>
            {page > 1 && step(page - 1, "Newer", ArrowLeft01Icon)}
            {more && step(page + 1, "Older", ArrowRight01Icon)}
          </span>
        </nav>
      )}
      {since && <Empty>Before {fullDate(since)} only results</Empty>}
    </>
  );
}

/** The moves after its results, and the locked one of the next. Only for those who may see prices. */
function Results({ releases, filings, moves, next }: { releases: NonNullable<CompanyData["results"]>["releases"]; filings: CompanyData["filings"]; moves: Prices["moves"]; next: More["nextMove"] }) {
  const about = (n: number) => percent(n, { decimals: 1 });
  return (
    <>
      {next && (
        <dl className={styles.pairs}>
          <div>
            <dt>Next move, up or down, {FORECAST_TESTED}</dt>
            <dd>{about(next.middle)}</dd>
          </div>
          <div>
            <dt>Half of the outcomes</dt>
            <dd>
              {about(next.half[0])} to {about(next.half[1])}
            </dd>
          </div>
          <div>
            <dt>8 of 10</dt>
            <dd>
              {about(next.most[0])} to {about(next.most[1])}
            </dd>
          </div>
          <div>
            <dt>Locked</dt>
            <dd>{shortDate(next.locked)}</dd>
          </div>
        </dl>
      )}
      {releases.length === 0 ? (
        <Empty>{filings === "none" ? NOT_FILED : `No results filed since ${filings === "all" ? "July 2024" : fullDate(filings.since)}`}</Empty>
      ) : (
        <Table
          label="Results"
          columns={[
            { name: "Came on, New York time", width: 40 },
            { name: "Move", width: 20, right: true },
            { name: "On", width: 20, right: true },
            { name: "Source", width: 20, right: true },
          ]}
        >
          {releases.map((r, i) => {
            const move = moves[i];
            const shown = move?.move == null ? null : percent(move.move, { plus: true, decimals: 1 });
            return (
              <tr key={r.at}>
                <td>{fullTime(new Date(r.at).toISOString())}</td>
                <Num className={shown ? shared[direction(shown)] : styles.unknown}>{shown ?? (move ? "Not known" : "No close since")}</Num>
                <Num>{move ? shortDate(move.day) : "-"}</Num>
                <Source url={r.url} />
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}

const NOT_THERE = "Not known, Falcon does not have these filings now";
/** Of a company that files other forms than the 8-K, which is the one that is read for them. */
const NOT_FILED = "Not known, no forms 8-K of this company";

function Buybacks({ rows, filings, from, through }: { rows: CompanyRecords["buybacks"]; filings: CompanyData["filings"]; from: string; through: string | null }) {
  if (!through) return <Empty>{NOT_THERE}</Empty>;
  if (rows.length === 0 && filings === "none") return <Empty>{NOT_FILED}</Empty>;
  if (rows.length === 0) return <Empty>None found since {fullDate(typeof filings === "object" ? filings.since : from)}, small ones are left out</Empty>;
  return (
    <>
      <Table
        label="Buybacks"
        columns={[
          { name: "Announced", width: 25 },
          { name: "What", width: 25 },
          { name: "Announced size", width: 25, right: true },
          { name: "Source", width: 25, right: true },
        ]}
      >
        {rows.map((b) => (
          <tr key={b.url}>
            <td>{dayOf(b.at, through)}</td>
            <td>{b.kind === "new" ? "New" : "Made larger"}</td>
            {b.amount === null ? <Num className={styles.unknown}>Size not known</Num> : <Num>{b.kind === "new" ? money(b.amount) : `+${money(b.amount)}`}</Num>}
            <Source url={b.url} />
          </tr>
        ))}
      </Table>
      <p className={styles.record}>Found by rules, some wrong or missing, small ones left out</p>
    </>
  );
}

function DebtAndCash({ sheet: { newest, through } }: { sheet: CompanyData["sheet"] }) {
  if (!through) return <Empty>{NOT_THERE}</Empty>;
  if (!newest) return <Empty>Not known, not in the reports that Falcon has</Empty>;
  const { debt, cash, currency } = newest;
  const cell = (n: number | null) => (n === null ? <Num className={styles.unknown}>Not known</Num> : <Num>{money(n, currency)}</Num>);
  return (
    <Table
      label="Debt and cash"
      columns={[
        { name: newest.old ? "Balance sheet of, old" : "Balance sheet of", width: 25 },
        { name: "Debt, without leases", width: 25, right: true },
        { name: "Cash", width: 25, right: true },
        { name: "Source", width: 25, right: true },
      ]}
    >
      <tr>
        <td>{endName(newest.end)}</td>
        {cell(debt)}
        {cell(cash)}
        <Source url={newest.url} />
      </tr>
    </Table>
  );
}

/** What comes from prices is only there when `data` has it. */
export default function Everything({ data: { company, figures, reach, results, filings, records, sheet, prices }, more: { events, nextMove }, shown, yours }: { data: CompanyData; more: More; shown: Shown; yours?: ReactNode }) {
  return (
    <>
      <Section id="events" title="Events">
        <EventsOf ticker={company.ticker} events={events} shown={shown} />
      </Section>
      {prices && (
        <Section title="After events like these">
          <AfterCompany {...prices.after} />
        </Section>
      )}
      {prices && results && (
        <Section id="results" title="Moves after results">
          <Results releases={results.releases} filings={filings} moves={prices.moves} next={nextMove} />
        </Section>
      )}
      <Section id="figures" title="Figures">
        {figures ? <Financials figures={figures} reach={reach} name={company.name} /> : <Empty>Not known, no reports with figures</Empty>}
      </Section>
      <Section id="buybacks" title="Buybacks">
        {records === null ? <Empty>Could not read these</Empty> : records === "none" ? <Empty>{NOT_THERE}</Empty> : <Buybacks rows={records.buybacks} filings={filings} from={records.from.buybacks} through={records.through.buybacks} />}
      </Section>
      <Section id="debt" title="Debt and cash">
        <DebtAndCash sheet={sheet} />
      </Section>
      {yours && (
        <Section id="yours" title="Yours">
          {yours}
        </Section>
      )}
    </>
  );
}

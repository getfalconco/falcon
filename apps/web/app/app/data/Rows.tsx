import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { fullDate, fullTime } from "../portfolio";
import shared from "../portfolio.module.css";
import { Chip, Company, Head, Num, Table, When, Words } from "./Table";
import styles from "./data.module.css";
import { LAST_PAGE, PAGE_ROWS, TYPES, address, type Filters } from "./filters";
import { NOTHING, type EventRow, type LockRow, type PriceRow, type Rows as Page } from "./read";

const EVENTS = [
  { name: "Accepted", width: 164 },
  { name: "Company", width: 220 },
  { name: "Type", width: 160 },
  { name: "Strength", width: 92 },
  { name: "What it says", width: 300 },
  { name: "Happened", width: 112 },
  { name: "First seen", width: 164 },
  { name: "Source", width: 76 },
];
const PRICES = [
  { name: "Date", width: 116 },
  { name: "Company", width: 236 },
  { name: "Open", width: 100 },
  { name: "High", width: 100 },
  { name: "Low", width: 100 },
  { name: "Close", width: 100 },
  { name: "Volume", width: 124 },
  { name: "Split", width: 110 },
];
const LOCKS = [
  { name: "Locked", width: 164 },
  { name: "Company", width: 220 },
  { name: "Kind", width: 146 },
  { name: "Report date", width: 116 },
  { name: "Forecast move", width: 116 },
  { name: "80% range", width: 124 },
  { name: "Result", width: 250 },
  { name: "Hash", width: 124 },
];

const time = (at: Date) => fullTime(at.toISOString());
const price = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 });
const share = (n: number | null) => (n === null ? null : `${(100 * n).toFixed(1)}%`);
const split = (ratio: number) => (ratio >= 1 ? `${Number(ratio.toFixed(3))} for 1` : `1 for ${Number((1 / ratio).toFixed(3))}`);

/** Only SEC's own pages: the address comes from a table. */
function Source({ url }: { url: string }) {
  if (!url.startsWith("https://www.sec.gov/")) return <td>-</td>;
  return (
    <td>
      <a className={styles.source} href={url} target="_blank" rel="noreferrer">
        SEC
        <HugeiconsIcon icon={LinkSquare02Icon} size={12} strokeWidth={1.75} aria-hidden />
      </a>
    </td>
  );
}

const event = (e: EventRow) => (
  <tr key={e.accession}>
    <Head>{time(e.accepted_at)}</Head>
    <Company ticker={e.ticker} name={e.company} />
    <Chip>{e.type}</Chip>
    <td>{e.strength}</td>
    <Words>{e.text}</Words>
    <When>{e.happened_on && fullDate(e.happened_on)}</When>
    <When>{e.seen_at && time(e.seen_at)}</When>
    <Source url={e.url} />
  </tr>
);

const day = (p: PriceRow) => (
  <tr key={`${p.date} ${p.cik}`}>
    <Head>{fullDate(p.date)}</Head>
    <Company ticker={p.ticker} name={p.company} />
    <Num>{price(p.open)}</Num>
    <Num>{price(p.high)}</Num>
    <Num>{price(p.low)}</Num>
    <Num>{price(p.close)}</Num>
    <Num>{p.volume.toLocaleString("en-US")}</Num>
    {p.split_ratio === null ? <td /> : <Chip>{split(p.split_ratio)}</Chip>}
  </tr>
);

const lock = (l: LockRow) => (
  <tr key={l.seq}>
    <Head>{time(l.locked_at)}</Head>
    <Company ticker={l.ticker} name={l.company} />
    <Chip>{TYPES.locks[l.kind] ?? l.kind}</Chip>
    <When>{l.report_date && fullDate(l.report_date)}</When>
    <Num>{share(l.forecast)}</Num>
    <Num>{l.lo80 !== null && l.hi80 !== null ? `${share(l.lo80)} to ${share(l.hi80)}` : null}</Num>
    {l.realized !== null ? <Num>{share(l.realized)}</Num> : <Words>{l.status ?? "Not known yet"}</Words>}
    <td>
      <span className={shared.number} title={l.hash}>
        {l.hash.slice(0, 10)}
      </span>
    </td>
  </tr>
);

const NAMES = { events: "Events", prices: "Prices", locks: "Locks" };

export default function Rows({ rows, missing, filtered }: { rows: Page | null; missing: boolean; filtered: boolean }) {
  if (!rows) return <p className={styles.empty}>{missing ? NOTHING : "Could not read this table. Reload the page in a moment."}</p>;
  const empty = rows.rows.length > 0 ? undefined : filtered ? "Nothing matches these filters" : NOTHING;
  const columns = { events: EVENTS, prices: PRICES, locks: LOCKS }[rows.table];
  return (
    <Table label={NAMES[rows.table]} columns={columns} empty={empty}>
      {rows.table === "events" ? rows.rows.map(event) : rows.table === "prices" ? rows.rows.map(day) : rows.rows.map(lock)}
    </Table>
  );
}

export function Pages({ filters, shown, more }: { filters: Filters; shown: number; more: boolean }) {
  const first = (filters.page - 1) * PAGE_ROWS;
  const step = (page: number, on: boolean, name: string, icon: typeof ArrowLeft01Icon) =>
    on ? (
      <Link href={address({ ...filters, page })} prefetch={false} scroll={false} className={styles.step} aria-label={`${name} page`}>
        <HugeiconsIcon icon={icon} size={14} strokeWidth={1.75} />
      </Link>
    ) : (
      <span className={styles.step} aria-hidden data-off>
        <HugeiconsIcon icon={icon} size={14} strokeWidth={1.75} />
      </span>
    );
  if (filters.page === 1 && !more) return null;
  return (
    <nav className={styles.pages} aria-label="Pages">
      <span>{shown ? `Rows ${(first + 1).toLocaleString("en-US")} to ${(first + shown).toLocaleString("en-US")}` : `Page ${filters.page}`}</span>
      {filters.page === LAST_PAGE && <span>Search or pick a date to go further back</span>}
      <span className={styles.steps}>
        {step(filters.page - 1, filters.page > 1, "Previous", ArrowLeft01Icon)}
        {step(filters.page + 1, more, "Next", ArrowRight01Icon)}
      </span>
    </nav>
  );
}

/** The four questions of a company's page: each with its answer in one line, a small picture and what stands behind it. */
import Link from "next/link";
import { direction, money, percent, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import type { CompanyRecords } from "../workflows/pack-files";
import Question from "./Question";
import { amount, endName } from "./bars";
import styles from "./company.module.css";
import type { Figures } from "./figures";
import { columnsOf, growthLine, inUnit, nameOf } from "./growing";
import { plannedOut, type Insiders } from "./insiders";
import type { CompanyData, Shown } from "./load";
import { pathTo } from "./path";
import { Empty, Num, Source, Table, dayOf } from "./parts";
import type { Move } from "./results";
import type { By, Multiple, Valuation } from "./valuation";

/** The small pictures: 170 by 40. `soft` light, `ink` navy, `up` green and `down` red. */
type Drawn = { soft?: string; ink?: string; up?: string; down?: string };
const Picture = ({ soft, ink, up, down }: Drawn) => (
  <svg viewBox="0 0 170 40">
    {soft && <path className={styles.soft} d={soft} />}
    {ink && <path className={styles.ink} d={ink} />}
    {up && <path className={styles.rose} d={up} />}
    {down && <path className={styles.fell} d={down} />}
  </svg>
);
const box = (x: number, y: number, width: number, height: number) => `M${x.toFixed(1)} ${y.toFixed(1)}h${width.toFixed(1)}v${height.toFixed(1)}h${(-width).toFixed(1)}Z`;

/** "Dec '23" under a bar, on a phone in two lines. */
const Named = ({ name: [month, year] }: { name: string[] }) => (
  <span aria-hidden>
    {month}
    {year && <small> {year}</small>}
  </span>
);

/* ------------------------------------------------------------------ growing */

/** The height of the bars, in pixels. */
const BARS = 139;

export function Growing({ figures, reach, today }: { figures: Figures | null; reach: CompanyData["reach"]; today: string }) {
  const answer = growthLine(figures, today);
  const drawn = figures && columnsOf(figures);
  if (!figures || !drawn) return <Question title="Is it growing?" answer={answer} />;
  const { all, sales, loss, by, digits, unit, up, most } = drawn;
  const say = (n: number) => amount(n, figures.currency);
  const [step, zero] = [170 / Math.max(all.length, 8), 1 + 39 * up];
  const small = (of: "sales" | "profit", only: (n: number) => boolean) => all.map((c, i) => (c[of] !== null && only(c[of]!) ? box(i * step, zero - (Math.max(c[of]!, 0) / most) * 39, step * 0.7, Math.max(1, (Math.abs(c[of]!) / most) * 39)) : "")).join("");
  const over = (n: number | null) => (Math.max(n ?? 0, 0) / most) * BARS;
  return (
    <Question title="Is it growing?" answer={answer} picture={<Picture soft={small("sales", (n) => n > 0)} ink={small("profit", (n) => n > 0)} down={small("profit", (n) => n < 0)} />} open>
      <ul className={styles.columns} style={{ gridTemplateColumns: `repeat(${all.length}, minmax(0, 1fr))` }} data-many={all.length > 8 || undefined}>
        {all.map((c) => {
          const top = Math.max(over(c.sales), over(c.profit));
          const main = sales ? c.sales : c.profit;
          return (
            <li key={c.end} aria-label={`${endName(c.end)}: ${[sales && `sales ${c.sales === null ? "not known" : say(c.sales)}`, c.profit === null ? "profit not known" : `${c.profit < 0 ? "loss" : "profit"} ${say(Math.abs(c.profit))}`].filter(Boolean).join(", ")}`}>
              <div style={{ height: BARS + 22 }} aria-hidden>
                <span style={{ bottom: BARS * (1 - up) + top + 4 }}>{main === null ? "-" : inUnit(main, by, digits)}</span>
                {c.sales !== null && c.sales > 0 && <i data-of="sales" style={{ bottom: BARS * (1 - up), height: `max(${over(c.sales)}px, 1px)` }} />}
                {c.profit !== null && c.profit > 0 && <i data-of="profit" data-alone={!c.sales || undefined} data-over={(c.sales !== null && c.profit >= c.sales) || undefined} style={{ bottom: BARS * (1 - up), height: `max(${over(c.profit)}px, 1px)` }} />}
                {c.profit !== null && c.profit < 0 && <i data-of="loss" style={{ top: 22 + BARS * up, height: `max(${(-c.profit / most) * BARS}px, 1px)` }} />}
              </div>
              <Named name={c.name.split(" ")} />
            </li>
          );
        })}
      </ul>
      <p className={styles.legend}>
        {sales && (
          <span>
            <i data-of="sales" />
            Sales, {unit}
          </span>
        )}
        {(all.some((c) => (c.profit ?? 0) > 0) || !sales) && (
          <span>
            <i data-of="profit" />
            {sales ? "Kept as profit" : `Profit, ${unit}`}
          </span>
        )}
        {loss && (
          <span>
            <i data-of="loss" />
            Loss
          </span>
        )}
        {reach.newer && <span>{reach.newer[0].toUpperCase() + reach.newer.slice(1)}</span>}
        <a className={styles.link} href="#figures">
          All figures and their filings
        </a>
      </p>
    </Question>
  );
}

/* ------------------------------------------------------------------ expensive */

const NAMES: Record<By, { name: string; its: string; loss: string }> = {
  profit: { name: "Price to a year of profit", its: "profit", loss: "No profit" },
  sales: { name: "Price to a year of sales", its: "sales", loss: "No sales" },
  free: { name: "Price to a year of free cash", its: "free cash", loss: "None left over" },
};
const times = (n: number) => {
  const digits = n < 2 ? 2 : n < 100 ? 1 : 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
/** In a sentence nobody needs the tenth of a large one. */
const about = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 2 ? 2 : n < 10 ? 1 : 0 });
const shownAs = (now: Multiple, loss: string) => (now === null ? "Not known" : now === "loss" ? loss : times(now));

function valueLine(valuation: Valuation): string {
  if ("none" in valuation) return valuation.none;
  const first = valuation.rows.find((r) => typeof r.now === "number");
  const profit = valuation.rows.find((r) => r.by === "profit");
  if (!first) return profit?.now === "loss" ? "No profit" : "Not known, a figure is missing in its last reports";
  const without = first !== profit ? (profit?.now === "loss" ? "No profit, " : "Profit not known, ") : "";
  return `${without}${about(first.now as number)} times its ${NAMES[first.by].its}${first.sector ? `, sector ${about(first.sector.middle)}` : ""}`;
}

/** Only for those who may see prices. */
export function Expensive({ valuation, reach }: { valuation: Valuation; reach: CompanyData["reach"] }) {
  const answer = valueLine(valuation);
  if ("none" in valuation) return <Question title="Is it expensive?" answer={answer} />;
  const { rows } = valuation;
  const known = rows.filter((r) => typeof r.now === "number" || r.past || r.sector);
  const most = (r: (typeof rows)[number]) => 1.3 * Math.max(typeof r.now === "number" ? r.now : 0, r.past?.high ?? 0, r.sector?.middle ?? 0);
  const at = (r: (typeof rows)[number], n: number) => (100 * n) / most(r);
  const first = known.find((r) => typeof r.now === "number") ?? known[0];
  const x = (n: number) => (at(first, n) / 100) * 170;
  const picture = first && (
    <Picture soft={box(0, 17, 170, 6)} ink={(typeof first.now === "number" ? box(x(first.now) - 7, 12, 14, 16) : "") + (first.sector ? box(x(first.sector.middle), 10, 2, 20) : "")} />
  );
  if (known.length === 0) return <Question title="Is it expensive?" answer={answer} />;
  return (
    <Question title="Is it expensive?" answer={answer} picture={picture}>
      <ul className={styles.ratios}>
        {rows.map((r) => (
          <li key={r.by}>
            <span>{NAMES[r.by].name}</span>
            {known.includes(r) && (
              <span className={styles.track}>
                {r.past && <i data-of="past" style={{ left: `${at(r, r.past.low)}%`, width: `max(${at(r, r.past.high) - at(r, r.past.low)}%, 2px)` }} />}
                {typeof r.now === "number" && <i data-of="now" style={{ left: `${at(r, r.now)}%` }} />}
                {r.sector && (
                  <>
                    <i data-of="sector" style={{ left: `${at(r, r.sector.middle)}%` }} />
                    <span data-side={at(r, r.sector.middle) > 70 ? "left" : undefined} style={{ left: `${at(r, r.sector.middle)}%` }}>
                      sector {times(r.sector.middle)}
                    </span>
                  </>
                )}
              </span>
            )}
            <span>
              <b>{shownAs(r.now, NAMES[r.by].loss)}</b> {r.past ? `past ${times(r.past.low)} to ${times(r.past.high)}` : typeof r.now === "number" && "past not known"}
            </span>
          </li>
        ))}
      </ul>
      {reach.newer && <p className={styles.legend}>{reach.newer[0].toUpperCase() + reach.newer.slice(1)}</p>}
    </Question>
  );
}

/* ------------------------------------------------------------------ the people */

const WHO: Record<CompanyRecords["insider"][number]["role"], string> = { CEO: "Chief executive", CFO: "Finance chief", Officer: "Officer", Director: "Director", "10% owner": "Owner of 10% or more" };
const FEW = 6;

function peopleLine(lately: Insiders): string {
  const { bought, sold, planned } = lately;
  const parts = ([["sold", sold.value], ["bought", bought.value]] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const line = parts.map(([what, n]) => `${what} ${amount(n)}`).join(", ");
  if (line) return line[0].toUpperCase() + line.slice(1) + plannedOut(lately);
  return planned.sold.reports + planned.bought.reports > 0 ? "Only planned trades in 6 months" : "No trades reported in 6 months";
}

export function People({ ticker, records, shown }: { ticker: string; records: CompanyData["records"]; shown: Shown }) {
  const title = "What do its people do?";
  if (records === null) return <Question title={title} answer="Could not be read" />;
  const through = records !== "none" && records.through.insider;
  if (records === "none" || !through || !records.lately) return <Question title={title} answer="Not known, no filings of them" />;
  const { insider, lately } = records;
  const line = peopleLine(lately);
  if (insider.length === 0) return <Question title={title} answer={line} />;
  const most = Math.max(lately.bought.value, lately.sold.value);
  const bar = (n: number, y: number) => (n > 0 ? box(0, y, Math.max(3, (170 * n) / most), 11) : "");
  const some = shown.trades ? insider : insider.slice(0, FEW);
  return (
    <Question title={title} answer={line} picture={most > 0 && <Picture up={bar(lately.bought.value, 6)} down={bar(lately.sold.value, 23)} />} open={shown.trades}>
      <Table
        label="Insider trades"
        least={680}
        columns={[
          { name: "Filed", width: 20 },
          { name: "Who", width: 22 },
          { name: "What", width: 18 },
          { name: "Dollars", width: 18, right: true },
          { name: "Source", width: 22, right: true },
        ]}
      >
        {some.map((t) => (
          <tr key={t.url + t.side}>
            <td>{dayOf(t.at, through)}</td>
            <td>{WHO[t.role]}</td>
            <td>
              {t.side === "bought" ? "Bought" : "Sold"}
              {t.planned && ", planned"}
            </td>
            <Num>{money(t.value, { decimals: 0 })}</Num>
            <Source url={t.url} />
          </tr>
        ))}
      </Table>
      {insider.length > some.length && (
        <Link href={pathTo(ticker, { ...shown, trades: true })} prefetch={false} scroll={false} className={styles.all}>
          Show all {insider.length.toLocaleString("en-US")}
        </Link>
      )}
    </Question>
  );
}

/* ------------------------------------------------------------------ next */

const middleOf = (all: number[]) => {
  const sorted = all.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};
/** Half of the height of the moves, in pixels, without what their numbers need. */
const HALF = 55;

/** `moves`: after each of the results, only for those who may see prices. */
export function Next({ results, moves }: { results: CompanyData["results"]; moves?: (Move | null)[] }) {
  const title = "What comes next?";
  if (!results) return <Question title={title} answer="Could not be read" />;
  const { next, releases } = results;
  const sizes = moves?.flatMap((m) => (m?.move == null ? [] : [Math.abs(m.move)])) ?? [];
  const usual = sizes.length > 3 ? `, usual move ${percent(middleOf(sizes), { decimals: 1 })}` : "";
  const answer = (next ? `Results expected around ${shortDate(next)}` : "Day of the next results not known") + usual;
  if (releases.length === 0) return <Question title={title} answer={answer} />;
  if (sizes.length === 0) return <Question title={title} answer={answer}><Releases releases={releases} /></Question>;
  const all = releases.map((r, i) => ({ day: new Date(r.at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), move: moves![i]?.move ?? null })).reverse();
  const most = Math.max(...sizes);
  // 1% has the same height at most companies. Only a very large move makes all of them smaller.
  const size = (n: number) => Math.max(2, Math.abs(n) * Math.min(660, HALF / most));
  const small = (only: (n: number) => boolean) => all.map(({ move: n }, i) => (n !== null && only(n) ? box(i * 22, n > 0 ? 20 - (18 * n) / most : 20, 14, Math.max(1, (18 * Math.abs(n)) / most)) : "")).join("");
  return (
    <Question title={title} answer={answer} picture={<Picture up={small((n) => n > 0)} down={small((n) => n < 0)} />}>
      <ul className={styles.moves} aria-label="Moves after its results">
        {all.map(({ day, move }, i) => {
          const shown = move === null ? "-" : percent(move, { plus: true, decimals: 1 });
          return (
            <li key={day} aria-label={`${endName(day)}: ${move === null ? "not known" : shown}`}>
              <span aria-hidden>
                {move !== null && <i data-way={move < 0 ? "down" : "up"} style={{ height: size(move), [move < 0 ? "top" : "bottom"]: "50%" }} />}
                <b className={move === null ? styles.unknown : shared[direction(shown)]} style={move !== null && move < 0 ? { top: `calc(50% + ${size(move) + 2}px)` } : { bottom: `calc(50% + ${(move === null ? 0 : size(move)) + 2}px)` }}>
                  {shown}
                </b>
              </span>
              <Named name={nameOf(day, all[i - 1]?.day).split(" ")} />
            </li>
          );
        })}
      </ul>
    </Question>
  );
}

/** The days of its results and their filings, for those who see no moves. */
const Releases = ({ releases }: { releases: NonNullable<CompanyData["results"]>["releases"] }) =>
  releases.length === 0 ? (
    <Empty>No results filed since July 2024</Empty>
  ) : (
    <Table
      label="Results"
      columns={[
        { name: "Results of", width: 60 },
        { name: "Source", width: 40, right: true },
      ]}
    >
      {releases.map((r) => (
        <tr key={r.at}>
          <td>{dayOf(r.at, "9999-12-31")}</td>
          <Source url={r.url} />
        </tr>
      ))}
    </Table>
  );

/**
 * The locked Falcon Forecast of one company (packages/data-jobs/src/price-forecast-locks.ts), never one that is counted
 * now. All of it is worked out from licensed prices: ask only for somebody who may see it.
 *
 * A development server without those tables shows the week in .data/forecast/current.json instead (git-ignored; made by the
 * command forecast-file of packages/data-jobs). A live server never reads that file.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Query } from "@/lib/falcon/db";
import type { ForecastRow, ShownForecast } from "./types";

/** The model on the page. Others may be locked next to it, under their own names: only this line changes which one is shown. */
const SHOWN = { name: "falcon-forecast", version: "1" } as const;

/** A lock of price-forecast-locks.ts. `rows`: the names of the table's rows, by what a stock is measured. `tested`: of 100. */
type Lock = { day: string; until: string; missed?: true; tested: number | null; rows: Record<string, string[]>; reasons: Record<string, string> };
/** `cells`: the last 12 months, low, forecast and high, each from the top down. */
type Row = { cik: number; close: number | null; low: number | null; mid: number | null; high: number | null; months3: number | null; measured: string; cells: string; one_time: boolean; reason: string };
type Asked = { env?: Readonly<Record<string, string | undefined>>; now?: number; local?: () => Promise<string> };

/** A week is over by then, and the next one should have been locked. */
const OLD_DAYS = 10;
const HOUR = 3_600_000;

const fromFile = () => fs.readFile(path.join(process.cwd(), ".data", "forecast", "current.json"), "utf8");
/** The migration is applied by hand: until then the tables are not there, which is no error. */
const orNone = (error: { code?: string }): [] => {
  if (error.code === "42P01" || error.code === "42883") return [];
  throw error;
};
/**
 * Asked before the tables are, until they are there: a question to a table that is not there costs the pool its connection,
 * and whatever the page asks next waits most of a second for a new one.
 */
let there = false;
async function areThere(query: Query): Promise<boolean> {
  if (!there) there = (await query<{ there: boolean }>("select to_regclass('falcon.price_forecasts') is not null as there").catch(orNone))[0]?.there !== false;
  return there;
}
const inWords = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });

type Finished = { finished: number; right: number; error: number };
/** Counted over all stocks and weeks, so it is kept for an hour. */
let kept: { at: number; row: Finished | null } | null = null;
async function finished(query: Query, now: number): Promise<Finished | null> {
  if (kept && now - kept.at < HOUR && now >= kept.at) return kept.row;
  const [row] = await query<Finished>(`select finished::int, "right"::int, middle_error as error from falcon.price_forecast_record() where model = $1 and version = $2 and sessions = 63 and finished > 0`, [SHOWN.name, SHOWN.version]).catch(orNone);
  kept = { at: now, row: row ?? null };
  return kept.row;
}
const recordOf = (own: Finished | null, tested: number | null): string | null =>
  own
    ? `3 months: ${own.finished.toLocaleString("en-US")} finished, direction right in ${Math.round((100 * own.right) / own.finished)} of 100, middle error ${Math.round(100 * own.error)}%`
    : tested === null ? null : `Tested on the past: direction right in ${tested} of 100`;

/** What is locked for a company this week, or a few words that say why there is nothing. */
export async function forecastOf(query: Query, cik: string | number, { env = process.env, now = Date.now(), local = fromFile }: Asked = {}): Promise<ShownForecast> {
  const [locked] = !(await areThere(query)) ? [] : await query<{ lock: Lock; row: Row | null }>(
    `select l.payload as lock, case when p.cik is null then null else to_jsonb(p) - 'inputs' - 'inputs_sha256' end as row
     from (select seq, payload from falcon.locks where kind = 'view' and key like $2 order by seq desc limit 1) l
     left join falcon.price_forecasts p on p.lock_seq = l.seq and p.cik = $1`,
    [cik, `price-forecast:${SHOWN.name}:${SHOWN.version}:%`],
  ).catch(orNone);
  let found = locked;
  if (!found && env.NODE_ENV === "development") {
    const file = await local().then((text) => JSON.parse(text) as { lock: Lock; stocks: Row[] }, () => null);
    if (file) found = { lock: file.lock, row: file.stocks.find((s) => s.cik === Number(cik)) ?? null };
  } else if (found && (found.lock.missed || now - Date.parse(found.lock.day) > OLD_DAYS * 86_400_000)) return { none: "none was made this week" };
  if (!found) return { none: "none is made yet" };
  const { lock, row } = found;
  if (!row) return { none: `no prices of this company on ${inWords(lock.day)}` };
  const { close, low, mid, high, months3 } = row;
  if (close === null || low === null || mid === null || high === null || months3 === null) return { none: lock.reasons[row.reason] ?? "not known" };
  const names = lock.rows[row.measured] ?? [];
  const cells = row.cells.split("|");
  if (!names.length || cells.length !== 4 * names.length) throw new Error("the table of a forecast does not fit its rows");
  // The profit that stands without the losses: of the lenders the one for each share, else the margin.
  const noted = row.one_time ? (names.includes("Profit margin") ? "Profit margin" : "Profit per share") : null;
  const rows = names.map((name, k): ForecastRow => ({ name, last: cells[k]!, low: cells[names.length + k]!, mid: cells[2 * names.length + k]!, high: cells[3 * names.length + k]!, ...(name === noted && { note: "one-time losses left out" }) }));
  return { day: lock.day, close, months3, low, mid, high, until: lock.until, rows, record: recordOf(await finished(query, now), lock.tested) };
}

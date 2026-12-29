/** The Data page's questions to the database. The connection comes from the caller, so tests can give their own. */
import type { Query } from "@/lib/falcon/db";
import { inTurn } from "@/lib/falcon/turns";
import { fullDate } from "../portfolio";
import { LAST_PAGE, PAGE_ROWS, TABLES, type Filters, type Table } from "./filters";
import { against, missingDays, statusOf, type DayRows, type Job, type Runs, type Status } from "./health";

/** `query`, with `allow` asked before every single question. It throws when the answer is no, and nothing is read. Whom it lets in has two answers at a time. */
export const guarded =
  (allow: () => Promise<{ id: string } | void>, query: Query): Query =>
  async (sql, params) => {
    const user = await allow();
    return user ? inTurn(user.id, () => query(sql, params)) : query(sql, params);
  };

/** The table a source fills. Later parts of the schema may not be there yet, which is no error. */
const SOURCES: { job: Job; name: string; table: string }[] = [
  { job: "events", name: "Events", table: "events" },
  { job: "prices", name: "Prices", table: "prices" },
  { job: "options", name: "Options", table: "option_snapshots" },
  { job: "results", name: "Results", table: "lock_results" },
];

export const NOTHING = "Nothing is stored yet";

/** Rows per New York day, newest first. Filings copied from the old database would hide what a day brings now. */
const DAYS: Record<Job, string> = {
  events: `select (accepted_at at time zone 'America/New_York')::date::text as day, count(*)::int as rows from falcon.events
    where origin = 'live' and accepted_at > now() - interval '35 days' group by 1 order by 1 desc limit 21`,
  prices: `select date::text as day, count(*)::int as rows from falcon.prices where date > (select max(date) from falcon.prices) - 35 group by 1 order by 1 desc limit 21`,
  options: `select session::text as day, count(*)::int as rows from falcon.option_snapshots where session > (select max(session) from falcon.option_snapshots) - 35 group by 1 order by 1 desc limit 21`,
  results: `select (measured_at at time zone 'America/New_York')::date::text as day, count(*)::int as rows from falcon.lock_results where measured_at > now() - interval '35 days' group by 1 order by 1 desc limit 21`,
};

const RUNS = `
  with good as (select job, max(ended_at) as at, min(due_for)::text as first, max(id) as id,
      array_agg(distinct due_for::text) filter (where due_for > current_date - 10 and (job <> 'events' or rows_saved > 0)) as days
    from falcon.runs where status = 'ok' group by job),
  bad as (select r.job, count(*)::int as n, (array_agg(r.error order by r.id desc))[1] as error
    from falcon.runs r left join good g using (job) where r.status = 'failed' and r.id > coalesce(g.id, 0) group by r.job)
  select job, good.at, good.first, good.days, coalesce(bad.n, 0) as failed, bad.error from good full join bad using (job)`;

export type Source = { name: string; table: string; status: Status; lastOk: Date | null; latest: DayRows | null; normal: number | null; note: string };
export type Health = { sources: Source[]; tables: Set<string>; spent: number; limit: number };

export async function readHealth(query: Query, now: Date): Promise<Health> {
  const names = ["companies", ...SOURCES.map((s) => s.table), "locks"];
  const there = await query<{ name: string; there: boolean }>(`select name, to_regclass('falcon.' || name) is not null as there from unnest($1::text[]) as name`, [names]);
  const tables = new Set(there.filter((t) => t.there).map((t) => t.name));
  if (!tables.has("companies")) throw new Error("the falcon schema is not there");
  const [runs, [month], [copy]] = await Promise.all([
    query<{ job: string; at: Date | null; first: string | null; days: string[] | null; failed: number; error: string | null }>(RUNS),
    query<{ spent: number; cap: number }>(`select spent_usd::float8 as spent, limit_usd::float8 as cap from falcon.databento_month()`),
    query<{ day: string | null }>(`select max(ended_at at time zone 'America/New_York')::date::text as day from falcon.runs where job = 'import' and status = 'ok' and note like '%price table%'`),
  ]);

  const sources = await Promise.all(
    SOURCES.map(async ({ job, name, table }): Promise<Source> => {
      if (!tables.has(table)) return { name, table, status: "Not running yet", lastOk: null, latest: null, normal: null, note: NOTHING };
      const run = runs.find((r) => r.job === job);
      const known: Runs = { lastOk: run?.at ?? null, firstDay: run?.first ?? null, days: run?.days ?? [], failed: run?.failed ?? 0, error: run?.error ?? null };
      const days = await query<DayRows>(DAYS[job]);
      const status = statusOf(job, known, now);
      const [missing, ...more] = missingDays(job, known, now);
      let note = "";
      if (known.failed > 0) note = `Last run failed: ${known.error ?? "no reason given"}`;
      else if (missing) note = `${job === "results" ? "Not measured" : "Nothing saved"} for ${fullDate(missing)}${more.length ? ` and ${more.length} more` : ""}`;
      else if (status === "Not running yet") note = days.length === 0 ? NOTHING : job === "prices" && copy?.day ? `Copied on ${fullDate(copy.day)}` : "";
      return { name, table, status, lastOk: known.lastOk, ...against(days), note };
    }),
  );
  return { sources, tables, spent: month.spent, limit: month.cap };
}

/** The tab to open: the first one whose source has rows. */
export const firstWithData = (health: Health): Table => TABLES.find((t) => health.sources.some((s) => s.table === t && s.latest)) ?? "events";

/** A ticker as the tables have it. Class shares are stored with a dash: BRK-B. */
export const symbolOf = (text: string) => text.toUpperCase().replace(/[./]/g, "-");
/** For `like`: what somebody typed, with nothing in it that stands for other characters. */
const literally = (text: string) => text.replace(/[\\%_]/g, "\\$&");

export type CompanyRow = { cik: string; ticker: string; name: string; sector: string | null };
const COMPANY = "select cik::text as cik, ticker, name, sector from falcon.companies";

/** The company that has this ticker, or another paper with this symbol. */
export const companyOf = async (query: Query, text: string): Promise<CompanyRow | null> =>
  (await query<CompanyRow>(`${COMPANY} where ticker = $1 or $1 = any(symbols) order by ticker = $1 desc, cik limit 1`, [symbolOf(text)]))[0] ?? null;

/** The first few companies for what somebody has typed so far: that ticker, tickers that begin with it, then names, first those with a word that begins with it. */
export const searchCompanies = (query: Query, text: string, limit: number): Promise<CompanyRow[]> =>
  query<CompanyRow>(
    `${COMPANY} where not is_benchmark and ($1 = any(symbols) or ticker like $2 or name ilike $3)
      order by case when ticker = $1 then 0 when $1 = any(symbols) then 1 when ticker like $2 then 2 when name ilike $4 then 3 when name ilike $5 then 4 else 5 end, length(ticker), ticker limit $6`,
    [symbolOf(text), `${literally(symbolOf(text))}%`, `%${literally(text)}%`, `${literally(text)}%`, `% ${literally(text)}%`, limit],
  );

/** The companies a search means: those with the words in their name. For a ticker it is that one, and names that begin with it: GE is also GE Vernova. */
async function companies(query: Query, q: string): Promise<string[]> {
  const words = literally(q);
  const exact = await query<{ cik: string }>(`select cik::text as cik from falcon.companies where ticker = $1 or $1 = any(symbols)`, [symbolOf(q)]);
  const named = await query<{ cik: string }>(`select cik::text as cik from falcon.companies where name ilike $1`, [exact.length > 0 ? `${words} %` : `%${words}%`]);
  return [...new Set([...exact, ...named].map((r) => r.cik))];
}

export type EventRow = { accession: string; accepted_at: Date; ticker: string; company: string; type: string; strength: string; text: string; happened_on: string | null; seen_at: Date | null; url: string };
export type PriceRow = { cik: string; date: string; ticker: string | null; company: string; open: number; high: number; low: number; close: number; volume: number; split_ratio: number | null; split_detail: string | null };
export type LockRow = {
  seq: string; locked_at: Date; kind: string; ticker: string | null; company: string | null; hash: string;
  report_date: string | null; forecast: number | null; lo80: number | null; hi80: number | null; status: string | null; realized: number | null;
};
export type Rows = { more: boolean } & ({ table: "events"; rows: EventRow[] } | { table: "prices"; rows: PriceRow[] } | { table: "locks"; rows: LockRow[] });

type Put = (value: unknown) => string;
/** The start of a New York day, or with " + 1" of the one after it. */
export const midnight = (put: Put, day: string, more = "") => `(${put(day)}::date${more})::timestamp at time zone 'America/New_York'`;
/** The events, called `t`, of the companies that a search means. Not every filing's company is in the list. */
export const eventsOf = async (query: Query, q: string, put: Put) =>
  `(t.cik = any(${put(await companies(query, q))}::bigint[]) or (t.cik is null and (t.ticker = ${put(q.toUpperCase())} or strpos(lower(t.company), ${put(q.toLowerCase())}) > 0)))`;

const NUMBER = (field: string, from = "l") => `case when jsonb_typeof(${from}.payload->'${field}') = 'number' then (${from}.payload->>'${field}')::float8 end`;

/** Per table: what to select, the column a company, a day and a type are found by, and the order. */
const BROWSE = {
  events: {
    select: `select t.accession, t.accepted_at, t.ticker, t.company, t.type, t.strength, coalesce(t.evidence, t.reason) as text, t.happened_on::text as happened_on, t.seen_at, t.url from falcon.events t`,
    time: "t.accepted_at", type: "t.type = ", order: "t.accepted_at desc, t.accession",
  },
  prices: {
    select: `select t.cik::text as cik, t.date::text as date, c.ticker, c.name as company, t.open, t.high, t.low, t.close, t.volume::float8 as volume, t.split_ratio, t.split_detail
      from falcon.prices t join falcon.companies c on c.cik = t.cik`,
    time: null, type: null, order: "t.date desc, c.ticker, t.cik",
  },
  locks: {
    select: `select t.seq::text as seq, t.locked_at, t.kind, t.ticker, c.name as company, t.hash, t.payload->>'report_date' as report_date,
      ${NUMBER("forecast", "t")} as forecast, ${NUMBER("lo80", "t")} as lo80, ${NUMBER("hi80", "t")} as hi80, r.status, ${NUMBER("realized_raw", "r")} as realized
      from falcon.locks t left join falcon.companies c on c.cik = t.cik left join falcon.lock_results r on r.lock_seq = t.seq`,
    time: "t.locked_at", type: "t.kind = ", order: "t.seq desc",
  },
} as const;

/** One page of a table, newest first. One row more than is shown says whether there is a next page. */
export async function browse(query: Query, f: Filters): Promise<Rows> {
  const { select, time, type, order } = BROWSE[f.table];
  const params: unknown[] = [];
  const put = (value: unknown) => `$${params.push(value)}`;
  const where: string[] = [];
  if (f.q) where.push(f.table === "events" ? await eventsOf(query, f.q, put) : `t.cik = any(${put(await companies(query, f.q))}::bigint[])`);
  if (f.from) where.push(time ? `${time} >= ${midnight(put, f.from)}` : `t.date >= ${put(f.from)}`);
  if (f.to) where.push(time ? `${time} < ${midnight(put, f.to, " + 1")}` : `t.date <= ${put(f.to)}`);
  if (f.type) where.push(type ? type + put(f.type) : "t.split_ratio is not null");
  const rows = await query(`${select}${where.length ? ` where ${where.join(" and ")}` : ""} order by ${order} limit ${PAGE_ROWS + 1} offset ${(f.page - 1) * PAGE_ROWS}`, params);
  return { table: f.table, rows: rows.slice(0, PAGE_ROWS), more: rows.length > PAGE_ROWS && f.page < LAST_PAGE } as Rows;
}

/** The types of filings there are, the most frequent first. */
export const eventTypes = async (query: Query): Promise<string[]> => (await query<{ type: string }>(`select type from falcon.events group by type order by count(*) desc, type`)).map((r) => r.type);

export type Chain = { checked: number; brokenAt: number | null; hash: string | null };

/** Recomputes every lock's hash. */
export async function readChain(query: Query): Promise<Chain> {
  const [v] = await query<{ checked: number; broken: number | null; hash: string | null }>(`select checked::float8 as checked, broken_at::float8 as broken, last_hash as hash from falcon.verify_locks()`);
  return { checked: v.checked, brokenAt: v.broken, hash: v.hash };
}

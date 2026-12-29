/**
 * The questions about events to the database. The connection comes from the caller: a page gives one that asks who it is
 * before every question (`guarded` in data/read.ts), a test its own. Only the columns named here ever leave the table.
 */
import type { Query } from "@/lib/falcon/db";
import { LAST_PAGE, PAGE_ROWS } from "../data/filters";
import { eventsOf, midnight } from "../data/read";
import { strengthsOf, type EventFilters } from "./filters";
import type { EventGroup, FiledEvent } from "./types";

type Row = Omit<FiledEvent, "happenedOn" | "acceptedAt" | "seenAt"> & { day: string; who: string; happened_on: string | null; accepted_at: Date; seen_at: Date | null };

const COLUMNS = `e.accession, e.cik::text as cik, e.ticker, e.company, e.form, e.items, e.type, e.strength, e.evidence, e.url,
  e.happened_on::text as happened_on, e.accepted_at, e.seen_at`;

const DAY = "(t.accepted_at at time zone 'America/New_York')::date";

/** The conditions for the events called `t`, or for all when there are none. `mine`: the companies that "Mine" stands for, by SEC's numbers. */
async function matching(query: Query, f: EventFilters, mine: string[], put: (value: unknown) => string): Promise<string> {
  const where = [`t.strength = any(${put(strengthsOf(f))}::text[])`];
  if (f.q) where.push(await eventsOf(query, f.q, put));
  if (f.from) where.push(`t.accepted_at >= ${midnight(put, f.from)}`);
  if (f.to) where.push(`t.accepted_at < ${midnight(put, f.to, " + 1")}`);
  if (f.type) where.push(`t.type = ${put(f.type)}`);
  if (f.mine) where.push(`t.cik = any(${put(mine)}::bigint[])`);
  return where.join(" and ");
}

/** One page of groups, newest day first. One group more than is shown says whether there is a next page. */
async function pageOf(query: Query, where: string, params: unknown[], page: number): Promise<{ groups: EventGroup[]; more: boolean }> {
  const rows = await query<Row>(
    `with t as (select t.accession, t.accepted_at, t.type, ${DAY} as day, coalesce(t.cik::text, t.ticker) as who from falcon.events t where ${where}),
      page as (select day, who, type, max(accepted_at) as newest from t group by day, who, type order by day desc, newest desc, who, type limit ${PAGE_ROWS + 1} offset ${(page - 1) * PAGE_ROWS})
    select page.day::text as day, page.who, ${COLUMNS} from page join t using (day, who, type) join falcon.events e on e.accession = t.accession
    order by page.day desc, page.newest desc, page.who, page.type, e.accepted_at desc, e.accession`,
    params,
  );
  const groups: EventGroup[] = [];
  for (const { day, who, happened_on, accepted_at, seen_at, ...e } of rows) {
    const key = `${day} ${who} ${e.type}`;
    if (groups.at(-1)?.key !== key) groups.push({ key, day, events: [] });
    groups.at(-1)!.events.push({ ...e, happenedOn: happened_on, acceptedAt: accepted_at.toISOString(), seenAt: seen_at?.toISOString() ?? null });
  }
  return { groups: groups.slice(0, PAGE_ROWS), more: groups.length > PAGE_ROWS && page < LAST_PAGE };
}

export async function readEvents(query: Query, f: EventFilters, mine: string[] = []) {
  const params: unknown[] = [];
  return pageOf(query, await matching(query, f, mine, (value) => `$${params.push(value)}`), params, f.page);
}

/** Everything of one company, by SEC's number, also what the rules could not place. */
export const readCompanyEvents = (query: Query, cik: string, page: number) => pageOf(query, "t.cik = $1", [cik], page);

/** Where the table stands: the moment its newest row was written, to the microsecond, or null when it is empty. */
export const readMark = async (query: Query): Promise<string | null> => (await query<{ mark: string | null }>("select max(created_at)::text as mark from falcon.events"))[0].mark;

/** A mark as `readMark` gives it. Anything else is refused before the database sees it. */
export const isMark = (text: string) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:\d\d)?$/.test(text);

/** How many events that match have been written since. The page number does not count. */
export async function countNew(query: Query, f: EventFilters, mark: string, mine: string[] = []): Promise<number> {
  const params: unknown[] = [];
  const put = (value: unknown) => `$${params.push(value)}`;
  const where = await matching(query, f, mine, put);
  return (await query<{ n: number }>(`select count(*)::int as n from falcon.events t where ${where} and t.created_at > ${put(mark)}::timestamptz`, params))[0].n;
}

/** The first New York day whose filings Falcon read as they came. Before it there are only earnings releases. */
export const collectedSince = async (query: Query): Promise<string | null> =>
  (await query<{ day: string | null }>("select min(accepted_at at time zone 'America/New_York')::date::text as day from falcon.events where origin = 'live'"))[0].day;

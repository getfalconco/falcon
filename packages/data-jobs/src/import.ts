/**
 * One-time work: the price history from the old site's tables, and the purchase of what they do not have.
 *
 * The old tables are in the same database, so the copy runs inside it: nothing is downloaded, and the old tables are
 * only read. Running it again adds only days that are new there.
 */

import { DatabentoClient, collectFilings, collectPrices, detectRelistings, type PriceRow } from "@falcon/collectors";
import { addDays, newYork, sessions } from "./calendar.ts";
import { dashed, listedCompanies, saveCompanies, type CikMap, type Company, type CompanyRow } from "./companies.ts";
import type { Db, Query } from "./db.ts";
import { diskSize, inMb, peak, PLAN_SHARE, readDisk, used, waitForRoom, type Disk } from "./disk.ts";
import { paidRun, type Deps } from "./jobs.ts";
import { PRICES_START, buyHistory, listingsOf, markSplits, savePrices, saveSplits } from "./prices.ts";
import { withRun, type RunCounts } from "./runs.ts";

/** SEC's company list (one request). */
export async function companyList(log: (line: string) => void): Promise<CikMap> {
  return (await collectFilings({ live: false, indexDays: 0, log })).ciks;
}

export type Gap = { ticker: string; kind: "no prices" | "starts late" | "ends early" | "missing day"; from: string; to: string };
export type CopyReport = {
  rowsRead: number; rowsKept: number; otherHolders: number; from: string; to: string; splits: number;
  companies: number; withPrices: number; withoutPrices: string[]; lateStarters: Array<{ ticker: string; from: string }>; endEarly: Array<{ ticker: string; last: string }>;
  missingInside: number; sessions: number; thinSessions: string[]; gaps: Gap[];
};

/** The companies and, for a ticker another company had before, the first day that counts. $1 is `wanted()`. */
const WANTED = `with c as materialized (select * from jsonb_to_recordset($1::jsonb) as x(cik bigint, ticker text, since date))`;

async function wanted(q: Query, list: readonly CompanyRow[]): Promise<{ json: string; since: Map<string, string> }> {
  const since = new Map((await q(`select ticker, listed_from::text as d from public.prices_listings where status = 'cut'`)).map((r) => [dashed(r.ticker), r.d as string]));
  return { json: JSON.stringify(list.map((c) => ({ cik: c.cik, ticker: c.ticker, since: since.get(c.ticker) ?? null }))), since };
}

/** The old table's first day. Prices are only asked for from PRICES_START on. */
const ALL = "2000-01-01";

/** What a copy would bring. Reads the old tables only, and in small steps: a large sort would itself fill the disk. */
export async function lookAtOld(q: Query, list: readonly CompanyRow[], from = ALL): Promise<CopyReport> {
  const { json } = await wanted(q, list);
  const all = (await q(`select count(*)::int as n, max(date)::text as b from public.prices_daily where date >= $1`, [from]))[0]!;
  const spans = await q(`${WANTED} select ticker, min(p.date)::text as a, max(p.date)::text as b, count(*)::int as n from public.prices_daily p join c using (ticker) where p.date >= $2 and (c.since is null or p.date >= c.since) group by 1 order by 1`, [json, from]);
  const days = await q(`${WANTED} select p.date::text as d, count(*)::int as n from public.prices_daily p join c using (ticker) where p.date >= $2 and (c.since is null or p.date >= c.since) group by 1 order by 1`, [json, from]);
  const matched = (await q(`${WANTED} select count(*)::int as n from public.prices_daily p join c using (ticker) where p.date >= $2`, [json, from]))[0]!.n as number;
  const splits = (await q(`${WANTED} select count(*)::int as n from public.prices_splits s join c using (ticker) join public.prices_daily p on p.ticker = s.ticker and p.date = s.date where p.date >= $2 and s.ratio > 0 and s.ratio <> 1 and (c.since is null or s.date >= c.since)`, [json, from]))[0]!.n as number;

  const first = from > PRICES_START ? from : PRICES_START;
  const open = all.b ? sessions(first, all.b) : [];
  const start = open[0] ?? first;
  const at = new Map(open.map((d, i) => [d, i]));
  const kept = days.reduce((n, d) => n + d.n, 0);
  const perDay = new Map(days.map((d) => [d.d as string, d.n as number]));
  const usual = [...perDay.values()].sort((x, y) => x - y)[Math.floor(perDay.size / 2)] ?? 0;
  const span = new Map(spans.map((s) => [s.ticker as string, s]));
  // Day by day only for the companies that lack one.
  const holes = spans.filter((s) => s.a < start || (at.get(s.b) ?? 0) - (at.get(s.a) ?? 0) + 1 > s.n);
  const missing: Array<{ ticker: string; day: string }> = [];
  for (let i = 0; i < holes.length; i += 200) {
    missing.push(...((await q(
      `select s.ticker, d.day::text as day from jsonb_to_recordset($1::jsonb) as s(ticker text, a date, b date) join unnest($2::date[]) as d(day) on d.day > s.a and d.day < s.b
       where not exists (select 1 from public.prices_daily p where p.ticker = s.ticker and p.date = d.day) order by 1, 2`,
      [JSON.stringify(holes.slice(i, i + 200)), open],
    )) as Array<{ ticker: string; day: string }>));
  }
  const withoutPrices = list.map((c) => c.ticker).filter((t) => !span.has(t));
  const lateStarters = spans.filter((s) => s.a > start).map((s) => ({ ticker: s.ticker as string, from: s.a as string }));
  const endEarly = spans.filter((s) => s.b < all.b).map((s) => ({ ticker: s.ticker as string, last: s.b as string }));
  return {
    rowsRead: all.n, rowsKept: kept, otherHolders: matched - kept, from: days[0]?.d ?? "", to: all.b ?? "", splits,
    companies: list.length, withPrices: span.size, withoutPrices, lateStarters, endEarly,
    missingInside: missing.length, sessions: open.length, thinSessions: open.filter((d) => (perDay.get(d) ?? 0) < 0.8 * usual),
    gaps: [
      ...withoutPrices.map((ticker): Gap => ({ ticker, kind: "no prices", from: start, to: all.b })),
      ...lateStarters.map((l): Gap => ({ ticker: l.ticker, kind: "starts late", from: start, to: addDays(l.from, -1) })),
      ...endEarly.map((l): Gap => ({ ticker: l.ticker, kind: "ends early", from: addDays(l.last, 1), to: all.b })),
      ...missing.map((m): Gap => ({ ticker: m.ticker, kind: "missing day", from: m.day, to: m.day })),
    ],
  };
}

export function describe(r: CopyReport, log: (line: string) => void): void {
  log(`Old table: ${r.rowsRead} rows. ${r.rowsKept} belong to today's ${r.companies} companies, ${r.from} to ${r.to}; ${r.otherHolders} more are an earlier holder's of the same ticker and stay out`);
  log(`Companies with prices: ${r.withPrices}; without any: ${r.withoutPrices.length}; first price later than the rest: ${r.lateStarters.length}; last price before ${r.to}: ${r.endEarly.length}`);
  log(`Sessions: ${r.sessions}, ${r.thinSessions.length} of them with under 80% of the usual companies${r.thinSessions.length ? ` (${r.thinSessions.slice(0, 8).join(", ")})` : ""}; company days without a price between a company's first and last: ${r.missingInside}`);
  log(`Prices are as printed, not adjusted; splits marked on their day: ${r.splits}`);
}

/** What one row takes in the table with its indexes, and in the log while it is written. Measured on 2.9 million rows, with room to spare. */
const ROW_BYTES = 145;
const WAL_BYTES = 350;
/** Companies per step: about 100,000 rows. */
const STEP = 200;

/** How the disk would stand at its fullest. */
export function plan(d: Disk, rows: number, size: number, log: (line: string) => void): boolean {
  const top = peak(d, rows * ROW_BYTES, rows * WAL_BYTES);
  log(`Disk: ${inMb(used(d))} of ${inMb(size)} in use (log ${inMb(d.wal)}). ${rows} new rows add ${inMb(rows * ROW_BYTES)} for good and write ${inMb(rows * WAL_BYTES)} of log; at the fullest ${inMb(top)}, ${Math.round((100 * top) / size)}%`);
  if (top <= PLAN_SHARE * size) return true;
  log(`Too tight: at most ${100 * PLAN_SHARE}% may be used, which takes a disk of ${(top / PLAN_SHARE / 1024 ** 3).toFixed(1)} GB`);
  return false;
}

/** The dry run: a transaction that cannot write. With a disk size it also says whether the copy fits. */
export async function dryRun(db: Db, list: readonly CompanyRow[], log: (line: string) => void, o: { from?: string; diskGb?: string } = {}): Promise<CopyReport> {
  const report = await db.tx(async (q) => {
    await q(`set transaction read only`);
    return lookAtOld(q, list, o.from);
  });
  describe(report, log);
  if (o.diskGb) {
    const d = await readDisk(db.query);
    plan(d, report.rowsKept, diskSize(o.diskGb, d), log);
  }
  return report;
}

export type CopyOptions = { diskGb: string | undefined; from?: string; pauseMs?: number; sleep?: (ms: number) => Promise<void>; log: (line: string) => void };

/**
 * Copies the old price history into falcon.prices, a few companies at a time. Refuses to start when the disk would get
 * too full, and stops between two steps when it does. Run again, it goes on where it stopped.
 */
export async function copyPrices(db: Db, list: readonly CompanyRow[], o: CopyOptions): Promise<number> {
  const { log, from = ALL } = o;
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const before = await readDisk(db.query);
  const size = diskSize(o.diskGb, before);
  const { json, since } = await wanted(db.query, list);
  const inOld = (await db.query(`${WANTED} select count(*)::int as n from public.prices_daily p join c using (ticker) where p.date >= $2 and (c.since is null or p.date >= c.since)`, [json, from]))[0]!.n as number;
  const stored = (await db.query(`select count(*)::int as n from falcon.prices where date >= $1`, [from]))[0]!.n as number;
  if (!plan(before, Math.max(0, inOld - stored), size, log)) throw new Error("nothing was copied: the disk is too small for it");

  let saved = 0;
  let started = false;
  const ok = await withRun(db, "import", null, async ({ counts }) => {
    started = true;
    await saveCompanies(db, list, newYork(Date.now()).date);
    // The first day that counts, unless the company list says something newer.
    for (const [ticker, day] of since) await db.query(`update falcon.companies set ticker_history = jsonb_set(ticker_history, '{-1,from}', to_jsonb($2::text)) where ticker = $1 and coalesce(ticker_history->-1->>'from', '') < $2`, [ticker, day]);
    // By company, so the main index is filled in order: a third smaller, and a company's days lie together.
    const all = (JSON.parse(json) as Array<{ cik: number }>).sort((x, y) => x.cik - y.cik);
    for (let i = 0; i < all.length; i += STEP) {
      const part = JSON.stringify(all.slice(i, i + STEP));
      const rows = STEP * 624;
      if (!(await waitForRoom(db.query, size, rows * (ROW_BYTES + WAL_BYTES), sleep, log))) throw new Error(`stopped before the disk got too full, ${saved} rows are saved; run it again when there is room`);
      const got = (await db.query(
        `${WANTED}, added as (insert into falcon.prices (cik, date, open, high, low, close, volume, split_ratio, split_detail)
           select c.cik, p.date, p.open, p.high, p.low, p.close, p.volume, s.ratio, s.detail from c join public.prices_daily p on p.ticker = c.ticker
           left join public.prices_splits s on s.ticker = p.ticker and s.date = p.date and s.ratio > 0 and s.ratio <> 1
           where p.date >= $2 and (c.since is null or p.date >= c.since)
           order by c.cik, p.date on conflict do nothing returning 1)
         select count(*)::int as n from added`,
        [part, from],
      ))[0]!.n as number;
      saved += got;
      counts.rowsSaved = saved;
      if (!got) continue;
      log(`companies ${i + 1} to ${Math.min(i + STEP, all.length)} of ${all.length}: ${got} rows`);
      await sleep(o.pauseMs ?? 5_000);
    }
    await db.query(`analyze falcon.prices`);
    counts.rowsIn = inOld;
    counts.note = from === ALL ? WHOLE : `copied from the old price table, only from ${from} on`;
  }, log);
  if (!started) throw new Error("another copy is marked as running; if it is not, close that row in falcon.runs first");
  if (!ok) throw new Error("the copy did not finish");
  return saved;
}

/** The note of a complete copy. Until there is one, a company without prices may simply not be copied yet, so nothing is bought. */
const WHOLE = "copied from the old price table, all of it";
async function needCopy(db: Db): Promise<void> {
  if (!(await db.query(`select 1 from falcon.runs where job = 'import' and status = 'ok' and note = $1 limit 1`, [WHOLE])).length) throw new Error("copy the old prices first, all of them: nothing is bought before that");
}

/** What Databento asks for the gaps (free price questions, nothing bought). */
export async function priceGaps(client: DatabentoClient, r: CopyReport, log: (line: string) => void): Promise<{ none: number; late: number }> {
  const none = await buyHistory(null, client, r.withoutPrices.map((ticker) => ({ cik: 0, ticker, from: null })), PRICES_START, r.to, true, () => undefined);
  if (none.stopped) throw new Error(none.stopped);
  log(`${r.withoutPrices.length} companies without any price, ${PRICES_START} to ${r.to}: $${none.pricedUsd.toFixed(4)}`);
  const groups = new Map<string, string[]>();
  for (const l of r.lateStarters) groups.set(l.from, [...(groups.get(l.from) ?? []), l.ticker]);
  let late = 0;
  for (const [from, tickers] of groups) {
    const ask = { dataset: "EQUS.SUMMARY", schema: "ohlcv-1d", symbols: tickers.map((t) => t.replace(/-/g, ".")), start: PRICES_START, end: from };
    // HTTP 422: the ticker did not exist before that day, so there is nothing to buy.
    late += await client.getCost(ask).catch((err: Error) => (/could be resolved/.test(err.message) ? 0 : Promise.reject(err)));
  }
  log(`Before the first price of ${r.lateStarters.length} companies that start late: $${late.toFixed(4)}`);
  return { none: none.pricedUsd, late };
}

/**
 * Buys the full history of `symbols`, which must be companies without any price. Without --max-usd it names the
 * companies and says what they cost, all of them when no symbols are given. It never buys what nobody named.
 */
export async function backfill(d: Deps, maxUsd: number, symbols: readonly string[] = []): Promise<void> {
  if (!Number.isFinite(maxUsd) || maxUsd < 0) throw new Error("--max-usd must be a dollar amount");
  if (maxUsd > 0 && !symbols.length) throw new Error("--symbols is needed to buy: name the companies, a run without --max-usd lists them");
  await needCopy(d.db);
  const have = new Set((await d.db.query(`select c.cik::float8 as cik from falcon.companies c where exists (select 1 from falcon.prices p where p.cik = c.cik)`)).map((r) => r.cik as number));
  const without = (await listedCompanies(d.db)).filter((c) => !have.has(c.cik));
  const wanted = new Set(symbols.map(dashed));
  const strange = [...wanted].filter((t) => !without.some((c) => c.ticker === t));
  if (strange.length) throw new Error(`nothing was bought: not a listed company, or it has prices already: ${strange.join(", ")}`);
  const todo = wanted.size ? without.filter((c) => wanted.has(c.ticker)) : without;
  // The same last day as the rest of the table, so no session is left with these companies alone.
  const to = (await d.db.query(`select max(date)::text as d from falcon.prices`))[0]!.d as string;
  if (!todo.length) return d.log("backfill: every company has prices");
  const names = new Map((await d.db.query(`select cik::float8 as cik, name from falcon.companies where cik = any($1::bigint[])`, [todo.map((c) => c.cik)])).map((r) => [r.cik as number, r.name as string]));
  for (const c of todo) d.log(`  ${c.ticker}  ${names.get(c.cik)}`);
  if (maxUsd === 0) {
    const s = await buyHistory(null, new DatabentoClient({ apiKey: d.databentoKey, http: d.http, sleep: d.sleep }), todo, PRICES_START, to, true, d.log);
    return d.log(`backfill: ${todo.length} companies would cost $${s.pricedUsd.toFixed(4)}; to buy, add --max-usd and --symbols with the ones you want`);
  }
  const ok = await paidRun(d, "backfill", null, maxUsd, async (client, counts) => {
    const s = await buyHistory(d.db, client, todo, PRICES_START, to, false, d.log);
    counts.rowsIn = s.rows;
    counts.rowsSaved = s.saved;
    counts.note = s.line.slice(0, 600);
    if (s.stopped) throw new Error(s.stopped);
  });
  if (!ok) throw new Error("the backfill did not finish; run it again, saved files are not bought twice");
}

/** Longer than there are sessions: a history in one request. In quarters, one without any of the tickers is refused whole. */
const IN_ONE = 100_000;

/**
 * The days before the first price of every company whose first one is on `from` or later. The daily job buys only the day
 * itself, so a company it hears of later starts there, however long it has traded; `backfill` is for those without any
 * price. Without --max-usd it names them and says what the days cost.
 *
 * Days from before a month without a trade are left out, also where the price fits: a blank-check company often has the
 * ticker of an older one, and both cost ten dollars. The ticker then counts from the first day after it.
 */
export async function fillHistory(d: Deps, from: string | undefined, maxUsd: number, diskGb?: string): Promise<void> {
  if (!Number.isFinite(maxUsd) || maxUsd < 0) throw new Error("--max-usd must be a dollar amount");
  if (!from || !/^\d{4}-\d\d-\d\d$/.test(from) || from <= PRICES_START) throw new Error(`--from is needed: a day after ${PRICES_START}`);
  await needCopy(d.db);
  type Late = Company & { name: string; first: string; open: number; high: number; low: number; close: number };
  const late = (await d.db.query(
    `select c.cik::float8 as cik, c.ticker, c.name, c.ticker_history->-1->>'from' as "from", p.date::text as first, p.open, p.high, p.low, p.close
     from falcon.companies c cross join lateral (select * from falcon.prices p where p.cik = c.cik order by p.date limit 1) p
     where c.ticker is not null and p.date >= $1 and coalesce(c.ticker_history->-1->>'from', '') < p.date::text order by p.date, c.ticker`,
    [from],
  )) as Late[];
  if (!late.length) return d.log(`fill-history: no company has its first price on ${from} or later`);
  const groups = [...new Set(late.map((c) => c.first))].map((first) => ({ first, companies: late.filter((c) => c.first === first) }));
  const ask = (client: DatabentoClient, g: (typeof groups)[number], dryRun: boolean, onRows?: (rows: PriceRow[]) => void) =>
    collectPrices({ client, mode: "backfill", tickers: g.companies.map((c) => c.ticker), listings: listingsOf(g.companies), from: PRICES_START, to: addDays(g.first, -1), chunkSessions: IN_ONE, dryRun, onRows });
  /** HTTP 422: none of them had a ticker before that day, so there is nothing to buy. */
  const priced = (client: DatabentoClient, g: (typeof groups)[number]) => ask(client, g, true).catch((err: Error) => (/could be resolved/.test(err.message) ? null : Promise.reject(err)));

  if (maxUsd === 0) {
    const client = new DatabentoClient({ apiKey: d.databentoKey, http: d.http, sleep: d.sleep });
    let usd = 0;
    for (const g of groups) {
      const s = await priced(client, g);
      if (s?.stopped) throw new Error(s.stopped);
      usd += s?.pricedUsd ?? 0;
      for (const c of g.companies) d.log(`  ${c.ticker}  ${c.name}  first price ${c.first}`);
      d.log(`before ${g.first}: ${g.companies.length} companies, ${s ? `$${s.pricedUsd.toFixed(4)}` : "nothing older"}`);
    }
    return d.log(`fill-history: the days before the first price of ${late.length} companies would cost $${usd.toFixed(4)}; to buy, add --max-usd and --disk-gb`);
  }
  const disk = await readDisk(d.db.query);
  const most = groups.reduce((n, g) => n + g.companies.length * sessions(PRICES_START, addDays(g.first, -1)).length, 0);
  if (!plan(disk, most, diskSize(diskGb, disk), d.log)) throw new Error("nothing was bought: the disk is too small for it");
  const ok = await paidRun(d, "backfill", null, maxUsd, async (client, counts) => {
    for (const g of groups) {
      if (!(await priced(client, g))) continue;
      const bars = new Map<string, PriceRow[]>(g.companies.map((c) => [c.ticker, []]));
      const s = await ask(client, g, false, (rows) => rows.forEach((r) => bars.get(r.ticker)?.push(r)));
      if (s.stopped) throw new Error(s.stopped);
      const rows: PriceRow[] = [];
      for (const c of g.companies) {
        const own = bars.get(c.ticker)!.sort((a, b) => a.date.localeCompare(b.date));
        const restart = detectRelistings(c.ticker, [...own, { ...c, date: c.first, volume: 0 }]).at(-1);
        if (restart) {
          d.log(`fill-history: ${c.ticker} counts from ${restart.listedFrom} on: ${restart.detail}`);
          await d.db.query(`update falcon.companies set ticker_history = jsonb_set(ticker_history, '{-1,from}', to_jsonb($2::text)), updated_at = now() where cik = $1`, [c.cik, restart.listedFrom]);
        }
        for (const r of own) if (!restart || r.date >= restart.listedFrom) rows.push(r);
      }
      const cikOf = new Map(g.companies.map((c) => [c.ticker, c.cik]));
      counts.rowsIn += s.rows;
      counts.rowsSaved += await savePrices(d.db, rows, cikOf);
      await saveSplits(d.db, s.splits, cikOf);
      // Where the bought days meet the first one that was there.
      await markSplits(d.db, g.first, d.log);
      d.log(`before ${g.first}: ${rows.length} prices of ${new Set(rows.map((r) => r.ticker)).size} companies`);
    }
    counts.note = `the days before the first price of ${late.length} companies`;
  });
  if (!ok) throw new Error("not finished; run it again, saved files are not bought twice");
}

/** For every session, the companies that have prices before and after it but none on it. */
async function missingDays(db: Db): Promise<Array<{ day: string; companies: Company[] }>> {
  const range = (await db.query(`select min(date)::text as a, max(date)::text as b from falcon.prices`))[0]!;
  const rows = await db.query(
    `with s as (select cik, min(date) as a, max(date) as b from falcon.prices group by 1)
     select d.day::text as day, c.cik::float8 as cik, c.ticker, c.ticker_history->-1->>'from' as "from"
     from s join falcon.companies c on c.cik = s.cik and c.ticker is not null join unnest($1::date[]) as d(day) on d.day > s.a and d.day < s.b
     where not exists (select 1 from falcon.prices p where p.cik = s.cik and p.date = d.day) order by 1, 3`,
    [sessions(PRICES_START, range.b)],
  );
  const out = new Map<string, Company[]>();
  for (const { day, ...c } of rows) out.set(day, [...(out.get(day) ?? []), c as Company]);
  return [...out].map(([day, companies]) => ({ day, companies }));
}

/** Asks again for the single days that are missing. A day without a trade stays missing. Without --max-usd it only prices it. */
export async function fillDays(d: Deps, maxUsd: number): Promise<void> {
  if (!Number.isFinite(maxUsd) || maxUsd < 0) throw new Error("--max-usd must be a dollar amount");
  await needCopy(d.db);
  const todo = await missingDays(d.db);
  const wanted = todo.reduce((n, t) => n + t.companies.length, 0);
  if (!wanted) return d.log("fill-days: no day is missing");
  const run = async (client: DatabentoClient, dryRun: boolean, counts: RunCounts) => {
    let usd = 0;
    for (const [i, { day, companies }] of todo.entries()) {
      const s = await buyHistory(dryRun ? null : d.db, client, companies, day, day, dryRun, () => undefined);
      if (s.stopped) throw new Error(`${day}: ${s.stopped}`);
      usd += s.pricedUsd;
      counts.rowsIn += s.rows;
      counts.rowsSaved += s.saved;
      if ((i + 1) % 100 === 0) d.log(`fill-days: ${i + 1} of ${todo.length} sessions`);
    }
    return usd;
  };
  if (maxUsd === 0) {
    const usd = await run(new DatabentoClient({ apiKey: d.databentoKey, http: d.http, sleep: d.sleep }), true, { rowsIn: 0, rowsSaved: 0 });
    return d.log(`fill-days: ${wanted} company days in ${todo.length} sessions would cost $${usd.toFixed(4)}; add --max-usd to buy`);
  }
  const ok = await paidRun(d, "backfill", null, maxUsd, async (client, counts) => {
    await run(client, false, counts);
    counts.note = `${wanted} company days asked for`;
  });
  if (!ok) throw new Error("not finished; run it again, saved files are not bought twice");
}

/** What one release takes in the table with its indexes, and in the log. Measured, with room to spare. */
const RELEASE_BYTES = 900;
const RELEASE_WAL = 1_500;

/**
 * Old item 2.02 filings of today's companies that we have a price for. The old site sorted them into kinds; only an
 * 'earnings' one counts as a past reaction, the others are days left out of a stock's ordinary days. `cik_mismatch` was
 * its mark for another company's filing.
 */
const RELEASES = `from public.historical_events h join falcon.companies c on c.ticker = replace(h.ticker, '.', '-')
  where h.filed_at >= '${PRICES_START}' and not 'cik_mismatch' = any(h.flags) and h.filed_at >= coalesce((c.ticker_history->-1->>'from')::date, '-infinity')`;

export type ReleasesReport = { found: number; stored: number; companies: number; enough: number; from: string; to: string };

/** What a copy of the releases would bring. Reads only. */
export async function lookAtReleases(q: Query): Promise<ReleasesReport> {
  return (await q(
    `with r as (select h.accession, c.cik, h.filed_at, h.event_kind ${RELEASES}), n as (select cik, count(*) filter (where event_kind = 'earnings') as n from r group by 1)
     select count(*)::int as found, (count(*) filter (where exists (select 1 from falcon.events e where e.accession = r.accession)))::int as stored, count(distinct cik)::int as companies,
       (select count(*)::int from n where n >= 4) as enough, min(filed_at)::date::text as "from", max(filed_at)::date::text as "to" from r`,
  ))[0] as ReleasesReport;
}

/**
 * Copies the old earnings releases into falcon.events, because a forecast needs four past ones and the events job starts
 * with none. They were never judged by the events rules: origin 'import', no seen time, no price or news. Again: only
 * what is new. Without `apply` nothing is written.
 */
export async function copyReleases(db: Db, o: { diskGb: string | undefined; apply: boolean; log: (line: string) => void }): Promise<number> {
  const { log } = o;
  const r = await lookAtReleases(db.query);
  log(`Old releases: ${r.found} of ${r.companies} of today's companies, ${r.from} to ${r.to}; ${r.stored} are here already; ${r.enough} companies have the four a forecast needs`);
  const d = await readDisk(db.query);
  const size = diskSize(o.diskGb, d);
  const n = r.found - r.stored;
  const top = peak(d, n * RELEASE_BYTES, n * RELEASE_WAL);
  log(`Disk: ${inMb(used(d))} of ${inMb(size)} in use; at the fullest ${inMb(top)}, ${Math.round((100 * top) / size)}%`);
  if (top > PLAN_SHARE * size) throw new Error("nothing was copied: the disk is too small for it");
  if (!o.apply) {
    log("Dry run: nothing was saved");
    return 0;
  }
  let saved = 0;
  let started = false;
  const ok = await withRun(db, "import", null, async ({ counts }) => {
    started = true;
    saved = (await db.query(
      `with added as (
         insert into falcon.events (accession, cik, origin, ticker, symbols, company, form, items, type, strength, rule, reason, url, accepted_at)
         select distinct on (h.accession) h.accession, c.cik, 'import', c.ticker, array[c.ticker], c.name, h.form, '{2.02}',
           case h.event_kind when 'earnings' then 'earnings' when 'preliminary' then 'early results' when 'operational_update' then 'operating numbers' else 'other results filing' end,
           'earnings', 'imported: item 2.02', 'Results of operations, from the old database', h.filing_url, h.filed_at
         ${RELEASES} order by h.accession, c.cik
         on conflict (accession) do nothing returning 1)
       select count(*)::int as n from added`,
    ))[0]!.n as number;
    counts.rowsIn = r.found;
    counts.rowsSaved = saved;
    counts.note = "earnings releases copied from the old database";
  }, log);
  if (!started) throw new Error("another copy is marked as running");
  if (!ok) throw new Error("the copy did not finish");
  return saved;
}

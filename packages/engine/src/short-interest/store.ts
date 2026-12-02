/**
 * public.short_interest (migration
 * apps/web/supabase/migrations/20261205_short_interest.sql): written by
 * cli/short-interest-refresh.ts, read by the website's GET
 * /api/short-interest. Also the prices_daily volume the records fall back on
 * when FINRA has none.
 */

import type { DayVolume, ShortRecord } from "./math.ts";
import { SOURCE } from "./math.ts";

/** pg.Pool or pg.Client. */
export type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export const isMissingTable = (err: unknown) => (err as { code?: string })?.code === "42P01";

/** Upserts records, 2000 a statement. */
export async function upsertRecords(db: Db, rows: readonly ShortRecord[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 2000) {
    const c = rows.slice(i, i + 2000);
    await db.query(
      `insert into public.short_interest (ticker, settlement_date, issue_name, market, shares_short, prev, avg_daily_volume, adv_source,
         days_to_cover, shares_outstanding, shares_as_of, pct_float, split_flag, revision_flag, source, fetched_at)
       select t.*, $15::text, now() from unnest($1::text[], $2::date[], $3::text[], $4::text[], $5::bigint[], $6::bigint[], $7::bigint[], $8::text[],
         $9::float8[], $10::bigint[], $11::date[], $12::float8[], $13::bool[], $14::bool[]) as t
       on conflict (ticker, settlement_date) do update set issue_name = excluded.issue_name, market = excluded.market,
         shares_short = excluded.shares_short, prev = excluded.prev, avg_daily_volume = excluded.avg_daily_volume, adv_source = excluded.adv_source,
         days_to_cover = excluded.days_to_cover, shares_outstanding = excluded.shares_outstanding, shares_as_of = excluded.shares_as_of,
         pct_float = excluded.pct_float, split_flag = excluded.split_flag, revision_flag = excluded.revision_flag,
         source = excluded.source, fetched_at = excluded.fetched_at`,
      [
        c.map((r) => r.ticker),
        c.map((r) => r.settlementDate),
        c.map((r) => r.name),
        c.map((r) => r.market),
        c.map((r) => r.sharesShort),
        c.map((r) => (r.prev === null ? null : Math.round(r.prev))),
        c.map((r) => r.adv),
        c.map((r) => r.advSource),
        c.map((r) => r.dtc),
        c.map((r) => r.sharesOutstanding),
        c.map((r) => r.sharesAsOf),
        c.map((r) => r.pct),
        c.map((r) => r.split),
        c.map((r) => r.revised),
        SOURCE,
      ],
    );
  }
}

/** Settlement dates stored, with their row counts; null when the table is missing. */
export async function storedDates(db: Db): Promise<Map<string, number> | null> {
  try {
    const res = await db.query(`select settlement_date::text as d, count(*)::int as n from public.short_interest group by 1`);
    return new Map(res.rows.map((r) => [String(r.d), Number(r.n)]));
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

const SELECT_COLUMNS = `ticker, settlement_date::text as settlement_date, issue_name, market, shares_short, prev, avg_daily_volume, adv_source, days_to_cover,
              shares_outstanding, shares_as_of::text as shares_as_of, pct_float, split_flag, revision_flag, fetched_at`;

/** A stored row as a record. Pure. */
function recordOf(r: Record<string, unknown>): ShortRecord {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    ticker: String(r.ticker),
    settlementDate: String(r.settlement_date),
    name: String(r.issue_name ?? ""),
    market: String(r.market ?? ""),
    sharesShort: Number(r.shares_short),
    prev: n(r.prev),
    adv: n(r.avg_daily_volume),
    advSource: (r.adv_source as ShortRecord["advSource"]) ?? "finra",
    dtc: n(r.days_to_cover),
    sharesOutstanding: n(r.shares_outstanding),
    sharesAsOf: r.shares_as_of ? String(r.shares_as_of) : null,
    pct: n(r.pct_float),
    split: Boolean(r.split_flag),
    revised: Boolean(r.revision_flag),
  };
}

/** One ticker's newest `limit` settlement dates, newest first; null when the table is missing. */
export async function readTickerHistory(db: Db, ticker: string, limit = 12): Promise<ShortRecord[] | null> {
  try {
    const res = await db.query(`select ${SELECT_COLUMNS} from public.short_interest where ticker = $1 order by settlement_date desc limit $2`, [ticker, limit]);
    return res.rows.map(recordOf);
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** One settlement date's rows (the latest when `date` is null); null when the table is missing. */
export async function readSettlement(db: Db, date: string | null): Promise<{ date: string; fetchedAt: string; rows: ShortRecord[] } | null> {
  try {
    const d = date ?? String((await db.query(`select max(settlement_date)::text as d from public.short_interest`)).rows[0]?.d ?? "");
    if (!d || d === "null") return { date: "", fetchedAt: "", rows: [] };
    const res = await db.query(
      `select ${SELECT_COLUMNS} from public.short_interest where settlement_date = $1::date`,
      [d],
    );
    let fetchedAt = "";
    const rows = res.rows.map((r) => {
      const f = r.fetched_at instanceof Date ? r.fetched_at.toISOString() : String(r.fetched_at ?? "");
      if (f > fetchedAt) fetchedAt = f;
      return recordOf(r);
    });
    return { date: d, fetchedAt, rows };
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/**
 * Daily volume from public.prices_daily for `tickers`, `days` calendar days
 * up to `end`, with each ticker's listing start (prices_listings status
 * 'cut'; bars before it are another security's).
 */
export async function readVolumes(db: Db, tickers: readonly string[], end: string, days = 45): Promise<Map<string, { bars: DayVolume[]; listedFrom: string | null }>> {
  const out = new Map<string, { bars: DayVolume[]; listedFrom: string | null }>();
  if (!tickers.length) return out;
  const res = await db.query(
    `select p.ticker, p.date::text as date, p.volume::float8 as volume, l.listed_from::text as listed_from
       from public.prices_daily p
       left join public.prices_listings l on l.ticker = p.ticker and l.status = 'cut'
      where p.ticker = any($1::text[]) and p.date <= $2::date and p.date > $2::date - $3::int
        and (l.listed_from is null or p.date >= l.listed_from)`,
    [tickers, end, days],
  );
  for (const r of res.rows) {
    const t = String(r.ticker);
    const e = out.get(t) ?? { bars: [], listedFrom: r.listed_from ? String(r.listed_from) : null };
    e.bars.push({ date: String(r.date), volume: Number(r.volume) });
    out.set(t, e);
  }
  return out;
}

/** Latest close per ticker over the last `days` calendar days (prices_daily, listing cutoffs applied). */
export async function readLastCloses(db: Db, days = 10): Promise<Map<string, { close: number; date: string }>> {
  const res = await db.query(
    `select distinct on (p.ticker) p.ticker, p.close, p.date::text as date
       from public.prices_daily p
       left join public.prices_listings l on l.ticker = p.ticker and l.status = 'cut'
      where p.date > current_date - $1::int and (l.listed_from is null or p.date >= l.listed_from)
      order by p.ticker, p.date desc`,
    [days],
  );
  return new Map(res.rows.map((r) => [String(r.ticker), { close: Number(r.close), date: String(r.date) }]));
}

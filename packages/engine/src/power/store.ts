/**
 * The Power and travel page's stored data (migration
 * apps/web/supabase/migrations/20261207_power_passengers.sql):
 * public.power_daily (EIA's daily demand, Eastern-time days),
 * public.power_hourly (the hourly panels) and public.tsa_daily. Written by
 * cli/power-passengers-refresh.ts, read by the website's
 * GET /api/power-passengers. Also the local JSON cache the refresh writes
 * with --json for development without the tables.
 */

import type { DayRow, HourRow } from "./eia.ts";
import { addHours, hourDiff } from "./series.ts";
import type { TsaRow } from "./tsa.ts";

/** pg.Pool or pg.Client. */
export type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** Hourly MW from the hour ending `from` on, one per hour; null where EIA had nothing. */
export type HourSeries = { from: string; mw: (number | null)[] };

/** What the refresh --json mode writes (packages/engine/.cache/power-passengers/data.json). */
export type LocalCache = { generatedAt: string; daily: Record<string, Record<string, number>>; hourly: Record<string, HourSeries>; tsa: TsaRow[] };

/** Hours merged into a series (newer values win), filled with null between; only the last `keep` hours stay. Pure. */
export function mergeHours(prev: HourSeries | undefined, rows: readonly { hour: string; mw: number }[], keep = Infinity): HourSeries | undefined {
  const map = new Map<string, number | null>();
  if (prev) prev.mw.forEach((v, i) => map.set(addHours(prev.from, i), v));
  for (const r of rows) map.set(r.hour, r.mw);
  const keys = [...map.keys()].sort();
  if (!keys.length) return prev;
  const last = keys[keys.length - 1]!;
  const first = keys[0]!;
  const from = Number.isFinite(keep) && hourDiff(first, last) + 1 > keep ? addHours(last, -(keep - 1)) : first;
  const n = hourDiff(from, last) + 1;
  const mw: (number | null)[] = new Array(n).fill(null);
  for (const [h, v] of map) {
    const i = hourDiff(from, h);
    if (i >= 0) mw[i] = v;
  }
  return { from, mw };
}

export const isMissingTable = (err: unknown) => (err as { code?: string })?.code === "42P01";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString()).slice(0, 13) + ":00:00Z";
const isoDay = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** The last stored day and hour per respondent and the stored TSA days per year. */
export async function readState(db: Db): Promise<{ lastDay: Map<string, string>; lastHour: Map<string, string>; tsaYears: Map<number, number> }> {
  const d = await db.query(`select respondent, max(day)::text as last from public.power_daily group by respondent`);
  const h = await db.query(`select respondent, max(hour_utc) as last from public.power_hourly group by respondent`);
  const t = await db.query(`select extract(year from day)::int as y, count(*)::int as n from public.tsa_daily group by 1`);
  return {
    lastDay: new Map(d.rows.map((r) => [String(r.respondent), isoDay(r.last)])),
    lastHour: new Map(h.rows.map((r) => [String(r.respondent), iso(r.last)])),
    tsaYears: new Map(t.rows.map((r) => [Number(r.y), Number(r.n)])),
  };
}

export async function upsertDaily(db: Db, rows: readonly DayRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 10_000) {
    const c = rows.slice(i, i + 10_000);
    await db.query(
      `insert into public.power_daily (respondent, day, mwh)
       select * from unnest($1::text[], $2::date[], $3::float8[])
       on conflict (respondent, day) do update set mwh = excluded.mwh`,
      [c.map((r) => r.respondent), c.map((r) => r.day), c.map((r) => r.mwh)],
    );
  }
}

/** Upserts hours and drops those older than `keepHours` before the newest. */
export async function upsertHourly(db: Db, rows: readonly HourRow[], keepHours: number): Promise<void> {
  for (let i = 0; i < rows.length; i += 10_000) {
    const c = rows.slice(i, i + 10_000);
    await db.query(
      `insert into public.power_hourly (respondent, hour_utc, mw)
       select * from unnest($1::text[], $2::timestamptz[], $3::float8[])
       on conflict (respondent, hour_utc) do update set mw = excluded.mw`,
      [c.map((r) => r.respondent), c.map((r) => r.hour), c.map((r) => r.mw)],
    );
  }
  await db.query(`delete from public.power_hourly where hour_utc < (select max(hour_utc) from public.power_hourly) - make_interval(hours => $1)`, [keepHours]);
}

export async function upsertTsa(db: Db, rows: readonly TsaRow[]): Promise<void> {
  if (!rows.length) return;
  await db.query(
    `insert into public.tsa_daily (day, travelers)
     select * from unnest($1::date[], $2::int[])
     on conflict (day) do update set travelers = excluded.travelers, updated_at = now() where tsa_daily.travelers <> excluded.travelers`,
    [rows.map((r) => r.day), rows.map((r) => r.travelers)],
  );
}

/** EIA's daily demand from `fromDay` on, every respondent. Null when the table is missing. */
export async function readDaily(db: Db, fromDay: string): Promise<DayRow[] | null> {
  try {
    const res = await db.query(`select respondent, day::text as day, mwh from public.power_daily where day >= $1::date order by day`, [fromDay]);
    return res.rows.map((r) => ({ respondent: String(r.respondent), day: isoDay(r.day), mwh: Number(r.mwh) }));
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** Hours ending at or after `fromHour`, every respondent. Null when the table is missing. */
export async function readHourly(db: Db, fromHour: string): Promise<HourRow[] | null> {
  try {
    const res = await db.query(`select respondent, hour_utc, mw from public.power_hourly where hour_utc >= $1::timestamptz order by hour_utc`, [fromHour]);
    return res.rows.map((r) => ({ respondent: String(r.respondent), hour: iso(r.hour_utc), mw: Number(r.mw) }));
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

export async function readTsa(db: Db, fromDay: string): Promise<TsaRow[] | null> {
  try {
    const res = await db.query(`select day::text as day, travelers from public.tsa_daily where day >= $1::date order by day`, [fromDay]);
    return res.rows.map((r) => ({ day: isoDay(r.day), travelers: Number(r.travelers) }));
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

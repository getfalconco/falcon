/**
 * GET /api/power-passengers: electricity demand per EIA-930 respondent and
 * TSA checkpoint travel numbers, with their comparisons (math.ts).
 *
 * Where the data comes from, first that has it:
 *
 *   stored  public.power_daily (EIA's daily demand, Eastern-time days),
 *           public.power_hourly and public.tsa_daily (the GitHub Actions
 *           refresh, packages/engine/src/cli/power-passengers-refresh.ts).
 *   cache   packages/engine/.cache/power-passengers/data.json, written by the
 *           same refresh with --json: local development without the tables.
 *   live    development only: the same EIA API v2 reads as the refresh
 *           (EIA_API_KEY; daily since 2023 and the last 16 days hourly) and
 *           TSA's pages. The EIA API takes about 30 s a request, so this is
 *           slow; kept in memory for 30 minutes.
 *
 * The computed answer is kept in memory for 10 minutes. Server only.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { fetchDaily, fetchHourly } from "../../../../packages/engine/src/power/eia.ts";
import { ALL_SERIES, HISTORY_FROM, RESPONDENTS } from "../../../../packages/engine/src/power/series.ts";
import { readDaily, readHourly, readTsa, type LocalCache } from "../../../../packages/engine/src/power/store.ts";
import { fetchTsa } from "../../../../packages/engine/src/power/tsa.ts";
import { addHours, buildResponse, dailyFromRows, hourDiff, type Daily, type PowerPassengersResponse, type SeriesInput } from "./math";

const COMPUTED_TTL_MS = 10 * 60_000;
const LIVE_TTL_MS = 30 * 60_000;
/** Hourly history sent to the page: the 14 days shown plus room for the week-ago change. */
const HOURLY_KEEP = 16 * 24;
const LOCAL_CACHE = path.resolve(process.cwd(), "..", "..", "packages", "engine", ".cache", "power-passengers", "data.json");

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const msg = (err: unknown) =>
  (err instanceof Error ? err.message : String(err))
    .replace(/postgres(ql)?:\/\/\S+/g, "postgres://***")
    .replace(/api_key=[^&\s]+/g, "api_key=***")
    .slice(0, 160);

type Hourly = { from: string; mw: (number | null)[] };
type Data = { source: PowerPassengersResponse["source"]; daily: Map<string, Daily>; hourly: Map<string, Hourly>; notes: string[] };

/** Hour rows as one series per respondent, from the first hour to the last. Pure. */
function hourSeries(rows: readonly { respondent: string; hour: string; mw: number }[]): Map<string, Hourly> {
  const by = new Map<string, { hour: string; mw: number }[]>();
  for (const r of rows) {
    const list = by.get(r.respondent);
    if (list) list.push(r);
    else by.set(r.respondent, [r]);
  }
  const out = new Map<string, Hourly>();
  for (const [r, list] of by) {
    list.sort((a, b) => (a.hour < b.hour ? -1 : 1));
    const from = list[0]!.hour;
    const mw: (number | null)[] = new Array(hourDiff(from, list[list.length - 1]!.hour) + 1).fill(null);
    for (const x of list) mw[hourDiff(from, x.hour)] = x.mw;
    out.set(r, { from, mw });
  }
  return out;
}

const tail = (h: Hourly): Hourly => {
  const cut = Math.max(0, h.mw.length - HOURLY_KEEP);
  return { from: addHours(h.from, cut), mw: h.mw.slice(cut) };
};

/* ------------------------------------------------------------------ sources */

async function fromTables(nowMs: number): Promise<Data | null> {
  const p = db();
  if (!p) return null;
  const sinceHour = new Date(nowMs - (HOURLY_KEEP + 48) * 3_600_000).toISOString().slice(0, 13) + ":00:00Z";
  const [days, hours, tsa] = await Promise.all([readDaily(p, HISTORY_FROM), readHourly(p, sinceHour), readTsa(p, HISTORY_FROM)]);
  if (!days || !hours || !tsa) {
    console.info("[power-passengers] public.power_daily / power_hourly / tsa_daily missing (migration 20261207 not applied): local cache or live");
    return null;
  }
  if (!days.length && !tsa.length) return null;
  const hourly = hourSeries(hours);
  const daily = new Map<string, Daily>();
  for (const r of RESPONDENTS) {
    const d = dailyFromRows(days.filter((x) => x.respondent === r).map((x) => ({ day: x.day, value: x.mwh })));
    if (d) daily.set(r, d);
  }
  const t = dailyFromRows(tsa.map((r) => ({ day: r.day, value: r.travelers })));
  if (t) daily.set("TSA", t);
  return { source: "stored", daily, hourly: new Map([...hourly].map(([k, v]) => [k, tail(v)])), notes: [] };
}

function fromLocalCache(): Data | null {
  if (process.env.NODE_ENV === "production") return null;
  let cache: LocalCache;
  try {
    cache = JSON.parse(fs.readFileSync(LOCAL_CACHE, "utf8")) as LocalCache;
  } catch {
    return null;
  }
  const daily = new Map<string, Daily>();
  const hourly = new Map<string, Hourly>();
  for (const [r, days] of Object.entries(cache.daily ?? {})) {
    const d = dailyFromRows(Object.entries(days).map(([day, value]) => ({ day, value })));
    if (d) daily.set(r, d);
  }
  for (const [r, s] of Object.entries(cache.hourly ?? {})) hourly.set(r, tail(s));
  const t = dailyFromRows(cache.tsa.map((r) => ({ day: r.day, value: r.travelers })));
  if (t) daily.set("TSA", t);
  if (!daily.size) return null;
  return { source: "cache", daily, hourly, notes: [`Local cache from ${cache.generatedAt.slice(0, 16).replace("T", " ")} UTC (development)`] };
}

let live: { at: number; data: Data } | null = null;

async function fromLive(nowMs: number, signal: AbortSignal): Promise<Data> {
  if (live && nowMs - live.at < LIVE_TTL_MS) return live.data;
  const notes: string[] = [];
  const daily = new Map<string, Daily>();
  let hourly = new Map<string, Hourly>();
  const key = process.env.EIA_API_KEY?.trim();
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const power = async () => {
    if (!key) {
      notes.push("EIA_API_KEY is not set: no electricity data");
      return;
    }
    const nowHour = new Date(nowMs).toISOString().slice(0, 13);
    const startHour = new Date(nowMs - (HOURLY_KEEP + 24) * 3_600_000).toISOString().slice(0, 13);
    const [days, hours] = await Promise.all([fetchDaily(RESPONDENTS, HISTORY_FROM, today, { key, signal, concurrency: 4, timezone: "Eastern" }), fetchHourly(RESPONDENTS, startHour, nowHour, { key, signal })]);
    hourly = hourSeries(hours);
    for (const r of RESPONDENTS) {
      const d = dailyFromRows(days.filter((x) => x.respondent === r).map((x) => ({ day: x.day, value: x.mwh })));
      if (d) daily.set(r, d);
    }
    notes.push("Read live from the EIA API (development)");
  };
  const air = async () => {
    const pages = await Promise.all([fetchTsa(undefined, { signal }), ...Array.from({ length: year - Number(HISTORY_FROM.slice(0, 4)) }, (_, k) => fetchTsa(Number(HISTORY_FROM.slice(0, 4)) + k, { signal }))]);
    const t = dailyFromRows(pages.flat().map((r) => ({ day: r.day, value: r.travelers })));
    if (t) daily.set("TSA", t);
  };
  const results = await Promise.allSettled([power(), air()]);
  results.forEach((r, i) => {
    if (r.status === "rejected") notes.push(`${i ? "TSA" : "EIA"} not read (${msg(r.reason)})`);
  });
  const data: Data = { source: daily.size ? "live" : "none", daily, hourly: new Map([...hourly].map(([k, v]) => [k, tail(v)])), notes };
  if (daily.size) live = { at: nowMs, data };
  return data;
}

async function loadData(nowMs: number, signal: AbortSignal): Promise<Data> {
  const notes: string[] = [];
  try {
    const t = await fromTables(nowMs);
    if (t) return t;
  } catch (err) {
    notes.push(`Stored data not read (${msg(err)})`);
  }
  const c = fromLocalCache();
  if (c) return { ...c, notes: [...notes, ...c.notes] };
  if (process.env.NODE_ENV === "production") return { source: "none", daily: new Map(), hourly: new Map(), notes: [...notes, "No data stored yet"] };
  const l = await fromLive(nowMs, signal);
  return { ...l, notes: [...notes, ...l.notes] };
}

/* ------------------------------------------------------------------ answer */

let computed: { at: number; res: PowerPassengersResponse } | null = null;

export async function loadPowerPassengers(nowMs: number, signal?: AbortSignal): Promise<PowerPassengersResponse> {
  if (computed && nowMs - computed.at < COMPUTED_TTL_MS) return computed.res;
  const sig = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(170_000)]);
  const data = await loadData(nowMs, sig);
  const input: SeriesInput[] = ALL_SERIES.map((s) => ({ id: s.id, label: s.label, kind: s.kind, daily: data.daily.get(s.id) ?? null, hourly: data.hourly.get(s.id) ?? null }));
  const res = buildResponse(input, { source: data.source, notes: data.notes, fetchedAt: new Date(nowMs).toISOString() });
  if (data.source !== "none") computed = { at: nowMs, res };
  return res;
}

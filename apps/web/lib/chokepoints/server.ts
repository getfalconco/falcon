/**
 * Reads IMF PortWatch's chokepoint layers (ArcGIS Online, org
 * weJ1QsnbMYJlCHdG, open without a key) for GET /api/chokepoints:
 *
 *   PortWatch_chokepoints_database/FeatureServer/0   28 chokepoints: portid, portname, lat, lon
 *   Daily_Chokepoints_Data/FeatureServer/0           one row per chokepoint and day:
 *                                                    date, portid, n_total, n_tanker (and other types)
 *
 * Two round trips: (1) the chokepoint list, plus outStatistics for the
 * layer's newest date and a row count; (2) the rows from HISTORY_DAYS
 * (three years of 52 weeks, plus a 28-day window and a day) before that
 * date, in parallel pages of PAGE rows (resultOffset, ordered by date and
 * portid), about 31,400 rows: the same weeks one to three years back are
 * the seasonal comparison. The stats are computed in stats.ts.
 *
 * PortWatch data is published under the IMF's terms
 * (https://www.imf.org/external/terms.htm): free to use with attribution
 * to IMF PortWatch. The newest day trails today by a few days.
 *
 * The days after PortWatch's last complete day, up to yesterday, come from
 * Falcon's own AIS count (lib/chokepoints/nowcast.ts), marked preliminary;
 * PortWatch's own figure replaces each one once published (stats.ts).
 */

import { readNowcast, type NowcastRead } from "./nowcast";
import {
  HISTORY_DAYS,
  YEAR_DAYS,
  addDays,
  chokepointOrder,
  chokepointStats,
  KEY_CHOKEPOINTS,
  lastCompleteDate,
  nowcastInfo,
  type Chokepoint,
  type ChokepointsResponse,
  type DailyRow,
} from "./stats";

const ORG = "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services";
export const DAILY_LAYER = `${ORG}/Daily_Chokepoints_Data/FeatureServer/0`;
export const LIST_LAYER = `${ORG}/PortWatch_chokepoints_database/FeatureServer/0`;
export const SOURCE = {
  name: "IMF PortWatch",
  url: "https://portwatch.imf.org",
  terms: "https://www.imf.org/external/terms.htm",
  layer: DAILY_LAYER,
};
export const NOWCAST_SOURCE = {
  name: "Falcon AIS nowcast",
  basedOn: "Open Waters AIS",
  url: "https://openwaters.io/ais/",
  note: "Falcon's own preliminary estimate from ships seen crossing each chokepoint in live AIS, scaled to IMF PortWatch's counts; not official data. PortWatch's figure replaces it once published.",
};

const PAGE = 4000;
const MAX_PAGES = 12;
const TIMEOUT_MS = 20_000;

type Feature = { attributes: Record<string, unknown> };
type QueryAnswer = { features?: Feature[]; exceededTransferLimit?: boolean; error?: { message?: string } };

export class UpstreamError extends Error {}

async function query(layer: string, params: Record<string, string>, signal?: AbortSignal): Promise<QueryAnswer> {
  const qs = new URLSearchParams({ f: "json", returnGeometry: "false", ...params });
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(`${layer}/query?${qs}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new UpstreamError(`PortWatch answered HTTP ${res.status}`);
  const body = (await res.json()) as QueryAnswer;
  if (body.error) throw new UpstreamError(`PortWatch: ${body.error.message ?? "query failed"}`);
  return body;
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** DateOnly fields come back as "YYYY-MM-DD"; older services send epoch ms. */
function dateOf(v: unknown): string | null {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v).toISOString().slice(0, 10);
  return null;
}

/** Every daily row from `from` on, in parallel pages; follows on while the server says there is more. */
async function dailyRows(from: string, count: number, signal?: AbortSignal): Promise<Map<string, DailyRow[]>> {
  const base = {
    where: `date >= DATE '${from}'`,
    outFields: "date,portid,n_total,n_tanker",
    orderByFields: "date,portid",
    resultRecordCount: String(PAGE),
  };
  const page = (i: number) => query(DAILY_LAYER, { ...base, resultOffset: String(i * PAGE) }, signal);
  const first = Math.min(MAX_PAGES, Math.max(1, Math.ceil(count / PAGE)));
  const answers = await Promise.all(Array.from({ length: first }, (_, i) => page(i)));
  // The count is taken a moment earlier; keep going if rows were added since.
  for (let i = first; answers[answers.length - 1]?.exceededTransferLimit && i < MAX_PAGES; i++) answers.push(await page(i));

  const byPort = new Map<string, DailyRow[]>();
  for (const a of answers)
    for (const f of a.features ?? []) {
      const id = str(f.attributes.portid);
      const date = dateOf(f.attributes.date);
      const total = num(f.attributes.n_total);
      if (!id || !date || total === null) continue;
      const list = byPort.get(id) ?? [];
      list.push({ date, total, tanker: num(f.attributes.n_tanker) ?? 0 });
      byPort.set(id, list);
    }
  return byPort;
}

export type LoadedChokepoints = Omit<ChokepointsResponse, "seriesDays" | "chokepoints"> & { chokepoints: Chokepoint[] };

/** Every chokepoint with a year of daily totals in `series` (the route trims it). */
export async function loadChokepoints(signal?: AbortSignal): Promise<LoadedChokepoints> {
  // Rows back to 372 days before today bound the count; the year window itself starts from the layer's newest date.
  const today = new Date().toISOString().slice(0, 10);
  const roughFrom = addDays(today, -(HISTORY_DAYS + 7));
  const none: NowcastRead = { source: "none", byId: new Map(), computedAt: null };
  const [list, stats, nowcast] = await Promise.all([
    query(LIST_LAYER, { where: "1=1", outFields: "portid,portname,lat,lon", resultRecordCount: "200" }, signal),
    query(
      DAILY_LAYER,
      {
        where: `date >= DATE '${roughFrom}'`,
        outStatistics: JSON.stringify([
          { statisticType: "max", onStatisticField: "date", outStatisticFieldName: "max_date" },
          { statisticType: "count", onStatisticField: "ObjectId", outStatisticFieldName: "n" },
        ]),
      },
      signal,
    ),
    readNowcast().catch(() => none),
  ]);
  const s = stats.features?.[0]?.attributes ?? {};
  const newest = dateOf(s.max_date);
  if (!newest) throw new UpstreamError("PortWatch returned no recent chokepoint data");
  // Three years of weeks and a 28-day window ending on the newest day, plus the day before in case the newest is partial.
  const from = addDays(newest, -HISTORY_DAYS);
  const rows = await dailyRows(from, num(s.n) ?? PAGE, signal);

  const names = new Map<string, { name: string; lat: number | null; lon: number | null }>();
  for (const f of list.features ?? []) {
    const id = str(f.attributes.portid);
    if (id) names.set(id, { name: str(f.attributes.portname) ?? id, lat: num(f.attributes.lat), lon: num(f.attributes.lon) });
  }
  const ids = [...new Set([...names.keys(), ...rows.keys()])].sort(chokepointOrder);
  // Nowcast days run to yesterday (UTC): today's count is still coming in.
  const through = addDays(today, -1);
  const chokepoints: Chokepoint[] = ids.map((id) => {
    const pw = rows.get(id) ?? [];
    const official = chokepointStats(pw, YEAR_DAYS);
    const nc = nowcast.byId.get(id);
    const merged = nc ? chokepointStats(pw, YEAR_DAYS, nc.days, through) : official;
    return {
      id,
      name: names.get(id)?.name ?? id,
      lat: names.get(id)?.lat ?? null,
      lon: names.get(id)?.lon ?? null,
      key: KEY_CHOKEPOINTS.includes(id),
      ...merged,
      official: { lastDay: official.lastDay, partial: official.partial, avg7: official.avg7, avg365: official.avg365, tanker7: official.tanker7, tanker365: official.tanker365, tankerVsYearPct: official.tankerVsYearPct, seasonal: official.seasonal },
      ...(nc ? { nowcast: nowcastInfo(nc.days, lastCompleteDate(pw), through, nc.calibration) } : {}),
    };
  });
  return {
    dataThrough: newest,
    recentDays: 7,
    yearDays: YEAR_DAYS,
    chokepoints,
    source: SOURCE,
    ...(nowcast.source !== "none" ? { nowcastSource: { ...NOWCAST_SOURCE, through, computedAt: nowcast.computedAt } } : {}),
    fetchedAt: new Date().toISOString(),
  };
}

const MEMO_MS = 30 * 60_000;
type Memo = { memo: { at: number; body: LoadedChokepoints } | null; inflight: Promise<LoadedChokepoints> | null };
// On globalThis so GET /api/chokepoints and Falcon AI's chokepoints tool (other route bundles) share one read.
const g = globalThis as typeof globalThis & { __falconChokepoints?: Memo };
const shared: Memo = (g.__falconChokepoints ??= { memo: null, inflight: null });

/**
 * loadChokepoints() reused for 30 minutes per instance (PortWatch's newest day
 * trails today by a few days); callers at the same time share one read. When
 * PortWatch fails, the last read comes back with `stale: true`; with none, it throws.
 */
export async function cachedChokepoints(): Promise<{ body: LoadedChokepoints; stale: boolean }> {
  if (shared.memo && Date.now() - shared.memo.at < MEMO_MS) return { body: shared.memo.body, stale: false };
  shared.inflight ??= loadChokepoints()
    .then((body) => {
      shared.memo = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      shared.inflight = null;
    });
  try {
    return { body: await shared.inflight, stale: false };
  } catch (e) {
    if (shared.memo) return { body: shared.memo.body, stale: true };
    throw e;
  }
}

let newest: { at: number; day: string } | null = null;

/**
 * PortWatch's newest day (the admin's System Health): from the shared read
 * when one is in memory, else one outStatistics query (no rows), kept 30 minutes.
 */
export async function portwatchNewestDay(signal?: AbortSignal): Promise<string> {
  if (shared.memo?.body.dataThrough && Date.now() - shared.memo.at < MEMO_MS) return shared.memo.body.dataThrough;
  if (newest && Date.now() - newest.at < MEMO_MS) return newest.day;
  const from = addDays(new Date().toISOString().slice(0, 10), -60);
  const stats = await query(
    DAILY_LAYER,
    { where: `date >= DATE '${from}'`, outStatistics: JSON.stringify([{ statisticType: "max", onStatisticField: "date", outStatisticFieldName: "max_date" }]) },
    signal,
  );
  const day = dateOf(stats.features?.[0]?.attributes?.max_date);
  if (!day) throw new UpstreamError("PortWatch returned no recent chokepoint data");
  newest = { at: Date.now(), day };
  return day;
}

/** The response with each series cut to its last `days` days (0 drops it); the tanker series stays on the server. */
export function withSeriesDays(loaded: LoadedChokepoints, days: number): ChokepointsResponse {
  return {
    ...loaded,
    seriesDays: days,
    chokepoints: loaded.chokepoints.map((c) => {
      const totals = days ? c.series.totals.slice(-days) : [];
      const from = c.lastDay && totals.length ? addDays(c.lastDay.date, 1 - totals.length) : c.lastDay?.date ?? "";
      const prelim = c.series.preliminaryFrom;
      return { ...c, series: { from, totals, ...(prelim && totals.length ? { preliminaryFrom: prelim } : {}) } };
    }),
  };
}

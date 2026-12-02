/**
 * `chokepoints(name?, days?)`: ship transits through the 28 IMF PortWatch
 * chokepoints (straits and canals), from the same read as GET /api/chokepoints
 * (lib/chokepoints/server.ts cachedChokepoints: one PortWatch read per
 * instance every 30 minutes).
 *
 * Without a name: every chokepoint's last complete day, 7-day and 1-year
 * average daily transits and tankers against their 1-year average, sorted by
 * the largest gap between the 7-day and the 1-year average (either way).
 * With a name (English or Turkish, fuzzy: "Hürmüz", "İstanbul Boğazı",
 * "Süveyş"): that chokepoint with `days` of daily total and tanker transits
 * and the window's average, high and low.
 *
 * PortWatch counts transit calls from AIS positions; its newest day trails
 * today by a few days and is often incomplete (left out of every number and
 * named in `partialDay`). The percentages are Falcon's computation from
 * PortWatch's counts (`sources`).
 *
 * Every figure above is PortWatch's alone. The days after PortWatch's last
 * complete day come separately, in `nowcast`: Falcon's own preliminary
 * estimate from ships seen crossing in live AIS (Open Waters), scaled to
 * PortWatch's counts (lib/chokepoints/nowcast.ts), or a note that AIS
 * coverage there is too thin. It is never official data.
 */

import { cachedChokepoints, NOWCAST_SOURCE, SOURCE } from "@/lib/chokepoints/server";
import { addDays, dayNumber, type Chokepoint } from "@/lib/chokepoints/stats";
import { matchChokepoint } from "./places";
import { ToolError, round, type DeskToolContext } from "./util";

export const CHOKEPOINTS_TOOL_NAME = "chokepoints";
export const CHOKEPOINT_DAYS_DEFAULT = 90;
export const CHOKEPOINT_DAYS_MAX = 365;

const COMPUTED_LABEL = "Computed by Falcon from IMF PortWatch daily transit calls";
const NOWCAST_LABEL = "Falcon AIS nowcast: Falcon's own preliminary estimate from Open Waters AIS, scaled to IMF PortWatch; not official";

/** PortWatch's own numbers (the response's main stats also hold the nowcast days). */
const portWatchOf = (c: Chokepoint) => c.official ?? c;

/** The nowcast for the days after PortWatch's last complete day, or null when there is none. */
export function nowcastBlock(c: Chokepoint) {
  const n = c.nowcast;
  if (!n || n.status === "none") return null;
  if (n.status === "insufficient")
    return { status: "insufficient" as const, note: `Falcon's AIS count gives no estimate here: insufficient AIS coverage (${n.reason}).` };
  const days = n.days.filter((d) => d.status === "ok" && d.estimate !== null).map((d) => [d.date, d.estimate, d.tankerEstimate, d.raw] as [string, number | null, number | null, number]);
  return {
    status: "ok" as const,
    label: "Falcon AIS nowcast (preliminary, not official)",
    columns: ["date", "estimatedTransits", "estimatedTankers", "aisShipsSeen"],
    days,
    factor: n.factor,
    calibrationDays: n.overlapDays,
    aisSeesPct: n.share === null ? null : Math.round(n.share * 100),
    note: "Falcon's own estimate from ships seen crossing in live AIS, scaled to PortWatch's counts over earlier days. Preliminary: PortWatch's figure replaces it once published.",
  };
}
/** (a / b - 1) * 100, one decimal; null when b is 0 or missing. */
export const vsPct = (a: number | null, b: number | null): number | null => (a !== null && b ? round((a / b - 1) * 100, 1) : null);

/** One chokepoint's headline numbers (no series). */
export function chokepointRow(c: Chokepoint) {
  const o = portWatchOf(c);
  const nowcast = nowcastBlock(c);
  return {
    name: c.name,
    id: c.id,
    lastCompleteDay: o.lastDay?.date ?? null,
    lastDayTransits: o.lastDay?.total ?? null,
    lastDayTankers: o.lastDay?.tanker ?? null,
    avg7: round(o.avg7, 1),
    avg365: round(o.avg365, 1),
    /** 7-day average against the 1-year average, %. */
    deviationPct: vsPct(o.avg7, o.avg365),
    tankerAvg7: round(o.tanker7, 1),
    tankerAvg365: round(o.tanker365, 1),
    tankerVsYearPct: round(o.tankerVsYearPct, 1),
    ...(o.partial ? { partialDay: { date: o.partial.date, transits: o.partial.total, note: "Incomplete in PortWatch; left out of every number." } } : {}),
    ...(nowcast ? { nowcast } : {}),
  };
}

/** Rows sorted by the size of deviationPct, largest first; rows without one last. */
export function byDeviation<T extends { deviationPct: number | null; name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const x = a.deviationPct === null ? -1 : Math.abs(a.deviationPct);
    const y = b.deviationPct === null ? -1 : Math.abs(b.deviationPct);
    return y - x || a.name.localeCompare(b.name);
  });
}

/** The last `days` days of a chokepoint's series as [date, total, tankers] rows, with the window's average, high and low. */
export function chokepointWindow(c: Chokepoint, days: number) {
  // PortWatch's days only: the series ends on its last complete day (the nowcast days after it are in `nowcast`).
  const end = portWatchOf(c).lastDay?.date;
  const cut = end && c.series.from ? dayNumber(end) - dayNumber(c.series.from) + 1 : c.series.totals.length;
  const totals = c.series.totals.slice(0, Math.max(0, cut)).slice(-days);
  const tankers = (c.series.tankers ?? []).slice(0, Math.max(0, cut)).slice(-days);
  if (!end || !totals.length) return { series: [] as [string, number | null, number | null][], window: null };
  const from = addDays(end, 1 - totals.length);
  const series = totals.map((t, i) => [addDays(from, i), t, tankers[i] ?? null] as [string, number | null, number | null]);
  const have = series.filter((r): r is [string, number, number | null] => r[1] !== null);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
  const high = have.reduce<[string, number, number | null] | null>((m, r) => (!m || r[1] > m[1] ? r : m), null);
  const low = have.reduce<[string, number, number | null] | null>((m, r) => (!m || r[1] < m[1] ? r : m), null);
  return {
    series,
    window: {
      from,
      to: end,
      days: series.length,
      daysWithData: have.length,
      avgTransits: round(mean(have.map((r) => r[1])), 1),
      avgTankers: round(mean(have.map((r) => r[2]).filter((x): x is number => x !== null)), 1),
      high: high ? { date: high[0], transits: high[1] } : null,
      low: low ? { date: low[0], transits: low[1] } : null,
    },
  };
}

function waitFor<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException("Timed out", "TimeoutError"));
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export async function chokepointsTool(input: { name?: unknown; days?: number }, _ctx: DeskToolContext, signal: AbortSignal) {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  const days = input.days === undefined ? CHOKEPOINT_DAYS_DEFAULT : Math.round(input.days);
  if (!Number.isFinite(days) || days < 7 || days > CHOKEPOINT_DAYS_MAX) throw new ToolError(`days must be 7 to ${CHOKEPOINT_DAYS_MAX}.`);

  // The read is shared and memoized: when this call runs out of time, it keeps going and the next call gets it.
  const { body, stale } = await waitFor(cachedChokepoints(), signal);
  const anchors = body.chokepoints.map((c) => portWatchOf(c).lastDay?.date).filter((d): d is string => !!d).sort();
  const lastComplete = anchors[anchors.length - 1] ?? null;
  const source = {
    label: `IMF PortWatch daily chokepoint transit calls (from AIS), last complete day ${lastComplete ?? "unknown"}`,
    url: SOURCE.url,
    as_of: lastComplete ?? body.dataThrough ?? undefined,
  };
  const base = {
    source,
    dataThrough: body.dataThrough,
    lastCompleteDay: lastComplete,
    fetchedAt: body.fetchedAt,
    ...(stale ? { stale: "PortWatch did not answer just now; this is Falcon's last read of it." } : {}),
    terms: SOURCE.terms,
    method:
      "Transit calls per day counted by IMF PortWatch from AIS ship positions. avg7 and avg365: mean daily transits over the 7 and 365 days ending on the last complete day (days missing from PortWatch left out). deviationPct: avg7 against avg365. tankerVsYearPct: the 7-day tanker average against the 1-year tanker average. All of these are PortWatch's alone. `nowcast` (when present) covers the days after PortWatch's last complete day: Falcon's own preliminary estimate from cargo ships and tankers seen crossing the chokepoint in Open Waters AIS, scaled by the median ratio of PortWatch's count to ours over up to 28 earlier days; not official.",
  };
  const nowcastSource = { covers: ["chokepoints.nowcast"], label: NOWCAST_LABEL, url: NOWCAST_SOURCE.url };

  if (!name) {
    const rows = byDeviation(body.chokepoints.map(chokepointRow));
    return {
      ...base,
      sources: [{ covers: ["chokepoints.deviationPct", "chokepoints.tankerVsYearPct"], label: COMPUTED_LABEL }, ...(rows.some((r) => r.nowcast) ? [nowcastSource] : [])],
      sortedBy: "Largest gap between the 7-day and the 1-year average daily transits, up or down.",
      count: rows.length,
      chokepoints: rows,
    };
  }

  const matches = matchChokepoint(name, body.chokepoints);
  const hit = matches[0];
  if (!hit) throw new ToolError(`No PortWatch chokepoint matches "${name}". The 28 are: ${body.chokepoints.map((c) => c.name).join(", ")}.`);
  const c = body.chokepoints.find((x) => x.id === hit.item.id)!;
  const { series, window } = chokepointWindow(c, days);
  const others = matches.slice(1, 4).filter((m) => m.score >= hit.score - 10).map((m) => m.item.name);
  return {
    ...base,
    sources: [
      { covers: ["chokepoint.deviationPct", "chokepoint.tankerVsYearPct"], label: COMPUTED_LABEL },
      ...(nowcastBlock(c) ? [{ ...nowcastSource, covers: ["chokepoint.nowcast"] }] : []),
    ],
    matched: { query: name, chokepoint: c.name, via: hit.alias, ...(others.length ? { alsoClose: others } : {}) },
    chokepoint: { ...chokepointRow(c), lat: c.lat, lon: c.lon },
    window,
    seriesColumns: ["date", "transits", "tankers"],
    series,
  };
}

/**
 * `chokepoints(name?, days?)`: ship transits through the 28 IMF PortWatch
 * chokepoints (straits and canals), from the same read as GET /api/chokepoints
 * (lib/chokepoints/server.ts cachedChokepoints: one PortWatch read per
 * instance every 30 minutes).
 *
 * Without a name: every chokepoint's last complete day, its 7-day and
 * 28-day averages against the same weeks last year and the 3-year
 * same-weeks average (the seasonal comparison: traffic has seasons), the
 * 1-year average as context, and tankers, sorted by the largest gap between
 * the 7-day average and the same week last year (either way).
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

import { CHOKEPOINT_CONTEXT, CONTEXT_LABEL, PORTWATCH_COVERAGE } from "@/lib/chokepoints/context";
import { cachedChokepoints, NOWCAST_SOURCE, SOURCE } from "@/lib/chokepoints/server";
import { addDays, dayNumber, type Chokepoint } from "@/lib/chokepoints/stats";
import { matchChokepoint } from "./places";
import { ToolError, round, type DeskToolContext } from "./util";

export const CHOKEPOINTS_TOOL_NAME = "chokepoints";
export const CHOKEPOINT_DAYS_DEFAULT = 90;
export const CHOKEPOINT_DAYS_MAX = 365;

const COMPUTED_LABEL = "Computed by Falcon from IMF PortWatch daily transit calls";
const OTHER_COUNTS_SOURCE = {
  label: "Turkey's Ministry of Transport and Infrastructure, Istanbul Strait ship passages (via Anadolu Agency)",
  url: "https://www.trthaber.com/haber/turkiye/istanbul-bogazindan-gecen-yil-41-bin-363-gemi-gecti-896966.html",
};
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
    ...seasonalFields(o.seasonal ?? null),
    ...(o.partial ? { partialDay: { date: o.partial.date, transits: o.partial.total, note: "Incomplete in PortWatch; left out of every number." } } : {}),
    ...(nowcast ? { nowcast } : {}),
  };
}

/** The seasonal comparison as tool fields: the same weeks 52 weeks back, and the 3-year mean of the same weeks. */
export function seasonalFields(s: Chokepoint["seasonal"]) {
  if (!s) return {};
  return {
    avg28: round(s.avg28, 1),
    tankerAvg28: round(s.tanker28, 1),
    sameWeeksLastYear: {
      to: s.lastYearTo,
      avg7: round(s.avg7LastYear, 1),
      avg28: round(s.avg28LastYear, 1),
      tankerAvg7: round(s.tanker7LastYear, 1),
      tankerAvg28: round(s.tanker28LastYear, 1),
    },
    /** avg7 against the same 7 days 52 weeks earlier, %. */
    vsSameWeekLastYearPct: round(s.vsLastYear7Pct, 1),
    vsSame28DaysLastYearPct: round(s.vsLastYear28Pct, 1),
    tankerVsSameWeekLastYearPct: round(s.tankerVsLastYear7Pct, 1),
    tankerVsSame28DaysLastYearPct: round(s.tankerVsLastYear28Pct, 1),
    ...(s.years3y
      ? {
          sameWeeksPrior3y: {
            years: s.years3y,
            avg7: round(s.avg7Prior3y, 1),
            avg28: round(s.avg28Prior3y, 1),
            vs7Pct: round(s.vsPrior3y7Pct, 1),
            vs28Pct: round(s.vsPrior3y28Pct, 1),
            tankerVs7Pct: round(s.tankerVsPrior3y7Pct, 1),
            tankerVs28Pct: round(s.tankerVsPrior3y28Pct, 1),
          },
        }
      : {}),
  };
}

/** Rows sorted by the size of the gap to the same week last year (else to the 1-year average), largest first; rows without either last. */
export function byDeviation<T extends { deviationPct: number | null; vsSameWeekLastYearPct?: number | null; name: string }>(rows: T[]): T[] {
  const gap = (r: T) => r.vsSameWeekLastYearPct ?? r.deviationPct;
  return [...rows].sort((a, b) => {
    const x = gap(a) === null ? -1 : Math.abs(gap(a)!);
    const y = gap(b) === null ? -1 : Math.abs(gap(b)!);
    return y - x || a.name.localeCompare(b.name);
  });
}

/** What flows through a chokepoint and who rides on it: Falcon's curated mapping. */
export function contextOf(id: string) {
  const c = CHOKEPOINT_CONTEXT[id];
  if (!c) return null;
  return {
    label: CONTEXT_LABEL,
    flows: c.flows,
    ...(c.commodities.length ? { commodities: c.commodities.map((m) => `${m.name} (${m.symbol})`) } : {}),
    ...(c.companies.length ? { companies: c.companies.map((m) => `${m.ticker}: ${m.why}`) } : {}),
    ...(c.otherCounts ? { otherCounts: c.otherCounts } : {}),
  };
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
    coverage: PORTWATCH_COVERAGE,
    method:
      "Transit calls per day counted by IMF PortWatch from AIS ship positions. Seasonal comparison (lead with it: traffic has seasons): avg7 and avg28 against the same 7 and 28 days 52 weeks earlier (sameWeeksLastYear, vsSameWeekLastYearPct, vsSame28DaysLastYearPct) and against the mean of the same weeks in up to three earlier years (sameWeeksPrior3y). avg7 and avg365: mean daily transits over the 7 and 365 days ending on the last complete day (days missing from PortWatch left out). deviationPct: avg7 against avg365. tankerVsYearPct: the 7-day tanker average against the 1-year tanker average. All of these are PortWatch's alone. `nowcast` (when present) covers the days after PortWatch's last complete day: Falcon's own preliminary estimate from cargo ships and tankers seen crossing the chokepoint in Open Waters AIS, scaled by the median ratio of PortWatch's count to ours over up to 28 earlier days; not official.",
  };
  const nowcastSource = { covers: ["chokepoints.nowcast"], label: NOWCAST_LABEL, url: NOWCAST_SOURCE.url };

  if (!name) {
    const rows = byDeviation(body.chokepoints.map(chokepointRow));
    return {
      ...base,
      sources: [
        { covers: ["chokepoints.deviationPct", "chokepoints.tankerVsYearPct", "chokepoints.tankerVsSame*", "chokepoints.vsSame*", "chokepoints.sameWeeksPrior3y.vs*", "chokepoints.sameWeeksPrior3y.tankerVs*"], label: COMPUTED_LABEL },
        { covers: ["chokepoints.flows"], label: CONTEXT_LABEL },
        ...(rows.some((r) => r.nowcast) ? [nowcastSource] : []),
      ],
      sortedBy: "Largest gap between the 7-day average and the same 7 days last year (else the 1-year average), up or down.",
      count: rows.length,
      chokepoints: rows.map((r) => ({ ...r, ...(CHOKEPOINT_CONTEXT[r.id] ? { flows: CHOKEPOINT_CONTEXT[r.id]!.flows } : {}) })),
    };
  }

  const matches = matchChokepoint(name, body.chokepoints);
  const hit = matches[0];
  if (!hit) throw new ToolError(`No PortWatch chokepoint matches "${name}". The 28 are: ${body.chokepoints.map((c) => c.name).join(", ")}.`);
  const c = body.chokepoints.find((x) => x.id === hit.item.id)!;
  const context = contextOf(c.id);
  const { series, window } = chokepointWindow(c, days);
  const others = matches.slice(1, 4).filter((m) => m.score >= hit.score - 10).map((m) => m.item.name);
  return {
    ...base,
    sources: [
      { covers: ["chokepoint.deviationPct", "chokepoint.tankerVsYearPct", "chokepoint.tankerVsSame*", "chokepoint.vsSame*", "chokepoint.sameWeeksPrior3y.vs*", "chokepoint.sameWeeksPrior3y.tankerVs*"], label: COMPUTED_LABEL },
      ...(nowcastBlock(c) ? [{ ...nowcastSource, covers: ["chokepoint.nowcast"] }] : []),
      ...(context ? [{ covers: ["context"], label: CONTEXT_LABEL }] : []),
      ...(context?.otherCounts ? [{ covers: ["context.otherCounts"], ...OTHER_COUNTS_SOURCE }] : []),
    ],
    matched: { query: name, chokepoint: c.name, via: hit.alias, ...(others.length ? { alsoClose: others } : {}) },
    chokepoint: { ...chokepointRow(c), lat: c.lat, lon: c.lon },
    ...(context ? { context } : {}),
    window,
    seriesColumns: ["date", "transits", "tankers"],
    series,
  };
}

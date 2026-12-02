/**
 * `vessels(...)`: live ship positions from Open Waters AIS, through the same
 * upstream call, 20-second cache and per-instance call budget as GET
 * /api/vessels (lib/vessels-server.ts).
 *
 *   - by MMSI (up to 10): each vessel's last known position however old;
 *   - by name: Open Waters' search (a name prefix, at most 50 answers, most
 *     recently heard first, each with the place nearest it);
 *   - by IMO: Open Waters looks IMO numbers up only for feeder tokens, so an
 *     IMO is searched within an area when one is given, else tried as
 *     "IMO 1234567" and explained when refused;
 *   - by area: a named strait, canal, port or region (lib/desk/tools/places.ts)
 *     or an explicit box of at most 100 square degrees: counts by type and
 *     navigational status, tankers, the largest and any distressed vessels,
 *     top destinations and flags, and up to 30 vessels.
 *
 * AIS is what the volunteer and partner receivers in range heard: an area
 * answer has vessels heard in the last 30 minutes plus stopped ones (anchored,
 * moored, under 1 knot) heard up to 7 days ago. Ships out of receiver range or
 * with AIS off are missing, so counts are a floor, never complete coverage,
 * and there is no history here.
 */

import { CATEGORY_LABEL, CATEGORY_ORDER, type Vessel, type VesselCategory, type VesselsResponse } from "@/lib/vessels";
import { MAX_LIMIT, MAX_MMSI, VesselsError, fetchVessels, maxArea } from "@/lib/vessels-server";
import { boxArea, matchArea, parseBox, type Box } from "./places";
import { ToolError, round, type DeskToolContext } from "./util";

export const VESSELS_TOOL_NAME = "vessels";
export const VESSEL_LIST_MAX = 30;
const CATEGORIES = Object.keys(CATEGORY_LABEL) as VesselCategory[];
export { CATEGORIES as VESSEL_CATEGORIES };

const SOURCE_URL = "https://openwaters.io/ais/";
const STOPPED_KN = 1;
const RECENT_MS = 30 * 60_000;
export const AIS_NOTE =
  "Live AIS positions as Open Waters' receivers heard them at fetchedAt; not a historical record. An area includes vessels heard in the last 30 minutes and stopped ones (anchored, moored, under 1 knot) last heard up to 7 days ago. Ships out of receiver range or with AIS switched off are missing, so every count is a floor, not complete coverage.";

/** Distress or limited-manoeuvre statuses worth naming. */
const ALERT = /not under command|aground|restricted|constrained|sart/i;

export const stopped = (v: Vessel) => /anchor|moored|aground/i.test(v.navStatus ?? "") || (v.speed !== null && v.speed < STOPPED_KN);

function tally<T extends string>(items: T[], top: number): { value: T; count: number }[] {
  const m = new Map<T, number>();
  for (const x of items) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([value, count]) => ({ value, count }));
}

/** One vessel as the model reads it (empty fields left out). */
export function vesselRow(v: Vessel) {
  const row: Record<string, unknown> = {
    name: v.name ?? "(no name sent)",
    mmsi: v.mmsi,
    imo: v.imo,
    type: v.typeLabel,
    flag: v.flag,
    speedKn: v.speed === null ? null : round(v.speed, 1),
    navStatus: v.navStatus,
    destination: v.destination,
    eta: v.etaAt ? v.etaAt.slice(0, 16).replace("T", " ") : null,
    lengthM: v.length,
    draughtM: v.draught,
    lat: round(v.lat, 3),
    lon: round(v.lon, 3),
    near: v.near,
    seen: v.seen,
  };
  for (const k of Object.keys(row)) if (row[k] === null || row[k] === undefined) delete row[k];
  return row;
}

/** Largest first (by length), then the most recently heard. */
const bySize = (a: Vessel, b: Vessel) => (b.length ?? -1) - (a.length ?? -1) || (a.seen < b.seen ? 1 : a.seen > b.seen ? -1 : 0);

/** The area summary: counts by type and status, tankers, notable vessels, destinations and flags. Pure. */
export function summarizeVessels(vessels: Vessel[], now: number) {
  const byType: Record<string, number> = {};
  for (const c of CATEGORY_ORDER) {
    const n = vessels.filter((v) => v.category === c).length;
    if (n) byType[CATEGORY_LABEL[c]] = n;
  }
  const byNavStatus: Record<string, number> = {};
  for (const { value, count } of tally(vessels.map((v) => v.navStatus ?? "Not reported"), 12)) byNavStatus[value] = count;
  const tankers = vessels.filter((v) => v.category === "tanker");
  const status = (list: Vessel[]) => ({
    atAnchor: list.filter((v) => /anchor/i.test(v.navStatus ?? "")).length,
    moored: list.filter((v) => /moored/i.test(v.navStatus ?? "")).length,
    stopped: list.filter(stopped).length,
    underWay: list.filter((v) => !stopped(v)).length,
  });
  const notable = [...vessels].sort(bySize).slice(0, 5).filter((v) => v.length);
  const alerts = vessels.filter((v) => ALERT.test(v.navStatus ?? ""));
  const seen = vessels.map((v) => v.seen).sort();
  return {
    total: vessels.length,
    heardLast30Min: vessels.filter((v) => now - Date.parse(v.seen) <= RECENT_MS).length,
    newestReport: seen[seen.length - 1] ?? null,
    oldestReport: seen[0] ?? null,
    byType,
    byNavStatus,
    all: status(vessels),
    tankers: { total: tankers.length, ...status(tankers) },
    largest: notable.map((v) => ({ name: v.name, mmsi: v.mmsi, type: v.typeLabel, lengthM: v.length, flag: v.flag, navStatus: v.navStatus, destination: v.destination })),
    ...(alerts.length ? { alerts: alerts.slice(0, 5).map((v) => ({ name: v.name, mmsi: v.mmsi, type: v.typeLabel, navStatus: v.navStatus })) } : {}),
    topDestinations: tally(vessels.map((v) => v.destination?.toUpperCase().replace(/\s+/g, " ").trim()).filter((d): d is string => !!d), 8),
    topFlags: tally(vessels.map((v) => v.flag).filter((f): f is string => !!f), 8),
  };
}

export type ResolvedArea = { name: string; box: Box; kind: string; note?: string; matchedFrom?: string };

/** A named area or an explicit box, checked against the size cap. Throws ToolError with what to do instead. */
export function resolveArea(area: unknown, bbox: unknown, cap = maxArea()): ResolvedArea {
  if (bbox !== undefined && bbox !== null && bbox !== "") {
    const b = parseBox(bbox, cap);
    if (typeof b === "string") throw new ToolError(b);
    return { name: `Box ${b.join(", ")}`, box: b, kind: "box" };
  }
  const q = typeof area === "string" ? area.trim().slice(0, 80) : "";
  if (!q) throw new ToolError("Give mmsi, imo, name, area or bbox.");
  const hit = matchArea(q)[0];
  if (!hit) throw new ToolError(`No named area matches "${q}". Pass bbox [west, south, east, north] (at most ${cap} square degrees) or one of: ${AREA_HINT}.`);
  return { name: hit.item.name, box: hit.item.box, kind: hit.item.kind, ...(hit.item.note ? { note: hit.item.note } : {}), matchedFrom: q };
}

const AREA_HINT = "Strait of Hormuz, Bosporus, Suez Canal, Bab el-Mandeb, Red Sea, Panama Canal, Malacca Strait, Rotterdam, Singapore, Persian Gulf, Black Sea";

type Input = { mmsi?: unknown; imo?: unknown; name?: unknown; area?: unknown; bbox?: unknown; category?: unknown; limit?: number };

export function sourceOf(r: VesselsResponse) {
  return {
    source: { label: `Open Waters AIS live positions, fetched ${r.fetchedAt.slice(0, 16).replace("T", " ")} UTC`, url: SOURCE_URL, as_of: r.fetchedAt },
    fetchedAt: r.fetchedAt,
    attribution: r.attribution,
    coverage: AIS_NOTE,
  };
}

export function refused(e: unknown, what: string): never {
  if (e instanceof VesselsError) {
    if (e.status === 503 || e.status === 429) throw new ToolError("Open Waters' call budget is spent for the moment. Try again in a minute.");
    if (e.status === 400 || e.status === 403) throw new ToolError(`Open Waters refused ${what}: ${e.message.slice(0, 160)}`);
  }
  throw e;
}

export async function vesselsTool(input: Input, _ctx: DeskToolContext, signal: AbortSignal) {
  const limit = Math.min(VESSEL_LIST_MAX, Math.max(1, Math.round(input.limit ?? VESSEL_LIST_MAX)));
  const category = typeof input.category === "string" && input.category ? input.category.toLowerCase() : undefined;
  if (category && !CATEGORIES.includes(category as VesselCategory)) throw new ToolError(`category must be one of ${CATEGORIES.join(", ")}.`);
  const now = Date.now();
  const race = <T>(p: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const stop = () => reject(signal.reason ?? new DOMException("Timed out", "TimeoutError"));
      signal.addEventListener("abort", stop, { once: true });
      p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });

  // 1. By MMSI.
  const mmsiRaw = typeof input.mmsi === "number" ? String(input.mmsi) : typeof input.mmsi === "string" ? input.mmsi : "";
  if (mmsiRaw.trim()) {
    const list = [...new Set(mmsiRaw.split(/[\s,]+/).filter(Boolean))];
    if (list.length > MAX_MMSI || list.some((s) => !/^\d{9}$/.test(s))) throw new ToolError(`mmsi is up to ${MAX_MMSI} nine-digit MMSI numbers, comma separated.`);
    const r = await race(fetchVessels({ bbox: null, mmsi: list.map(Number) })).catch((e) => refused(e, "the MMSI lookup"));
    return {
      ...sourceOf(r),
      query: { mmsi: list },
      found: r.vessels.length,
      ...(r.vessels.length < list.length ? { notFound: list.filter((m) => !r.vessels.some((v) => String(v.mmsi) === m)) } : {}),
      vessels: r.vessels.map(vesselRow),
    };
  }

  const imo = typeof input.imo === "number" ? Math.round(input.imo) : typeof input.imo === "string" && /^\d{7}$/.test(input.imo.trim()) ? Number(input.imo.trim()) : undefined;
  if (input.imo !== undefined && (imo === undefined || imo < 1_000_000 || imo > 9_999_999)) throw new ToolError("imo is a seven-digit IMO number.");
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
  const hasArea = (typeof input.area === "string" && input.area.trim() !== "") || (input.bbox !== undefined && input.bbox !== null && input.bbox !== "");

  // 2. By name (Open Waters' search), optionally kept to an area.
  if (name && !(imo && hasArea)) {
    if (name.length < 2) throw new ToolError("name needs at least 2 characters.");
    const area = hasArea ? resolveArea(input.area, input.bbox) : null;
    const r = await race(fetchVessels({ bbox: null, q: name }, 50)).catch((e) => refused(e, "the name search"));
    const inBox = (v: Vessel) => !area || (v.lon >= area.box[0] && v.lon <= area.box[2] && v.lat >= area.box[1] && v.lat <= area.box[3]);
    const hits = r.vessels.filter((v) => inBox(v) && (!category || v.category === category));
    return {
      ...sourceOf(r),
      query: { name, ...(area ? { area: area.name, bbox: area.box } : {}), ...(category ? { category } : {}) },
      method: "Open Waters name search: names that start with the text (case-insensitive), at most 50, most recently heard first, each with its last known position however old (see seen).",
      found: hits.length,
      ...(r.total >= 50 ? { note: "Open Waters returned its maximum of 50; a longer name narrows it." } : {}),
      vessels: hits.slice(0, limit).map(vesselRow),
    };
  }

  // 3. By IMO without an area: only feeder tokens may search IMO numbers.
  if (imo && !hasArea) {
    const r = await race(fetchVessels({ bbox: null, q: `IMO ${imo}` }, 10)).catch((e) => {
      if (e instanceof VesselsError && (e.status === 403 || e.status === 400))
        throw new ToolError(`Open Waters looks up IMO numbers only for feeder and partner tokens, which Falcon does not have. Search by the ship's name or MMSI, or give an area to look for IMO ${imo} in.`);
      return refused(e, "the IMO lookup");
    });
    const hits = r.vessels.filter((v) => v.imo === imo);
    return { ...sourceOf(r), query: { imo }, found: hits.length, vessels: hits.slice(0, limit).map(vesselRow) };
  }

  // 4. By area (with an IMO, the vessels in it that report that IMO).
  const area = resolveArea(input.area, input.bbox);
  const r = await race(fetchVessels({ bbox: area.box }, MAX_LIMIT)).catch((e) => refused(e, "the area"));
  const all = r.vessels;
  const areaInfo = { name: area.name, kind: area.kind, bbox: area.box, squareDegrees: round(boxArea(area.box), 1), ...(area.note ? { note: area.note } : {}), ...(area.matchedFrom ? { matchedFrom: area.matchedFrom } : {}) };
  if (imo) {
    const hits = all.filter((v) => v.imo === imo);
    return { ...sourceOf(r), query: { imo }, area: areaInfo, searched: all.length, found: hits.length, vessels: hits.slice(0, limit).map(vesselRow) };
  }
  const listed = (category ? all.filter((v) => v.category === category) : [...all]).sort(bySize);
  return {
    ...sourceOf(r),
    area: areaInfo,
    ...(r.truncated ? { truncated: "Open Waters capped this answer; the area holds more vessels than listed and counted here." } : {}),
    summary: summarizeVessels(all, now),
    definitions: "stopped: at anchor, moored, aground or under 1 knot; underWay: the rest. A vessel's navStatus is what its crew last set and can lag its speed.",
    list: { ...(category ? { category } : {}), sortedBy: "length, largest first", shown: Math.min(limit, listed.length), of: listed.length },
    vessels: listed.slice(0, limit).map(vesselRow),
  };
}

/**
 * Maps Falcon AI shows inside its answers (the `show_map` tool,
 * lib/desk/tools/map.ts): a snapshot of the live vessels in an area, taken on
 * the server from Open Waters AIS when the tool runs and kept with the reply,
 * so reopening an old reply shows the ships of that moment, not today's.
 *
 * Pure, with no server imports: the route builds the spec with it, and the
 * client (lab/sessions.ts) re-checks a spec read back from session storage
 * with `normalizeMap`. A spec that passes comes back in the same shape, so
 * normalizing twice is a no-op.
 */

import { CATEGORY_LABEL, CATEGORY_ORDER, type VesselCategory } from "@/lib/vessels";

/** Caps: what a chat-width map can show, and what fits in session storage. */
export const MAP_LIMITS = {
  /** Vessels kept in one snapshot (the most recently heard when the area holds more). */
  vessels: 400,
  highlight: 20,
  title: 100,
  area: 80,
  text: 40,
  attribution: 8,
  attributionChars: 400,
} as const;

export type MapBox = [west: number, south: number, east: number, north: number];

/** One vessel as the map draws it. `hdg`: the heading, else the course when moving; null draws a dot. */
export type MapVessel = {
  mmsi: number;
  name: string | null;
  category: VesselCategory;
  /** The type as a label ("Tanker, hazardous A"). */
  type: string;
  /** ISO 3166 alpha-2. */
  flag: string | null;
  lat: number;
  lon: number;
  hdg: number | null;
  /** Knots. */
  speed: number | null;
  destination: string | null;
  navStatus: string | null;
  /** When the last report was heard, ISO 8601. */
  seen: string;
  highlight?: true;
};

export const MAP_STATUS = ["moving", "stopped"] as const;
export type MapStatus = (typeof MAP_STATUS)[number];

export type MapSpec = {
  kind: "vessels";
  title: string;
  area: { name: string; bbox: MapBox };
  /** When Open Waters answered (the snapshot's time), ISO 8601. */
  asOf: string;
  filter?: { category?: VesselCategory; status?: MapStatus };
  /** MMSIs asked to be highlighted (found or not). */
  highlight?: number[];
  /** Vessels in the area that match the filter; `vessels` holds at most MAP_LIMITS.vessels of them. */
  total: number;
  /** True when Open Waters capped its answer, so the area holds more than `total`. */
  truncated?: boolean;
  vessels: MapVessel[];
  /** Credit lines for the sources in the snapshot (Open Waters' per-source attribution, the ODbL notice). */
  attribution: string[];
};

const CATEGORIES = new Set<string>(CATEGORY_ORDER);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown, max: number = MAP_LIMITS.text): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const iso = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v.slice(0, 40) : null);
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

function cleanBox(v: unknown): MapBox | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(finite)) return null;
  const [w, s, e, n] = v as number[];
  if (w! < -180 || e! > 180 || s! < -90 || n! > 90 || w! >= e! || s! >= n!) return null;
  return [w!, s!, e!, n!];
}

function cleanVessel(v: unknown): MapVessel | null {
  if (!isObj(v)) return null;
  const { mmsi, lat, lon } = v;
  if (!finite(mmsi) || !Number.isInteger(mmsi) || mmsi <= 0 || mmsi > 999_999_999) return null;
  if (!finite(lat) || !finite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const seen = iso(v.seen);
  if (!seen) return null;
  const category = typeof v.category === "string" && CATEGORIES.has(v.category) ? (v.category as VesselCategory) : "other";
  const hdg = finite(v.hdg) && v.hdg >= 0 && v.hdg < 360 ? round(v.hdg, 0) : null;
  const speed = finite(v.speed) && v.speed >= 0 && v.speed < 102.3 ? round(v.speed, 1) : null;
  const flag = typeof v.flag === "string" && /^[A-Z]{2}$/.test(v.flag) ? v.flag : null;
  return {
    mmsi,
    name: text(v.name),
    category,
    type: text(v.type) ?? CATEGORY_LABEL[category],
    flag,
    lat: round(lat, 5),
    lon: round(lon, 5),
    hdg,
    speed,
    destination: text(v.destination),
    navStatus: text(v.navStatus, 60),
    seen,
    ...(v.highlight === true ? { highlight: true as const } : {}),
  };
}

export type MapCheck = { ok: true; spec: MapSpec } | { ok: false; error: string };

/** Checks a map spec (from the tool, or read back from storage): known shape, vessels inside the caps, junk dropped. */
export function normalizeMap(v: unknown): MapCheck {
  if (!isObj(v) || v.kind !== "vessels") return { ok: false, error: "Not a vessel map." };
  const title = text(v.title, MAP_LIMITS.title);
  if (!title) return { ok: false, error: "A map needs a title." };
  const area = isObj(v.area) ? v.area : null;
  const name = text(area?.name, MAP_LIMITS.area);
  const bbox = cleanBox(area?.bbox);
  if (!name || !bbox) return { ok: false, error: "A map needs an area with a box." };
  const asOf = iso(v.asOf);
  if (!asOf) return { ok: false, error: "A map needs its snapshot time." };
  const vessels = (Array.isArray(v.vessels) ? v.vessels : []).slice(0, MAP_LIMITS.vessels).map(cleanVessel).filter((x): x is MapVessel => x !== null);
  const f = isObj(v.filter) ? v.filter : {};
  const category = typeof f.category === "string" && CATEGORIES.has(f.category) ? (f.category as VesselCategory) : undefined;
  const status = (MAP_STATUS as readonly unknown[]).includes(f.status) ? (f.status as MapStatus) : undefined;
  const highlight = Array.isArray(v.highlight) ? v.highlight.filter((m): m is number => finite(m) && Number.isInteger(m) && m > 0 && m <= 999_999_999).slice(0, MAP_LIMITS.highlight) : [];
  const attribution = (Array.isArray(v.attribution) ? v.attribution : []).map((a) => text(a, MAP_LIMITS.attributionChars)).filter((a): a is string => !!a).slice(0, MAP_LIMITS.attribution);
  const total = finite(v.total) && v.total >= vessels.length ? Math.round(v.total) : vessels.length;
  return {
    ok: true,
    spec: {
      kind: "vessels",
      title,
      area: { name, bbox },
      asOf,
      ...(category || status ? { filter: { ...(category ? { category } : {}), ...(status ? { status } : {}) } } : {}),
      ...(highlight.length ? { highlight } : {}),
      total,
      ...(v.truncated === true ? { truncated: true } : {}),
      vessels,
      attribution,
    },
  };
}

/** "14:05 UTC, 2 Dec 2026" from an ISO time. */
export function snapshotTime(isoTime: string): string {
  const d = new Date(isoTime);
  if (!Number.isFinite(d.getTime())) return isoTime;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC, ${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The card's caption: "Open Waters AIS snapshot, 14:05 UTC, 2 Dec 2026, 212 vessels" (or "400 of 1,120 vessels"). */
export function mapCaption(spec: MapSpec): string {
  const n = spec.vessels.length.toLocaleString("en-US");
  const count = spec.total > spec.vessels.length ? `${n} of ${spec.total.toLocaleString("en-US")} vessels (the most recently heard)` : `${n} ${spec.vessels.length === 1 ? "vessel" : "vessels"}`;
  return `Open Waters AIS snapshot, ${snapshotTime(spec.asOf)}, ${count}`;
}

/** Counts by type label, largest first (for the model's result and the history context). */
export function countByType(vessels: readonly MapVessel[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of CATEGORY_ORDER) {
    const n = vessels.filter((v) => v.category === c).length;
    if (n) out[CATEGORY_LABEL[c]] = n;
  }
  return out;
}

/** One line on what a map showed, for the model (history context) and the tool row. */
export function describeMap(spec: MapSpec): string {
  const types = Object.entries(countByType(spec.vessels))
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
  const filter = [spec.filter?.category ? `${CATEGORY_LABEL[spec.filter.category].toLowerCase()} only` : "", spec.filter?.status ? `${spec.filter.status} only` : ""].filter(Boolean).join(", ");
  return `${spec.area.name} [${spec.area.bbox.join(", ")}]${filter ? ` (${filter})` : ""}: ${mapCaption(spec)}${types ? `; by type: ${types}` : ""}${spec.highlight?.length ? `; highlighted MMSI ${spec.highlight.join(", ")}` : ""}.`;
}

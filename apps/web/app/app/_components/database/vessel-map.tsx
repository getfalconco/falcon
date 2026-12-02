"use client";

import type { ExpressionSpecification, GeoJSONSource, Map as MlMap, MapGeoJSONFeature, SymbolLayerSpecification } from "maplibre-gl";
import { CATEGORY_COLOR, CATEGORY_LABEL, CATEGORY_ORDER, navStatusLabel, vesselCategory, vesselTypeLabel, type Vessel, type VesselCategory } from "@/lib/vessels";
import type { ChokepointsResponse } from "@/lib/chokepoints/stats";
import { MONO } from "../parts";

/**
 * The vessel map pieces shared by the Database workspace's Vessels view
 * (VesselsView.tsx) and the maps Falcon AI shows in a reply
 * (lab/VesselSnapshotMap.tsx): the OpenFreeMap styles (light and dark), Open
 * Waters' vessel vector tiles and their credit lines, the canvas arrow and dot
 * markers coloured by type and rotated by heading, the IMF PortWatch
 * chokepoint points, the theme watch, the legend and formatting. Only types
 * come from maplibre-gl here; the callers load the library itself lazily.
 */

export const STYLE = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
export const TILES = "https://ais.openwaters.io/v1/vessels/tiles/{z}/{x}/{y}?kind=vessel";
/** The tiles' source layer, and our source id for them. */
export const TILE_LAYER = "vessels";
export const TILE_SOURCE = "vessels";
export const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
/** Every Open Waters source's credit line (openwaters.io/ais/#license), in the map's attribution control. */
export const DATA_CREDIT = [
  `Vessels: ${link("https://openwaters.io/ais/", "Open Waters AIS")}`,
  `Contains information from the Open Waters AIS volunteer database (${link("https://opendatacommons.org/licenses/odbl/", "ODbL")})`,
  `${link("https://www.aishub.net", "AISHub")} contributors`,
  "aisstream.io",
  "Data delivered by BarentsWatch",
  `Contains data under the Norwegian licence for Open Government data (${link("https://data.norge.no/nlod/en/2.0", "NLOD")}) distributed by the Norwegian Coastal Administration`,
  `Source: Fintraffic / digitraffic.fi, license ${link("https://creativecommons.org/licenses/by/4.0/", "CC 4.0 BY")}`,
].join(". ");

/* ---------------------------------------------------------------- the Vessels view's saved place */

const VIEW_KEY = "falcon.database.vessels.v2";
export type VesselsSaved = { view?: "map" | "table"; center?: [number, number]; zoom?: number };

export function readVesselsSaved(): VesselsSaved {
  try {
    const s = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") as VesselsSaved;
    return s && typeof s === "object" ? s : {};
  } catch {
    return {};
  }
}

export function writeVesselsSaved(patch: VesselsSaved) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ ...readVesselsSaved(), ...patch }));
  } catch {
    // Storage blocked: the view lasts for this visit.
  }
}

/* ---------------------------------------------------------------- theme */

export function isDark(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

/** Restyles the map when the site theme flips (the style drops our layers; callers re-add them on style.load). Returns the stop function. */
export function watchTheme(map: MlMap): () => void {
  let dark = isDark();
  const observer = new MutationObserver(() => {
    const next = isDark();
    if (next === dark) return;
    dark = next;
    map.setStyle(dark ? STYLE.dark : STYLE.light, { diff: false });
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/* ---------------------------------------------------------------- formatting */

const REGION = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

export function flagName(code: string | null): string {
  if (!code) return "";
  try {
    return REGION?.of(code) ?? code;
  } catch {
    return code;
  }
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

const UTC = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const utc = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${UTC.format(t)} UTC` : "";
};

export const knots = (v: number | null) => (v === null ? "" : `${v.toFixed(1)} kn`);
export const deg = (v: number | null) => (v === null ? "" : `${Math.round(v)}°`);

/* ---------------------------------------------------------------- tiles */

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A vessel from a tile feature's fields (no IMO, destination or ETA in tiles). */
export function fromTile(f: MapGeoJSONFeature, now: number): Vessel | null {
  const p = f.properties ?? {};
  const mmsi = num(p.mmsi);
  if (mmsi === null || f.geometry.type !== "Point") return null;
  const [lon, lat] = f.geometry.coordinates as [number, number];
  const type = num(p.type);
  const heading = num(p.heading);
  const age = num(p.age_s) ?? 0;
  return {
    mmsi,
    imo: null,
    name: text(p.name),
    callsign: null,
    type,
    typeLabel: vesselTypeLabel(type),
    category: vesselCategory(type),
    flag: text(p.flag),
    lat,
    lon,
    speed: num(p.sog),
    course: num(p.cog),
    heading: heading !== null && heading < 360 ? heading : null,
    navStatus: navStatusLabel(num(p.nav_status)),
    destination: null,
    eta: null,
    etaAt: null,
    length: num(p.length) || null,
    beam: num(p.beam) || null,
    draught: null,
    seen: new Date(now - age * 1000).toISOString(),
    source: text(p.source),
  };
}

/** vesselCategory() (lib/vessels.ts) as a style expression on the tile's ITU type. */
const TYPE = ["coalesce", ["get", "type"], -1] as ExpressionSpecification;
const within = (lo: number, hi: number) => ["all", [">=", TYPE, lo], ["<=", TYPE, hi]] as ExpressionSpecification;
const CATEGORY_EXPR = [
  "case",
  within(70, 79),
  "cargo",
  within(80, 89),
  "tanker",
  within(60, 69),
  "passenger",
  ["==", TYPE, 30],
  "fishing",
  ["any", ["==", TYPE, 36], ["==", TYPE, 37]],
  "pleasure",
  within(40, 49),
  "highspeed",
  ["any", within(31, 35), within(50, 59)],
  "service",
  "other",
] as ExpressionSpecification;
/** An arrow when the vessel has a heading or is moving with a course, else a dot. */
const SHAPE_EXPR = [
  "case",
  ["has", "heading"],
  "arrow",
  ["all", ["has", "cog"], [">=", ["coalesce", ["get", "sog"], 0], 0.5]],
  "arrow",
  "dot",
] as ExpressionSpecification;

/* ---------------------------------------------------------------- map icons */

const ICON_PX = 2;

/** The marker image id for a category and shape ("v-tanker-arrow"); addIcon draws it when the map asks. */
export const iconId = (category: VesselCategory, shape: "arrow" | "dot") => `v-${category}-${shape}`;

/** A boat arrow pointing up, or a dot, in the category colour with a contrasting rim. */
function drawIcon(shape: "arrow" | "dot", fill: string, rim: string): ImageData {
  const size = 22 * ICON_PX;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(ICON_PX, ICON_PX);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = rim;
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (shape === "arrow") {
    ctx.moveTo(11, 2);
    ctx.lineTo(17, 18);
    ctx.lineTo(11, 15);
    ctx.lineTo(5, 18);
    ctx.closePath();
  } else {
    ctx.arc(11, 11, 4.5, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

/** Draws a marker image the map asks for (map.on("styleimagemissing", (e) => addIcon(map, e.id))). */
export function addIcon(map: MlMap, id: string) {
  const m = id.match(/^v-([a-z]+)-(arrow|dot)$/);
  if (!m || map.hasImage(id)) return;
  const cat = m[1] as VesselCategory;
  map.addImage(id, drawIcon(m[2] as "arrow" | "dot", CATEGORY_COLOR[cat] ?? CATEGORY_COLOR.other, isDark() ? "#0d0f12" : "#ffffff"), { pixelRatio: ICON_PX });
}

export const mmsiFilter = (mmsi: number | null) => ["==", ["get", "mmsi"], mmsi ?? -1] as ExpressionSpecification;

/** The ring around a selected (or highlighted) vessel. */
export const ringPaint = (dark: boolean, radius = 15) => ({ "circle-radius": radius, "circle-color": "rgba(0,0,0,0)", "circle-stroke-width": 2.5, "circle-stroke-color": dark ? "#ffffff" : "#111827" });

/** The vessel markers' symbol layout and paint: `icon` picks the image, `rotate` the bearing; names from zoom 11. */
export function vesselSymbol(dark: boolean, icon: ExpressionSpecification, rotate: ExpressionSpecification): Pick<SymbolLayerSpecification, "layout" | "paint"> {
  return {
    layout: {
      "icon-image": icon,
      "icon-rotate": rotate,
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 0, 0.5, 4, 0.62, 8, 0.85, 13, 1.15],
      "text-field": ["step", ["zoom"], "", 11, ["coalesce", ["get", "name"], ""]],
      "text-font": ["Noto Sans Regular"],
      "text-size": 11,
      "text-offset": [0, 1.3],
      "text-anchor": "top",
      "text-optional": true,
    },
    paint: {
      "text-color": dark ? "#d5dae1" : "#334155",
      "text-halo-color": dark ? "rgba(13,15,18,0.85)" : "rgba(255,255,255,0.9)",
      "text-halo-width": 1.2,
    },
  };
}

/** The live tile layers' ids (selection ring, markers). */
export const TILE_LAYERS = { selected: "vessel-selected", points: "vessel-points" } as const;

/** The live vessel tiles: source and layers; the style drops them whenever it changes (theme), so this runs on every style load. */
export function addTileLayers(map: MlMap, selected: number | null, before?: string) {
  if (map.getSource(TILE_SOURCE)) return;
  const dark = isDark();
  map.addSource(TILE_SOURCE, { type: "vector", tiles: [TILES], minzoom: 0, maxzoom: 14, attribution: DATA_CREDIT });
  const at = before && map.getLayer(before) ? before : undefined;
  map.addLayer({ id: TILE_LAYERS.selected, type: "circle", source: TILE_SOURCE, "source-layer": TILE_LAYER, filter: mmsiFilter(selected), paint: ringPaint(dark) }, at);
  map.addLayer(
    {
      id: TILE_LAYERS.points,
      type: "symbol",
      source: TILE_SOURCE,
      "source-layer": TILE_LAYER,
      ...vesselSymbol(dark, ["concat", "v-", CATEGORY_EXPR, "-", SHAPE_EXPR] as ExpressionSpecification, ["coalesce", ["get", "hdg"], 0] as ExpressionSpecification),
    },
    at,
  );
}

/** Takes the live tile layers and source off the map. */
export function removeTileLayers(map: MlMap) {
  for (const id of [TILE_LAYERS.points, TILE_LAYERS.selected]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(TILE_SOURCE)) map.removeSource(TILE_SOURCE);
}

/* ---------------------------------------------------------------- chokepoints */

export const CHOKE_SOURCE = "chokepoints";
export type ChokeCollection = {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: { id: string; name: string } }[];
};

function iris(): string {
  const v = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--f-iris").trim();
  return v ? `rgb(${v.split(/\s+/).join(",")})` : "#5b4bdb";
}

/** The chokepoint points and labels, above the vessels; like the vessel layers, again on every style load. */
export function addChokepoints(map: MlMap, data: ChokeCollection | null) {
  if (!data) return;
  // Before the first style load (data came first) this throws; the style.load handler adds them then.
  try {
    const existing = map.getSource(CHOKE_SOURCE) as GeoJSONSource | undefined;
    if (existing) existing.setData(data);
    else addChokepointLayers(map, data);
  } catch {
    // Style not ready yet.
  }
}

function addChokepointLayers(map: MlMap, data: ChokeCollection) {
  const dark = isDark();
  map.addSource(CHOKE_SOURCE, { type: "geojson", data, promoteId: "id", attribution: `Chokepoints: ${link("https://portwatch.imf.org", "IMF PortWatch")}` });
  map.addLayer({
    id: "chokepoint-points",
    type: "circle",
    source: CHOKE_SOURCE,
    paint: {
      "circle-radius": ["case", ["any", ["boolean", ["feature-state", "hover"], false], ["boolean", ["feature-state", "selected"], false]], 9, 6.5],
      "circle-color": iris(),
      "circle-stroke-width": ["case", ["boolean", ["feature-state", "selected"], false], 3, 2],
      "circle-stroke-color": dark ? "#0d0f12" : "#ffffff",
    },
  });
  map.addLayer({
    id: "chokepoint-labels",
    type: "symbol",
    source: CHOKE_SOURCE,
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 12,
      "text-offset": [0, 0.95],
      "text-anchor": "top",
    },
    paint: {
      "text-color": iris(),
      "text-halo-color": dark ? "rgba(13,15,18,0.9)" : "rgba(255,255,255,0.95)",
      "text-halo-width": 1.4,
    },
  });
}

export const CHOKE_LAYERS = ["chokepoint-points", "chokepoint-labels"];
/** The popup's own box goes; the card inside carries the look. Over the vessel card (z-10), under the table (z-20). */
export const POPUP_CLASS =
  "z-[15] [&_.maplibregl-popup-content]:!rounded-none [&_.maplibregl-popup-content]:!bg-transparent [&_.maplibregl-popup-content]:!p-0 [&_.maplibregl-popup-content]:!shadow-none [&_.maplibregl-popup-tip]:!hidden";

/** GET /api/chokepoints once a visit (the CDN keeps it for an hour); a failed read is tried again next time. */
let chokeData: Promise<ChokepointsResponse | null> | null = null;
export function loadChokepointData(): Promise<ChokepointsResponse | null> {
  chokeData ??= fetch("/api/chokepoints?days=90")
    .then((r) => (r.ok ? (r.json() as Promise<ChokepointsResponse>) : null))
    .catch(() => null)
    .then((body) => {
      if (!body?.chokepoints) chokeData = null;
      return body?.chokepoints ? body : null;
    });
  return chokeData;
}

export function toCollection(data: ChokepointsResponse): ChokeCollection {
  return {
    type: "FeatureCollection",
    features: data.chokepoints
      .filter((c) => c.lat !== null && c.lon !== null)
      .map((c) => ({ type: "Feature", geometry: { type: "Point", coordinates: [c.lon!, c.lat!] }, properties: { id: c.id, name: c.name } })),
  };
}

/* ---------------------------------------------------------------- legend and detail rows */

/** The marker colours by type. `overlay`: the Vessels view's box over the map; else a wrapped row (under a map in a reply). */
export function VesselLegend({ categories = CATEGORY_ORDER, overlay = true }: { categories?: VesselCategory[]; overlay?: boolean }) {
  const list = CATEGORY_ORDER.filter((c) => categories.includes(c));
  return (
    <div
      className={
        overlay
          ? "pointer-events-none absolute left-2 top-2 hidden flex-col gap-1 rounded-md bg-surface/90 px-2.5 py-2 text-[11px] text-quiet shadow-sm backdrop-blur md:flex"
          : "flex flex-wrap items-center gap-x-3 gap-y-1 text-fs-11.5 leading-fs-16 text-quiet"
      }
      aria-label="Vessel types"
    >
      {list.map((c) => (
        <span key={c} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLOR[c] }} />
          {CATEGORY_LABEL[c]}
        </span>
      ))}
    </div>
  );
}

/** One label and value line of a vessel card; empty values are left out. */
export function DetailRow({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px]">
      <dt className="shrink-0 text-quiet">{label}</dt>
      <dd className="min-w-0 truncate text-right text-fore" style={mono ? { fontFamily: MONO } : undefined}>
        {value}
      </dd>
    </div>
  );
}

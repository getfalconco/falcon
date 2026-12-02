"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import type { GeoJSONSource, Map as MlMap, MapLayerMouseEvent } from "maplibre-gl";
import { Crosshair, RotateCw, X } from "lucide-react";
import { SortHeader, Table20, type Table20Action, type Table20ColumnMeta } from "@/components/ui/table-20";
import { Button } from "@/components/ui/table-20-utils/button";
import {
  ANON_MAX_AREA,
  CATEGORY_COLOR,
  CATEGORY_LABEL,
  CATEGORY_ORDER,
  type Vessel,
  type VesselCategory,
  type VesselsResponse,
} from "@/lib/vessels";
import { MONO } from "../parts";
import { CardHeader } from "../shell/ui";

/**
 * The Database workspace's Vessels view: live AIS positions from Open Waters
 * (GET /api/vessels) on a MapLibre map with OpenFreeMap tiles, or the same
 * vessels in a table. The map loads the visible box (snapped to a grid so
 * nearby views share the CDN's cached answers) half a second after it stops
 * moving and again every minute while the page is visible. Views larger than
 * the server's area limit ask to zoom in. Markers point along the heading
 * (or the course when there is none), coloured by vessel type; a vessel
 * without either is a dot. Below zoom 7 they gather into clusters.
 */

type View = "map" | "table";
type Status = { kind: "idle" | "loading" | "zoom" | "error"; text?: string };

const VIEW_KEY = "falcon.database.vessels.v1";
const STYLE = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const START = { center: [3.4, 51.7] as [number, number], zoom: 7.2 };
const LIMIT = 3000;
const REFRESH_MS = 60_000;
const SOURCE = "vessels";
const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
/** Every Open Waters source's credit line (openwaters.io/ais/#license), in the map's attribution control. */
const DATA_CREDIT = [
  `Vessels: ${link("https://openwaters.io/ais/", "Open Waters AIS")}`,
  `Contains information from the Open Waters AIS volunteer database (${link("https://opendatacommons.org/licenses/odbl/", "ODbL")})`,
  `${link("https://www.aishub.net", "AISHub")} contributors`,
  "aisstream.io",
  "Data delivered by BarentsWatch",
  `Contains data under the Norwegian licence for Open Government data (${link("https://data.norge.no/nlod/en/2.0", "NLOD")}) distributed by the Norwegian Coastal Administration`,
  `Source: Fintraffic / digitraffic.fi, license ${link("https://creativecommons.org/licenses/by/4.0/", "CC 4.0 BY")}`,
].join(". ");

type Point = { type: "Point"; coordinates: [number, number] };
type FeatureCollection = { type: "FeatureCollection"; features: { type: "Feature"; geometry: Point; properties: Record<string, string | number> }[] };

type Saved = { view?: View; center?: [number, number]; zoom?: number };

function readSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") as Saved;
    return s && typeof s === "object" ? s : {};
  } catch {
    return {};
  }
}

function writeSaved(patch: Saved) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ ...readSaved(), ...patch }));
  } catch {
    // Storage blocked: the view lasts for this visit.
  }
}

function isDark(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

/* ---------------------------------------------------------------- formatting */

const REGION = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

function flagName(code: string | null): string {
  if (!code) return "";
  try {
    return REGION?.of(code) ?? code;
  } catch {
    return code;
  }
}

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

const UTC = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const utc = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${UTC.format(t)} UTC` : "";
};

const knots = (v: number | null) => (v === null ? "" : `${v.toFixed(1)} kn`);
const deg = (v: number | null) => (v === null ? "" : `${Math.round(v)}°`);


/* ---------------------------------------------------------------- map icons */

const ICON_PX = 2;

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

function addIcon(map: MlMap, id: string) {
  const m = id.match(/^v-([a-z]+)-(arrow|dot)$/);
  if (!m || map.hasImage(id)) return;
  const cat = m[1] as VesselCategory;
  map.addImage(id, drawIcon(m[2] as "arrow" | "dot", CATEGORY_COLOR[cat] ?? CATEGORY_COLOR.other, isDark() ? "#0d0f12" : "#ffffff"), { pixelRatio: ICON_PX });
}

function toGeoJSON(vessels: Vessel[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: vessels.map((v) => {
      const moving = v.speed !== null && v.speed >= 0.5;
      const rot = v.heading ?? (moving ? v.course : null);
      return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [v.lon, v.lat] },
        properties: { mmsi: v.mmsi, name: v.name ?? "", cat: v.category, shape: rot === null ? "dot" : "arrow", rot: rot ?? 0 },
      };
    }),
  };
}

/** Our source and layers; the style drops them whenever it changes (theme), so this runs on every style load. */
function addLayers(map: MlMap, data: FeatureCollection, selected: number | null) {
  if (map.getSource(SOURCE)) return;
  const dark = isDark();
  map.addSource(SOURCE, { type: "geojson", data, cluster: true, clusterMaxZoom: 6, clusterRadius: 36, attribution: DATA_CREDIT });
  map.addLayer({
    id: "vessel-clusters",
    type: "circle",
    source: SOURCE,
    filter: ["has", "point_count"],
    paint: {
      "circle-color": dark ? "#3a4250" : "#33415c",
      "circle-opacity": 0.85,
      "circle-radius": ["step", ["get", "point_count"], 13, 50, 17, 300, 22, 1000, 27],
      "circle-stroke-width": 2,
      "circle-stroke-color": dark ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.9)",
    },
  });
  map.addLayer({
    id: "vessel-cluster-count",
    type: "symbol",
    source: SOURCE,
    filter: ["has", "point_count"],
    layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 11.5, "text-allow-overlap": true },
    paint: { "text-color": "#ffffff" },
  });
  map.addLayer({
    id: "vessel-selected",
    type: "circle",
    source: SOURCE,
    filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "mmsi"], selected ?? -1]],
    paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)", "circle-stroke-width": 2.5, "circle-stroke-color": dark ? "#ffffff" : "#111827" },
  });
  map.addLayer({
    id: "vessel-points",
    type: "symbol",
    source: SOURCE,
    filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["concat", "v-", ["get", "cat"], "-", ["get", "shape"]],
      "icon-rotate": ["get", "rot"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.7, 9, 0.9, 13, 1.15],
      "text-field": ["step", ["zoom"], "", 11, ["get", "name"]],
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
  });
}

/* ---------------------------------------------------------------- bbox */

type Box = [number, number, number, number];
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);
const clampBox = (b: Box): Box => [Math.max(-180, b[0]), Math.max(-90, b[1]), Math.min(180, b[2]), Math.min(90, b[3])];

/** The visible box grown outward to a grid, so small pans reuse a cached answer; null when it is too large. */
function requestBox(map: MlMap, maxArea: number): Box | null {
  const b = map.getBounds();
  const raw = clampBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
  if (raw[0] >= raw[2] || raw[1] >= raw[3] || area(raw) > maxArea) return null;
  const span = Math.max(raw[2] - raw[0], raw[3] - raw[1]);
  const step = span > 12 ? 2 : span > 6 ? 1 : span > 2.5 ? 0.5 : span > 1 ? 0.25 : 0.1;
  const snap = (v: number, up: boolean) => Math.round((up ? Math.ceil(v / step) : Math.floor(v / step)) * step * 1000) / 1000;
  const snapped = clampBox([snap(raw[0], false), snap(raw[1], false), snap(raw[2], true), snap(raw[3], true)]);
  if (area(snapped) <= maxArea) return snapped;
  const r2 = (v: number, up: boolean) => (up ? Math.ceil(v * 100) : Math.floor(v * 100)) / 100;
  const fine = clampBox([r2(raw[0], false), r2(raw[1], false), r2(raw[2], true), r2(raw[3], true)]);
  return area(fine) <= maxArea ? fine : raw;
}

/* ---------------------------------------------------------------- view */

export function VesselsView() {
  const [view, setView] = useState<View>("map");
  const [data, setData] = useState<VesselsResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const dataRef = useRef<FeatureCollection>({ type: "FeatureCollection", features: [] });
  const selectedRef = useRef<number | null>(null);
  const maxArea = useRef(ANON_MAX_AREA);
  const abort = useRef<AbortController | null>(null);
  const lastBox = useRef<string>("");

  useEffect(() => {
    const saved = readSaved();
    if (saved.view === "table") setView("table");
  }, []);

  const load = useCallback(async (force = false) => {
    const map = mapRef.current;
    if (!map) return;
    const box = requestBox(map, maxArea.current);
    if (!box) {
      abort.current?.abort();
      lastBox.current = "";
      setStatus({ kind: "zoom", text: "Zoom in to load vessels" });
      return;
    }
    const key = box.join(",");
    if (!force && key === lastBox.current) return setStatus((s) => (s.kind === "zoom" ? { kind: "idle" } : s));
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStatus({ kind: "loading" });
    try {
      const res = await fetch(`/api/vessels?bbox=${key}&limit=${LIMIT}`, { signal: ctrl.signal });
      const body = (await res.json().catch(() => null)) as (VesselsResponse & { error?: string; maxArea?: number }) | null;
      if (typeof body?.maxArea === "number") maxArea.current = body.maxArea;
      if (!res.ok || !body?.vessels) throw new Error(body?.error ?? `Could not load vessels (HTTP ${res.status})`);
      if (ctrl.signal.aborted) return;
      lastBox.current = key;
      dataRef.current = toGeoJSON(body.vessels);
      (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(dataRef.current);
      setData(body);
      setNow(Date.now());
      setStatus({ kind: "idle" });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setStatus({ kind: "error", text: e instanceof Error ? e.message : "Could not load vessels" });
    }
  }, []);

  // The map: created once, restyled when the site theme flips.
  useEffect(() => {
    let cancelled = false;
    let observer: MutationObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void import("maplibre-gl").then(({ default: maplibregl }) => {
      if (cancelled || !container.current) return;
      const saved = readSaved();
      let dark = isDark();
      const map = new maplibregl.Map({
        container: container.current,
        style: dark ? STYLE.dark : STYLE.light,
        center: saved.center ?? START.center,
        zoom: saved.zoom ?? START.zoom,
        minZoom: 1.5,
        maxZoom: 17,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: { compact: true },
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      mapRef.current = map;

      map.on("styleimagemissing", (e) => addIcon(map, e.id));
      map.on("style.load", () => addLayers(map, dataRef.current, selectedRef.current));
      map.on("load", () => void load(true));
      map.on("moveend", () => {
        const c = map.getCenter();
        writeSaved({ center: [Math.round(c.lng * 1e4) / 1e4, Math.round(c.lat * 1e4) / 1e4], zoom: Math.round(map.getZoom() * 100) / 100 });
        clearTimeout(timer);
        timer = setTimeout(() => void load(), 500);
      });
      map.on("click", "vessel-points", (e: MapLayerMouseEvent) => {
        const mmsi = Number(e.features?.[0]?.properties?.mmsi);
        if (Number.isFinite(mmsi)) setSelected(mmsi);
      });
      map.on("click", "vessel-clusters", (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        const id = Number(f?.properties?.cluster_id);
        const src = map.getSource(SOURCE) as GeoJSONSource | undefined;
        if (!f || !src || !Number.isFinite(id)) return;
        void src.getClusterExpansionZoom(id).then((zoom) => {
          const [lng, lat] = (f.geometry as Point).coordinates;
          map.easeTo({ center: [lng, lat], zoom: Math.min(zoom, 17) });
        });
      });
      map.on("click", (e) => {
        if (!map.queryRenderedFeatures(e.point, { layers: ["vessel-points", "vessel-clusters"] }).length) setSelected(null);
      });
      for (const layer of ["vessel-points", "vessel-clusters"]) {
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }

      observer = new MutationObserver(() => {
        const next = isDark();
        if (next === dark) return;
        dark = next;
        map.setStyle(dark ? STYLE.dark : STYLE.light, { diff: false });
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      observer?.disconnect();
      abort.current?.abort();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [load]);

  // Refresh every minute while the page is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  // The selection ring.
  useEffect(() => {
    selectedRef.current = selected;
    const map = mapRef.current;
    if (map?.getLayer("vessel-selected")) map.setFilter("vessel-selected", ["all", ["!", ["has", "point_count"]], ["==", ["get", "mmsi"], selected ?? -1]]);
  }, [selected]);

  const chooseView = (v: View) => {
    setView(v);
    writeSaved({ view: v });
  };

  const showOnMap = useCallback((v: Vessel) => {
    setView("map");
    writeSaved({ view: "map" });
    setSelected(v.mmsi);
    requestAnimationFrame(() => mapRef.current?.easeTo({ center: [v.lon, v.lat], zoom: Math.max(mapRef.current.getZoom(), 11) }));
  }, []);

  const vessels = useMemo(() => data?.vessels ?? [], [data]);
  const current = useMemo(() => (selected === null ? null : vessels.find((v) => v.mmsi === selected) ?? null), [selected, vessels]);

  const countText =
    status.kind === "loading" && !data
      ? "Loading vessels"
      : data
        ? data.total > vessels.length
          ? `${vessels.length.toLocaleString("en-US")} of ${data.total.toLocaleString("en-US")} vessels`
          : `${vessels.length.toLocaleString("en-US")}${data.truncated ? "+" : ""} vessels`
        : "";

  return (
    <>
      <CardHeader
        title="Vessels"
        rule={false}
        actions={
          <>
            <span className="mr-2 hidden text-fs-12.5 tabular-nums text-quiet sm:inline">{countText}</span>
            <Segmented value={view} onChange={chooseView} />
            <Button variant="ghost" size="sm" className="ml-1 h-8" onClick={() => void load(true)} disabled={status.kind === "loading"}>
              <RotateCw aria-hidden />
              Refresh
            </Button>
          </>
        }
      />
      {/* The map stays laid out under the table, so the table lists the map's current area. */}
      <div className="relative flex min-h-0 flex-1 flex-col px-4 pb-4">
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-line/[0.08]" aria-hidden={view === "table" || undefined}>
          {/* maplibre-gl.css makes the map element position: relative, so it fills an absolute wrapper. */}
          <div className="absolute inset-0">
            <div ref={container} className="h-full w-full" />
          </div>

          {status.kind !== "idle" ? (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3">
              <span
                className={`rounded-full border border-line/[0.08] bg-surface/95 px-3 py-1 text-fs-12.5 shadow-sm backdrop-blur ${status.kind === "error" ? "text-down" : "text-quiet"}`}
                role="status"
              >
                {status.kind === "loading" ? "Loading vessels" : status.text}
              </span>
            </div>
          ) : null}

          <Legend />

          {current ? <VesselCard vessel={current} now={now} onClose={() => setSelected(null)} /> : null}
        </div>

        {view === "table" ? (
          <div className="absolute inset-0 z-20 flex flex-col bg-surface px-4 pb-4">
            <VesselTable vessels={vessels} now={now} query={query} onQuery={setQuery} loading={status.kind === "loading"} status={status} onShow={showOnMap} />
          </div>
        ) : null}
      </div>
    </>
  );
}

function Segmented({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  const options: { id: View; label: string }[] = [
    { id: "map", label: "Map" },
    { id: "table", label: "Table" },
  ];
  return (
    <div role="radiogroup" aria-label="View" className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-line/[0.05] p-0.5">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={`h-7 rounded-md px-2.5 text-fs-12.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20 ${
              on ? "bg-surface font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-quiet hover:text-fore"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Legend() {
  return (
    <div className="pointer-events-none absolute left-2 top-2 hidden flex-col gap-1 rounded-md bg-surface/90 px-2.5 py-2 text-[11px] text-quiet shadow-sm backdrop-blur md:flex">
      {CATEGORY_ORDER.map((c) => (
        <span key={c} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLOR[c] }} />
          {CATEGORY_LABEL[c]}
        </span>
      ))}
    </div>
  );
}

function Row({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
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

function VesselCard({ vessel: v, now, onClose }: { vessel: Vessel; now: number; onClose: () => void }) {
  const size = v.length && v.beam ? `${v.length} x ${v.beam} m` : v.length ? `${v.length} m` : "";
  return (
    <aside className="absolute right-2 top-2 z-10 w-[280px] max-w-[calc(100%-16px)] rounded-lg border border-line/[0.08] bg-surface/95 p-3 text-fs-12.5 shadow-lg backdrop-blur" aria-label="Vessel details">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-fs-14 font-medium text-fore">{v.name ?? `MMSI ${v.mmsi}`}</h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-quiet">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[v.category] }} />
            <span className="min-w-0 truncate">
              {v.typeLabel}
              {v.flag ? `, ${flagName(v.flag)}` : ""}
            </span>
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-quiet outline-none hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20">
          <X size={15} aria-hidden />
        </button>
      </div>
      <dl className="mt-2 border-t border-line/[0.08] pt-1.5">
        <Row label="MMSI" value={v.mmsi} mono />
        <Row label="IMO" value={v.imo} mono />
        <Row label="Call sign" value={v.callsign} mono />
        <Row label="Status" value={v.navStatus} />
        <Row label="Speed" value={knots(v.speed)} />
        <Row label="Course" value={deg(v.course)} />
        <Row label="Heading" value={deg(v.heading)} />
        <Row label="Destination" value={v.destination} />
        <Row label="ETA" value={v.etaAt ? utc(v.etaAt) : v.eta} />
        <Row label="Size" value={size} />
        <Row label="Draught" value={v.draught ? `${v.draught} m` : ""} />
        <Row label="Position" value={`${v.lat.toFixed(4)}, ${v.lon.toFixed(4)}`} mono />
        <Row label="Last seen" value={<span title={utc(v.seen)}>{ago(v.seen, now)}</span>} />
      </dl>
    </aside>
  );
}

/* ---------------------------------------------------------------- table */

const meta = (m: Table20ColumnMeta) => m;

const matchVessel: FilterFn<Vessel> = (row, _id, value) => {
  const q = String(value ?? "").trim().toLowerCase();
  if (!q) return true;
  const v = row.original;
  return (
    (v.name ?? "").toLowerCase().includes(q) ||
    String(v.mmsi).startsWith(q) ||
    (v.imo !== null && String(v.imo).startsWith(q)) ||
    (v.destination ?? "").toLowerCase().includes(q) ||
    v.typeLabel.toLowerCase().includes(q) ||
    flagName(v.flag).toLowerCase().includes(q)
  );
};

function VesselTable({
  vessels,
  now,
  query,
  onQuery,
  loading,
  status,
  onShow,
}: {
  vessels: Vessel[];
  now: number;
  query: string;
  onQuery: (q: string) => void;
  loading: boolean;
  status: Status;
  onShow: (v: Vessel) => void;
}) {
  const actions = useMemo<Table20Action<Vessel>[]>(() => [{ label: "Show on map", icon: Crosshair, onSelect: onShow }], [onShow]);
  const columns = useMemo<ColumnDef<Vessel>[]>(
    () => [
      {
        id: "name",
        accessorFn: (v) => v.name ?? "",
        header: ({ column }) => <SortHeader column={column}>Name</SortHeader>,
        enableHiding: false,
        cell: ({ row }) => (
          <button type="button" onClick={() => onShow(row.original)} className="truncate text-left font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline">
            {row.original.name ?? <span className="text-muted-foreground">MMSI {row.original.mmsi}</span>}
          </button>
        ),
        meta: meta({ label: "Name", className: "min-w-[180px]" }),
      },
      {
        id: "type",
        accessorKey: "typeLabel",
        header: ({ column }) => <SortHeader column={column}>Type</SortHeader>,
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[row.original.category] }} />
            {row.original.typeLabel}
          </span>
        ),
        meta: meta({ label: "Type", className: "w-[160px]" }),
      },
      {
        id: "flag",
        accessorFn: (v) => flagName(v.flag),
        header: ({ column }) => <SortHeader column={column}>Flag</SortHeader>,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{flagName(row.original.flag)}</span>,
        meta: meta({ label: "Flag", className: "w-[150px]" }),
      },
      {
        id: "speed",
        accessorFn: (v) => v.speed ?? -1,
        header: ({ column }) => <SortHeader column={column}>Speed</SortHeader>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground" style={{ fontFamily: MONO }}>
            {knots(row.original.speed)}
          </span>
        ),
        meta: meta({ label: "Speed", className: "w-[96px]" }),
      },
      {
        id: "destination",
        accessorFn: (v) => v.destination ?? "",
        header: ({ column }) => <SortHeader column={column}>Destination</SortHeader>,
        cell: ({ row }) => <span className="truncate text-muted-foreground">{row.original.destination}</span>,
        meta: meta({ label: "Destination", className: "min-w-[150px]" }),
      },
      {
        id: "seen",
        accessorFn: (v) => Date.parse(v.seen),
        header: ({ column }) => <SortHeader column={column}>Last seen</SortHeader>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground" title={utc(row.original.seen)}>
            {ago(row.original.seen, now)}
          </span>
        ),
        meta: meta({ label: "Last seen", className: "w-[112px]" }),
      },
    ],
    [now, onShow],
  );

  return (
    <Table20
      className="flex-1"
      columns={columns}
      data={vessels}
      getRowId={(v) => String(v.mmsi)}
      rowActions={actions}
      filterPlaceholder="Filter by name, MMSI, type, flag or destination"
      filter={{ value: query, onChange: onQuery }}
      globalFilterFn={matchVessel}
      initialSorting={[{ id: "seen", desc: true }]}
      pageSize={50}
      pageSizeOptions={[25, 50, 100, 200, 500]}
      loading={loading}
      empty={status.kind === "zoom" || status.kind === "error" ? status.text : query.trim() ? `No vessels match ${query.trim()}` : "No vessels in this area"}
      toolbar={<span className="text-fs-12.5 text-muted-foreground">Vessels in the current map area</span>}
    />
  );
}

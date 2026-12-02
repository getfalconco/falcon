"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ExpressionSpecification, GeoJSONSourceSpecification, Map as MlMap, Popup } from "maplibre-gl";
import { X } from "lucide-react";
import { CATEGORY_COLOR, type VesselCategory } from "@/lib/vessels";
import type { MapSpec } from "@/lib/desk/map-spec";
import {
  CHOKE_LAYERS,
  DetailRow,
  POPUP_CLASS,
  STYLE,
  TILE_LAYERS,
  addChokepoints,
  addIcon,
  addTileLayers,
  ago,
  flagName,
  fromTile,
  iconId,
  isDark,
  knots,
  link,
  loadChokepointData,
  removeTileLayers,
  ringPaint,
  toCollection,
  utc,
  vesselSymbol,
  watchTheme,
  type ChokeCollection,
} from "../database/vessel-map";
import type { VesselsPlace } from "./app-bridge";

/**
 * The map inside a reply's MapBlock (a chunk of its own, with MapLibre and its
 * CSS): the snapshot's vessels as a GeoJSON source, fitted to the area's box,
 * arrows rotated by heading and coloured by type (the Vessels view's markers,
 * database/vessel-map.tsx), highlighted MMSIs ringed, the IMF PortWatch
 * chokepoints in view, and a popup per vessel. `live` hides the snapshot and
 * draws Open Waters' live vessel tiles instead. Scroll zoom needs Ctrl (or two
 * fingers), so scrolling the chat never zooms the map by accident.
 */

const SNAP_SOURCE = "snapshot";
const SNAP_LAYERS = { ring: "snap-ring", points: "snap-points" } as const;

type PopupVessel = { mmsi: number; name: string | null; category: VesselCategory; type: string; flag: string | null; speed: number | null; destination: string | null; navStatus: string | null; seen: string; lon: number; lat: number };
type Picked = { v: PopupVessel; live: boolean };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The snapshot's credit: Open Waters with a link, then the snapshot's own source lines (the ODbL notice among
 * them), each said once, "Name (https://...)" as a link.
 */
function snapshotCredit(spec: MapSpec): string {
  const parts = new Set<string>();
  for (const line of spec.attribution)
    for (const seg of line.split(/\.\s+/)) {
      const s = seg.trim().replace(/\.$/, "");
      if (s && !/^Open Waters AIS\b/.test(s)) parts.add(s);
    }
  const credits = [...parts].map((s) => escape(s).replace(/^(.+?) \((https:\/\/[^)\s]+)\)$/, (_, name: string, url: string) => link(url, name)));
  return [`Vessels: ${link("https://openwaters.io/ais/", "Open Waters AIS")} snapshot`, ...credits].join(". ");
}

type Snapshot = { type: "FeatureCollection"; features: { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: Record<string, string | number | boolean> }[] };

function snapshotData(spec: MapSpec): Snapshot {
  return {
    type: "FeatureCollection",
    features: spec.vessels.map((v) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [v.lon, v.lat] },
      properties: { mmsi: v.mmsi, name: v.name ?? "", icon: iconId(v.category, v.hdg === null ? "dot" : "arrow"), hdg: v.hdg ?? 0, hl: v.highlight === true },
    })),
  };
}

const ringFilter = (selected: number | null) => ["any", ["==", ["get", "hl"], true], ["==", ["get", "mmsi"], selected ?? -1]] as ExpressionSpecification;

export default function VesselSnapshotMap({ spec, live, onPlace }: { spec: MapSpec; live: boolean; onPlace: (p: VesselsPlace) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const mlRef = useRef<typeof import("maplibre-gl") | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const liveRef = useRef(live);
  const selectedRef = useRef<number | null>(null);
  const chokeRef = useRef<ChokeCollection | null>(null);
  const onPlaceRef = useRef(onPlace);
  onPlaceRef.current = onPlace;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [popupNode, setPopupNode] = useState<HTMLElement | null>(null);
  const byMmsi = useMemo(() => new Map(spec.vessels.map((v) => [v.mmsi, v])), [spec]);
  const byMmsiRef = useRef(byMmsi);
  byMmsiRef.current = byMmsi;

  // The map: created once for the snapshot, restyled when the site theme flips.
  useEffect(() => {
    let cancelled = false;
    let stopTheme: (() => void) | null = null;
    const data = snapshotData(spec);
    const credit = snapshotCredit(spec);

    /** The snapshot's source and layers (under the chokepoints), then the live tiles when on; again on every style load. */
    const addLayers = (map: MlMap) => {
      const dark = isDark();
      if (!map.getSource(SNAP_SOURCE)) map.addSource(SNAP_SOURCE, { type: "geojson", data, attribution: credit } satisfies GeoJSONSourceSpecification);
      const visibility = liveRef.current ? "none" : "visible";
      if (!map.getLayer(SNAP_LAYERS.ring)) map.addLayer({ id: SNAP_LAYERS.ring, type: "circle", source: SNAP_SOURCE, filter: ringFilter(selectedRef.current), layout: { visibility }, paint: ringPaint(dark, 13) });
      if (!map.getLayer(SNAP_LAYERS.points)) {
        const symbol = vesselSymbol(dark, ["get", "icon"] as ExpressionSpecification, ["get", "hdg"] as ExpressionSpecification);
        map.addLayer({ id: SNAP_LAYERS.points, type: "symbol", source: SNAP_SOURCE, layout: { ...symbol.layout, visibility }, paint: symbol.paint });
      }
      if (liveRef.current) addTileLayers(map, null);
      addChokepoints(map, chokeRef.current);
    };

    void import("maplibre-gl").then(({ default: maplibregl }) => {
      if (cancelled || !container.current) return;
      mlRef.current = maplibregl;
      const [w, s, e, n] = spec.area.bbox;
      const map = new maplibregl.Map({
        container: container.current,
        style: isDark() ? STYLE.dark : STYLE.light,
        bounds: [w, s, e, n],
        fitBoundsOptions: { padding: 20 },
        minZoom: 1,
        maxZoom: 16,
        renderWorldCopies: false,
        dragRotate: false,
        pitchWithRotate: false,
        cooperativeGestures: true,
        attributionControl: { compact: true },
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      mapRef.current = map;

      map.on("styleimagemissing", (ev) => addIcon(map, ev.id));
      map.on("style.load", () => addLayers(map));
      const report = () => {
        const c = map.getCenter();
        onPlaceRef.current({ center: [Math.round(c.lng * 1e4) / 1e4, Math.round(c.lat * 1e4) / 1e4], zoom: Math.round(map.getZoom() * 100) / 100 });
      };
      map.on("load", () => {
        report();
        // The credits start folded on a map this small (the "i" button opens them).
        container.current?.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      });
      map.on("moveend", report);
      map.on("click", (ev) => {
        const layer = liveRef.current ? TILE_LAYERS.points : SNAP_LAYERS.points;
        const box: [[number, number], [number, number]] = [
          [ev.point.x - 4, ev.point.y - 4],
          [ev.point.x + 4, ev.point.y + 4],
        ];
        const f = map.getLayer(layer) ? map.queryRenderedFeatures(box, { layers: [layer] })[0] : undefined;
        if (!f) return setPicked(null);
        if (liveRef.current) {
          const t = fromTile(f, Date.now());
          return setPicked(t ? { v: { ...t, type: t.typeLabel }, live: true } : null);
        }
        const v = byMmsiRef.current.get(Number(f.properties?.mmsi));
        setPicked(v ? { v, live: false } : null);
      });
      for (const layer of [SNAP_LAYERS.points, TILE_LAYERS.points]) {
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }
      stopTheme = watchTheme(map);
    });

    // The chokepoints, read once a visit and drawn when they arrive (only those in view show).
    void loadChokepointData().then((d) => {
      if (cancelled || !d) return;
      chokeRef.current = toCollection(d);
      if (mapRef.current) addChokepoints(mapRef.current, chokeRef.current);
    });

    return () => {
      cancelled = true;
      stopTheme?.();
      popupRef.current?.remove();
      popupRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // The snapshot never changes for a mounted block (MapBlock keeps its first spec).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Snapshot or live tiles.
  useEffect(() => {
    liveRef.current = live;
    setPicked(null);
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    for (const id of Object.values(SNAP_LAYERS)) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", live ? "none" : "visible");
    if (live) {
      addTileLayers(map, null, CHOKE_LAYERS.find((l) => map.getLayer(l)));
    } else removeTileLayers(map);
  }, [live]);

  // The ring on the picked vessel, and a popup on it holding the card (rendered through a portal).
  useEffect(() => {
    const map = mapRef.current;
    const mmsi = picked?.v.mmsi ?? null;
    selectedRef.current = mmsi;
    if (map?.getLayer(SNAP_LAYERS.ring)) map.setFilter(SNAP_LAYERS.ring, ringFilter(picked?.live ? null : mmsi));
    if (map?.getLayer(TILE_LAYERS.selected)) map.setFilter(TILE_LAYERS.selected, ["==", ["get", "mmsi"], picked?.live ? mmsi : -1]);
    const ml = mlRef.current;
    if (!map || !ml || !picked) {
      popupRef.current?.remove();
      popupRef.current = null;
      setPopupNode(null);
      return;
    }
    const at: [number, number] = [picked.v.lon, picked.v.lat];
    if (popupRef.current) {
      popupRef.current.setLngLat(at);
      return;
    }
    const node = document.createElement("div");
    popupRef.current = new ml.Popup({ closeButton: false, closeOnClick: false, closeOnMove: false, maxWidth: "none", offset: 12, className: POPUP_CLASS }).setLngLat(at).setDOMContent(node).addTo(map);
    setPopupNode(node);
  }, [picked]);

  // The popup picks its side from its size, so place it again once the card is in.
  useEffect(() => {
    const p = popupRef.current;
    if (p && popupNode && picked) p.setLngLat(p.getLngLat());
  }, [popupNode, picked]);

  // Esc closes the popup.
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicked(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked]);

  return (
    <>
      {/* maplibre-gl.css makes the map element position: relative, so it fills an absolute wrapper. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" aria-label={`Map: ${spec.title}`} role="region" />
      </div>
      {popupNode && picked ? createPortal(<VesselPopup v={picked.v} asOf={picked.live ? null : spec.asOf} onClose={() => setPicked(null)} />, popupNode) : null}
    </>
  );
}

/** "14:03 UTC, 2 min earlier" (than the snapshot) for a snapshot vessel; "2 min ago" for a live one. */
function lastSeen(seen: string, asOf: string | null): string {
  if (!asOf) return ago(seen, Date.now());
  const t = new Date(seen);
  if (!Number.isFinite(t.getTime())) return "";
  const hhmm = `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")} UTC`;
  const rel = ago(seen, Date.parse(asOf)).replace(/ ago$/, "");
  return rel && !/^\d+s$/.test(rel) ? `${hhmm}, ${rel} earlier` : hhmm;
}

function VesselPopup({ v, asOf, onClose }: { v: PopupVessel; asOf: string | null; onClose: () => void }) {
  return (
    <aside className="w-[240px] rounded-lg border border-line/[0.08] bg-surface/95 p-2.5 text-fs-12 shadow-lg backdrop-blur" aria-label="Vessel details">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="m-0 truncate text-fs-13 font-medium text-fore">{v.name ?? `MMSI ${v.mmsi}`}</h3>
          <p className="m-0 mt-0.5 flex items-center gap-1.5 text-quiet">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[v.category] }} />
            <span className="min-w-0 truncate">{v.type}</span>
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-quiet outline-none hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20">
          <X size={14} aria-hidden />
        </button>
      </div>
      <dl className="m-0 mt-1.5 border-t border-line/[0.08] pt-1">
        <DetailRow label="Flag" value={flagName(v.flag)} />
        <DetailRow label="Speed" value={knots(v.speed)} />
        <DetailRow label="Status" value={v.navStatus} />
        <DetailRow label="Destination" value={v.destination} />
        <DetailRow label="Last seen" value={<span title={utc(v.seen)}>{lastSeen(v.seen, asOf)}</span>} />
        <DetailRow label="MMSI" value={v.mmsi} mono />
      </dl>
    </aside>
  );
}

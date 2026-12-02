"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import type { Map as MlMap, MapLayerMouseEvent, Popup, VectorTileSource } from "maplibre-gl";
import { Crosshair, RotateCw, X } from "lucide-react";
import { SortHeader, Table20, type Table20Action, type Table20ColumnMeta } from "@/components/ui/table-20";
import { Button } from "@/components/ui/table-20-utils/button";
import { ANON_MAX_AREA, CATEGORY_COLOR, type Vessel, type VesselsResponse } from "@/lib/vessels";
import type { ChokepointsResponse } from "@/lib/chokepoints/stats";
import { MONO } from "../parts";
import { ChokepointCard } from "./ChokepointCard";
import { CardHeader } from "../shell/ui";
import {
  CHOKE_LAYERS,
  CHOKE_SOURCE,
  DetailRow as Row,
  POPUP_CLASS,
  STYLE,
  TILES,
  TILE_LAYERS,
  TILE_SOURCE as SOURCE,
  VesselLegend,
  addChokepoints,
  addIcon,
  addTileLayers,
  ago,
  deg,
  flagName,
  fromTile,
  isDark,
  knots,
  loadChokepointData,
  mmsiFilter as selectedFilter,
  readVesselsSaved,
  toCollection,
  utc,
  watchTheme,
  writeVesselsSaved,
  type ChokeCollection,
} from "./vessel-map";

/**
 * The Database workspace's Vessels view: live AIS positions from Open Waters
 * on a MapLibre map with OpenFreeMap tiles, or the same vessels in a table.
 *
 * The map draws Open Waters' vessel vector tiles
 * (ais.openwaters.io/v1/vessels/tiles, CORS open, built for map clients), so
 * every zoom shows vessels, from the whole world (Open Waters thins the
 * points at low zooms) down to a harbour. The browser fetches them itself:
 * a world view is 4 tiles, a full screen at any zoom about 6 to 20, each
 * viewer has Open Waters' 600 tiles a minute, and no Netlify function runs.
 * They reload every minute while the page is visible (Open Waters rebuilds
 * them at most every 10 seconds and lets browsers cache them for 10).
 * Markers point along the heading (or the course when moving), coloured by
 * vessel type; a vessel with neither is a dot.
 *
 * Clicking a vessel opens a card from the tile's fields, completed by
 * GET /api/vessels?mmsi= (IMO, call sign, destination, ETA, draught). The
 * table lists the map's area from GET /api/vessels?bbox= when it covers at
 * most the server's limit (100 square degrees without a key), else the
 * vessels drawn on the map, without destinations.
 *
 * The 28 IMF PortWatch chokepoints (GET /api/chokepoints, read once a
 * visit when the map loads) are labelled points above the vessels; clicking
 * one opens a popup with its transit numbers (ChokepointCard). The popup
 * and the vessel card close each other; X, Esc or a map click close both.
 */

type View = "map" | "table";
type TableState = { rows: Vessel[]; total: number; full: boolean; loading: boolean; error: string | null };

const START = { center: [3.4, 51.7] as [number, number], zoom: 7.2 };
const LIMIT = 3000;
const REFRESH_MS = 60_000;
const readSaved = readVesselsSaved;
const writeSaved = writeVesselsSaved;

/** The vessels drawn on screen, one per MMSI (a vessel near a tile edge can be in two tiles). */
function rendered(map: MlMap, now: number): Vessel[] {
  if (!map.getLayer(TILE_LAYERS.points)) return [];
  const seen = new Map<number, Vessel>();
  for (const f of map.queryRenderedFeatures({ layers: [TILE_LAYERS.points] })) {
    const v = fromTile(f, now);
    if (v && !seen.has(v.mmsi)) seen.set(v.mmsi, v);
  }
  return [...seen.values()];
}

/* ---------------------------------------------------------------- bbox (table) */

type Box = [number, number, number, number];
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);
const clampBox = (b: Box): Box => [Math.max(-180, b[0]), Math.max(-90, b[1]), Math.min(180, b[2]), Math.min(90, b[3])];

/** The visible box grown outward to a grid, so small pans reuse a cached answer; null when it is larger than the server takes. */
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

type Selected = { mmsi: number; base: Vessel };

export function VesselsView() {
  const [view, setView] = useState<View>("map");
  const [onMap, setOnMap] = useState<number | null>(null);
  const [tileError, setTileError] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [details, setDetails] = useState<Vessel | null>(null);
  const [table, setTable] = useState<TableState>({ rows: [], total: 0, full: false, loading: false, error: null });
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const selectedRef = useRef<number | null>(null);
  const maxArea = useRef(ANON_MAX_AREA);
  const tableReq = useRef<AbortController | null>(null);
  const viewRef = useRef<View>("map");
  const [chokepoints, setChokepoints] = useState<ChokepointsResponse | null>(null);
  const [choke, setChoke] = useState<string | null>(null);
  const [popupNode, setPopupNode] = useState<HTMLElement | null>(null);
  const chokeRef = useRef<ChokeCollection | null>(null);
  const chokeSelRef = useRef<string | null>(null);
  const mlRef = useRef<typeof import("maplibre-gl") | null>(null);
  const popupRef = useRef<Popup | null>(null);

  useEffect(() => {
    if (readSaved().view === "table") setView("table");
  }, []);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  /** The table's rows: the full records for the map's area when the server takes it, else what the map draws. */
  const loadTable = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    tableReq.current?.abort();
    const t = Date.now();
    setNow(t);
    const box = requestBox(map, maxArea.current);
    if (!box) {
      const rows = rendered(map, t);
      // Until the tiles are in, the map idle event loads this again.
      setTable({ rows, total: rows.length, full: false, loading: !rows.length && !map.areTilesLoaded(), error: null });
      return;
    }
    const ctrl = new AbortController();
    tableReq.current = ctrl;
    setTable((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await fetch(`/api/vessels?bbox=${box.join(",")}&limit=${LIMIT}`, { signal: ctrl.signal });
      const body = (await res.json().catch(() => null)) as (VesselsResponse & { error?: string; maxArea?: number }) | null;
      if (typeof body?.maxArea === "number") maxArea.current = body.maxArea;
      if (!res.ok || !body?.vessels) throw new Error(body?.error ?? `Could not load vessels (HTTP ${res.status})`);
      if (ctrl.signal.aborted) return;
      setTable({ rows: body.vessels, total: body.total, full: true, loading: false, error: null });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      // Fall back to the vessels the map draws.
      const rows = rendered(map, t);
      setTable({ rows, total: rows.length, full: false, loading: false, error: e instanceof Error ? e.message : "Could not load vessels" });
    }
  }, []);

  // The map: created once, restyled when the site theme flips.
  useEffect(() => {
    let cancelled = false;
    let stopTheme: (() => void) | null = null;
    void import("maplibre-gl").then(({ default: maplibregl }) => {
      if (cancelled || !container.current) return;
      mlRef.current = maplibregl;
      const saved = readSaved();
      const map = new maplibregl.Map({
        container: container.current,
        style: isDark() ? STYLE.dark : STYLE.light,
        center: saved.center ?? START.center,
        zoom: saved.zoom ?? START.zoom,
        minZoom: 0,
        maxZoom: 17,
        renderWorldCopies: false,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: { compact: true },
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      mapRef.current = map;

      map.on("styleimagemissing", (e) => addIcon(map, e.id));
      map.on("style.load", () => {
        addTileLayers(map, selectedRef.current);
        addChokepoints(map, chokeRef.current);
        if (chokeSelRef.current) map.setFeatureState({ source: CHOKE_SOURCE, id: chokeSelRef.current }, { selected: true });
      });
      map.on("moveend", () => {
        const c = map.getCenter();
        writeSaved({ center: [Math.round(c.lng * 1e4) / 1e4, Math.round(c.lat * 1e4) / 1e4], zoom: Math.round(map.getZoom() * 100) / 100 });
      });
      map.on("idle", () => {
        setOnMap(rendered(map, Date.now()).length);
        if (viewRef.current === "table") void loadTable();
      });
      map.on("error", (e) => {
        if ((e as { sourceId?: string }).sourceId === SOURCE) setTileError(true);
      });
      map.on("data", (e) => {
        if ((e as { sourceId?: string; tile?: unknown }).sourceId === SOURCE && (e as { tile?: unknown }).tile) setTileError(false);
      });
      // One click handler: a chokepoint (with a few pixels of slack) wins over a vessel under it; empty map closes both cards.
      map.on("click", (e) => {
        const { x, y } = e.point;
        const chokeLayers = CHOKE_LAYERS.filter((l) => map.getLayer(l));
        const hit = chokeLayers.length ? map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: chokeLayers })[0] : undefined;
        const id = hit?.properties?.id;
        if (typeof id === "string") {
          setSelected(null);
          setChoke(id);
          return;
        }
        const f = map.getLayer(TILE_LAYERS.points) ? map.queryRenderedFeatures(e.point, { layers: [TILE_LAYERS.points] })[0] : undefined;
        const base = f ? fromTile(f, Date.now()) : null;
        setChoke(null);
        setSelected(base ? { mmsi: base.mmsi, base } : null);
      });
      map.on("mouseenter", TILE_LAYERS.points, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", TILE_LAYERS.points, () => (map.getCanvas().style.cursor = ""));
      let hovered: string | number | null = null;
      const setHover = (id: string | number | null) => {
        if (hovered !== null && map.getSource(CHOKE_SOURCE)) map.setFeatureState({ source: CHOKE_SOURCE, id: hovered }, { hover: false });
        hovered = id;
        if (id !== null && map.getSource(CHOKE_SOURCE)) map.setFeatureState({ source: CHOKE_SOURCE, id }, { hover: true });
      };
      for (const layer of CHOKE_LAYERS) {
        map.on("mousemove", layer, (e: MapLayerMouseEvent) => {
          map.getCanvas().style.cursor = "pointer";
          const id = e.features?.[0]?.id;
          if (id !== undefined && id !== hovered) setHover(id);
        });
        map.on("mouseleave", layer, () => {
          map.getCanvas().style.cursor = "";
          setHover(null);
        });
      }

      stopTheme = watchTheme(map);
    });
    return () => {
      cancelled = true;
      stopTheme?.();
      tableReq.current?.abort();
      popupRef.current?.remove();
      popupRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [loadTable]);

  // The chokepoints, read once when the map opens and drawn when they arrive.
  useEffect(() => {
    let live = true;
    void loadChokepointData().then((data) => {
      if (!live || !data) return;
      chokeRef.current = toCollection(data);
      setChokepoints(data);
      if (mapRef.current) addChokepoints(mapRef.current, chokeRef.current);
    });
    return () => {
      live = false;
    };
  }, []);

  // The open chokepoint: its point marked, and a popup anchored on it holding the card (rendered through a portal).
  useEffect(() => {
    const map = mapRef.current;
    const prev = chokeSelRef.current;
    chokeSelRef.current = choke;
    if (map?.getSource(CHOKE_SOURCE)) {
      if (prev && prev !== choke) map.setFeatureState({ source: CHOKE_SOURCE, id: prev }, { selected: false });
      if (choke) map.setFeatureState({ source: CHOKE_SOURCE, id: choke }, { selected: true });
    }
    const c = choke ? chokepoints?.chokepoints.find((x) => x.id === choke) : undefined;
    const ml = mlRef.current;
    if (!map || !ml || !c || c.lat === null || c.lon === null) {
      popupRef.current?.remove();
      popupRef.current = null;
      setPopupNode(null);
      return;
    }
    const at: [number, number] = [c.lon, c.lat];
    if (popupRef.current) {
      popupRef.current.setLngLat(at);
      return;
    }
    const node = document.createElement("div");
    popupRef.current = new ml.Popup({ closeButton: false, closeOnClick: false, closeOnMove: false, maxWidth: "none", offset: 14, className: POPUP_CLASS })
      .setLngLat(at)
      .setDOMContent(node)
      .addTo(map);
    setPopupNode(node);
  }, [choke, chokepoints]);

  // The popup picks its side (above, below, left, right of the point) from its size, so place it again once the card is in.
  const openChokeId = choke && chokepoints ? choke : null;
  useEffect(() => {
    const p = popupRef.current;
    if (p && popupNode && openChokeId) p.setLngLat(p.getLngLat());
  }, [popupNode, openChokeId]);

  // Esc closes the chokepoint popup.
  useEffect(() => {
    if (!choke) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setChoke(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choke]);

  /** New tiles (Open Waters lets browsers cache them for 10 seconds, so this fetches fresh ones). */
  const refresh = useCallback(() => {
    const map = mapRef.current;
    (map?.getSource(SOURCE) as VectorTileSource | undefined)?.setTiles([TILES]);
    setNow(Date.now());
  }, []);

  // Refresh every minute while the page is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);

  // The table loads when it opens; afterwards the map's idle event keeps it current.
  useEffect(() => {
    if (view === "table") void loadTable();
  }, [view, loadTable]);

  // The selection ring, and the full record for the card.
  useEffect(() => {
    const mmsi = selected?.mmsi ?? null;
    selectedRef.current = mmsi;
    const map = mapRef.current;
    if (map?.getLayer(TILE_LAYERS.selected)) map.setFilter(TILE_LAYERS.selected, selectedFilter(mmsi));
    setDetails(null);
    if (mmsi === null) return;
    const ctrl = new AbortController();
    void fetch(`/api/vessels?mmsi=${mmsi}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<VesselsResponse>) : null))
      .then((body) => {
        const v = body?.vessels.find((x) => x.mmsi === mmsi);
        if (v && !ctrl.signal.aborted) setDetails(v);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [selected]);

  const chooseView = (v: View) => {
    setView(v);
    writeSaved({ view: v });
  };

  const showOnMap = useCallback((v: Vessel) => {
    setView("map");
    writeSaved({ view: "map" });
    setChoke(null);
    setSelected({ mmsi: v.mmsi, base: v });
    requestAnimationFrame(() => mapRef.current?.easeTo({ center: [v.lon, v.lat], zoom: Math.max(mapRef.current.getZoom(), 11) }));
  }, []);

  const current = details ?? selected?.base ?? null;
  const openChoke = choke ? chokepoints?.chokepoints.find((x) => x.id === choke) ?? null : null;

  const countText =
    view === "table"
      ? table.full && table.total > table.rows.length
        ? `${table.rows.length.toLocaleString("en-US")} of ${table.total.toLocaleString("en-US")} vessels`
        : `${table.rows.length.toLocaleString("en-US")} vessels`
      : onMap === null
        ? "Loading vessels"
        : `${onMap.toLocaleString("en-US")} vessels on the map`;

  return (
    <>
      <CardHeader
        title="Vessels"
        rule={false}
        actions={
          <>
            <span className="mr-2 hidden text-fs-12.5 tabular-nums text-quiet sm:inline">{countText}</span>
            <Segmented value={view} onChange={chooseView} />
            <Button
              variant="ghost"
              size="sm"
              className="ml-1 h-8"
              onClick={() => {
                refresh();
                if (view === "table") void loadTable();
              }}
              disabled={table.loading}
            >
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

          {tileError ? (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3">
              <span className="rounded-full border border-line/[0.08] bg-surface/95 px-3 py-1 text-fs-12.5 text-down shadow-sm backdrop-blur" role="status">
                Some vessel tiles did not load; the map retries every minute
              </span>
            </div>
          ) : null}

          <VesselLegend />

          {current ? <VesselCard vessel={current} now={now} onClose={() => setSelected(null)} /> : null}
          {popupNode && openChoke && chokepoints ? createPortal(<ChokepointCard c={openChoke} data={chokepoints} onClose={() => setChoke(null)} />, popupNode) : null}
        </div>

        {view === "table" ? (
          <div className="absolute inset-0 z-20 flex flex-col bg-surface px-4 pb-4">
            <VesselTable vessels={table.rows} now={now} query={query} onQuery={setQuery} loading={table.loading} full={table.full} error={table.error} onShow={showOnMap} />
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
  full,
  error,
  onShow,
}: {
  vessels: Vessel[];
  now: number;
  query: string;
  onQuery: (q: string) => void;
  loading: boolean;
  full: boolean;
  error: string | null;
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
      empty={error ?? (query.trim() ? `No vessels match ${query.trim()}` : "No vessels in this area")}
      toolbar={
        <span className="text-fs-12.5 text-muted-foreground">
          {full ? "Vessels in the map area" : "Vessels drawn on the map; destinations load for smaller areas"}
        </span>
      }
    />
  );
}

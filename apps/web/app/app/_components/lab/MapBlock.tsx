"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { mapCaption, type MapSpec } from "@/lib/desk/map-spec";
import { VesselLegend } from "../database/vessel-map";
import { canOpenVessels, openVesselsAt, type VesselsPlace } from "./app-bridge";
import { EASE_OUT, useCalmMotion, useNearScreen } from "./motion";

/**
 * A map in a Desk reply (`show_map`, lib/desk/tools/map.ts): the vessel
 * snapshot the server took when the tool ran, stored with the reply, so it
 * shows the same ships whenever the reply is opened again. "Live" swaps the
 * snapshot for Open Waters' live vessel tiles; "Open in Vessels" opens the
 * Database workspace's Vessels map at the same place.
 *
 * MapLibre (and its CSS) load only when a map comes near the screen
 * (VesselSnapshotMap is a separate chunk), so the chat stays as it was for
 * every reply without one.
 */

export const MAP_H = 380;

const VesselSnapshotMap = dynamic(() => import("./VesselSnapshotMap"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-line/[0.03]" />,
});

const AIS_PARTIAL = "AIS coverage is partial: ships out of receiver range or with AIS switched off are missing.";

export function MapBlock({ id, spec: incoming, live: streaming }: { id: string; spec: MapSpec; live: boolean }) {
  // The stream re-parses the reply on every chunk; a shown map keeps its first spec, so nothing rebuilds.
  const kept = useRef<{ id: string; spec: MapSpec } | null>(null);
  if (!kept.current || kept.current.id !== id) kept.current = { id, spec: incoming };
  const spec = kept.current.spec;
  const still = useCalmMotion();
  const [fresh] = useState(streaming);
  const [ref, near] = useNearScreen<HTMLDivElement>();
  const [liveTiles, setLiveTiles] = useState(false);
  const place = useRef<VesselsPlace | null>(null);
  const categories = [...new Set(spec.vessels.map((v) => v.category))];

  return (
    <motion.figure
      initial={fresh && !still ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE_OUT }}
      className="m-0 flex w-full min-w-0 flex-col gap-3 rounded-xl border border-line/[0.08] bg-surface px-4 pb-3 pt-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <figcaption className="flex min-w-0 flex-col gap-0.5">
          <span className="text-fs-14 font-medium leading-fs-20 text-fore">{spec.title}</span>
          <span className="text-fs-12.5 leading-fs-18 text-quiet">{spec.area.name}</span>
        </figcaption>
        <div className="flex shrink-0 items-center gap-1.5">
          <SnapshotLiveToggle live={liveTiles} onChange={setLiveTiles} />
          {canOpenVessels() ? (
            <button
              type="button"
              onClick={() => {
                const [w, s, e, n] = spec.area.bbox;
                openVesselsAt(place.current ?? { center: [(w + e) / 2, (s + n) / 2], zoom: 7 });
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-fs-12.5 text-quiet outline-none transition-colors hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
            >
              Open in Vessels
              <ArrowUpRight size={13} aria-hidden />
            </button>
          ) : null}
        </div>
      </div>
      <div ref={ref} className="relative min-w-0 overflow-hidden rounded-lg border border-line/[0.08]" style={{ height: MAP_H }}>
        {near ? (
          <VesselSnapshotMap
            spec={spec}
            live={liveTiles}
            onPlace={(p) => {
              place.current = p;
            }}
          />
        ) : null}
      </div>
      {categories.length && !liveTiles ? <VesselLegend categories={categories} overlay={false} /> : liveTiles ? <VesselLegend overlay={false} /> : null}
      <div className="flex flex-col gap-0.5 text-fs-11.5 leading-fs-16 text-faint">
        <span>{liveTiles ? "Open Waters AIS live positions, updating as the map moves" : mapCaption(spec)}</span>
        <span>{AIS_PARTIAL}</span>
      </div>
    </motion.figure>
  );
}

function SnapshotLiveToggle({ live, onChange }: { live: boolean; onChange: (live: boolean) => void }) {
  const options = [
    { id: false, label: "Snapshot" },
    { id: true, label: "Live" },
  ];
  return (
    <div role="radiogroup" aria-label="Vessel positions" className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-line/[0.05] p-0.5">
      {options.map((o) => {
        const on = o.id === live;
        return (
          <button
            key={o.label}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={`h-6 rounded-md px-2 text-fs-12 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20 ${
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

"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import type { ChartSpec } from "@/lib/desk/chart-spec";
import { Chart2D, ChartKey } from "./Chart2D";
import { EASE_OUT, useCalmMotion, useNearScreen } from "./motion";
import type { LabTool } from "./sessions";
import { Activity, superseded, type ActivityItem } from "./ToolRun";
import type { ThinkingLang } from "@/components/ui/thinking";
import { AppActionChip } from "./AppActionChip";
import { OfficeJobCard } from "./OfficeJobCard";

/**
 * Charts in a Desk reply. `ToolSegment` stands in for a run of tool calls and
 * code (LabChat): lookups and code are rows of one trace (lab/ToolRun.tsx
 * Activity), a `show_chart` call that drew a chart becomes the chart itself,
 * after that trace; an `office_run` call becomes its job card (lab/OfficeJobCard.tsx). A `show_map` call that
 * took a vessel snapshot shows no row here: its map goes at the end of the
 * reply, after the text (LabChat Reply, lab/MapBlock.tsx). A chart or map that
 * failed stays a row with its error.
 *
 * The 3D charts (three.js: surface, scatter) load on their own the first time
 * one is on screen, so the Desk bundle stays as it was for everyone else.
 */

const SURFACE_H = 340;
const LINE_H = 260;

const Surface3D = dynamic(() => import("./Surface3D"), {
  ssr: false,
  loading: () => <div className="animate-pulse rounded-lg bg-line/[0.03]" style={{ height: SURFACE_H + 26 }} />,
});
const Scatter3D = dynamic(() => import("./Scatter3D"), {
  ssr: false,
  loading: () => <div className="animate-pulse rounded-lg bg-line/[0.03]" style={{ height: SURFACE_H + 26 }} />,
});

export function ToolSegment({ items, all, live, working, lang }: { items: ActivityItem[]; all: LabTool[]; live: boolean; working: boolean; lang: ThinkingLang }) {
  const tools = items.flatMap((x) => ("tool" in x ? [x.tool] : []));
  // A row left still loading is hidden once the same command ran again (that row shows the outcome).
  // A second show_map in one reply draws nothing and needs no row (the route answers it with "already shown").
  // An office job (office_run) shows as its card (lab/OfficeJobCard.tsx), in place of a row.
  const traced = items.filter((x) => !("tool" in x) || (!x.tool.chart && !x.tool.map && !x.tool.action && !x.tool.job && !superseded(x.tool, all) && !(x.tool.ok && x.tool.cmd?.startsWith("/map"))));
  const jobs = tools.filter((t) => t.job);
  const charts = tools.filter((t) => t.chart);
  // App actions Falcon AI took (lab/AppActionChip.tsx): a chip each, in place of a row.
  const actions = tools.filter((t) => t.action);
  return (
    <>
      {traced.length ? <Activity items={traced} all={all} live={live} working={working} lang={lang} /> : null}
      {actions.length ? (
        <div className="flex flex-wrap gap-1.5">
          {actions.map((t) => (
            <AppActionChip key={t.id} action={t.action!} />
          ))}
        </div>
      ) : null}
      {jobs.map((t) => (
        <OfficeJobCard key={`${t.id}:${t.job!.id}`} job={t.job!} live={live} lang={lang} />
      ))}
      {charts.map((t) => (
        <ChartBlock key={t.id} id={t.id} spec={t.chart!} live={live} />
      ))}
    </>
  );
}

export function ChartBlock({ id, spec: incoming, live }: { id: string; spec: ChartSpec; live: boolean }) {
  // The stream re-parses the reply on every chunk; a drawn chart keeps its first spec, so nothing rebuilds.
  const kept = useRef<{ id: string; spec: ChartSpec } | null>(null);
  if (!kept.current || kept.current.id !== id) kept.current = { id, spec: incoming };
  const spec = kept.current.spec;
  const still = useCalmMotion();
  const [fresh] = useState(live);
  const [ref, near] = useNearScreen<HTMLDivElement>();
  const surface = spec.kind === "surface3d" && !!spec.grid;
  const scatter3d = spec.kind === "scatter3d" && !!spec.points;
  const three = surface || scatter3d;
  const yAxis = spec.axes?.y;
  const yCaption = !three && yAxis?.label ? `${yAxis.label}${yAxis.unit ? ` (${yAxis.unit})` : ""}` : null;

  return (
    <motion.figure
      initial={fresh && !still ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE_OUT }}
      className="m-0 flex w-full min-w-0 flex-col gap-3 rounded-xl border border-line/[0.08] bg-surface px-4 pb-3 pt-3.5"
    >
      <figcaption className="flex flex-col gap-0.5">
        <span className="text-fs-14 font-medium leading-fs-20 text-fore">{spec.title}</span>
        {spec.subtitle ? <span className="text-fs-12.5 leading-fs-18 text-quiet">{spec.subtitle}</span> : null}
      </figcaption>
      {!three ? <ChartKey spec={spec} /> : null}
      <div ref={ref} className="min-w-0">
        {yCaption ? <div className="mb-1 text-fs-11.5 text-quiet">{yCaption}</div> : null}
        {three ? (
          near ? (
            surface ? (
              <Surface3D spec={spec} height={SURFACE_H} animate={fresh} />
            ) : (
              <Scatter3D spec={spec} height={SURFACE_H} animate={fresh} />
            )
          ) : (
            <div style={{ height: SURFACE_H + 26 }} />
          )
        ) : (
          <Chart2D spec={spec} height={LINE_H} animate={fresh} />
        )}
      </div>
      {spec.source || three ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-fs-11.5 leading-fs-16 text-faint">
          {spec.source ? <span className="min-w-0">Source: {spec.source}</span> : <span />}
          {three ? <span className="shrink-0">Drag to rotate, pinch or click then scroll to zoom</span> : null}
        </div>
      ) : null}
    </motion.figure>
  );
}

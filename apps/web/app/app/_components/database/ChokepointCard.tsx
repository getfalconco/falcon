"use client";

import { X } from "lucide-react";
import { avgText, longDate, shortDate, signedPct, type Chokepoint, type ChokepointsResponse } from "@/lib/chokepoints/stats";
import { ExternalAnchor, MONO } from "../parts";

/**
 * One IMF PortWatch chokepoint, as the popup on the Vessels map shows it
 * (GET /api/chokepoints): the last complete day's transit calls, the 7-day
 * and 1-year daily averages, the 7-day tanker average against the 1-year
 * one, and the daily totals as a sparkline. A newest day still filling in at
 * PortWatch is named under the numbers and left out of them
 * (lib/chokepoints/stats.ts).
 */
export function ChokepointCard({ c, data, onClose }: { c: Chokepoint; data: ChokepointsResponse; onClose: () => void }) {
  const pct = c.tankerVsYearPct;
  const pctClass = pct === null || Math.round(pct) === 0 ? "text-quiet" : pct > 0 ? "text-up" : "text-down";
  return (
    <aside className="w-[264px] max-w-[calc(100vw-32px)] rounded-lg border border-line/[0.08] bg-surface/95 p-3 text-fs-12.5 text-fore shadow-lg backdrop-blur" aria-label={`${c.name} transits`}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 truncate text-fs-14 font-medium text-fore">{c.name}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-quiet outline-none hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20">
          <X size={15} aria-hidden />
        </button>
      </div>
      <Sparkline totals={c.series.totals} average={c.avg365} label={`${c.name}, daily transits over the last ${c.series.totals.length} days`} />
      <dl className="mt-2 border-t border-line/[0.08] pt-1.5">
        <Stat label={c.lastDay ? `Last day, ${shortDate(c.lastDay.date)}` : "Last day"} value={c.lastDay ? c.lastDay.total.toLocaleString("en-US") : ""} />
        <Stat label="7-day average" value={avgText(c.avg7)} />
        <Stat label="1-year average" value={avgText(c.avg365)} />
        <Stat label="Tankers vs 1 year" value={signedPct(pct)} className={pctClass} />
      </dl>
      {c.partial ? (
        <p className="mt-1 text-fs-11.5 leading-fs-16 text-quiet" title="PortWatch's newest day is still filling in, so it is left out of these numbers">
          {shortDate(c.partial.date)} partial so far: {c.partial.total.toLocaleString("en-US")}
        </p>
      ) : null}
      <p className="mt-2 border-t border-line/[0.08] pt-1.5 text-fs-11 leading-fs-15 text-quiet">
        Source: <ExternalAnchor href={data.source.url}>IMF PortWatch</ExternalAnchor>, data through {data.dataThrough ? longDate(data.dataThrough) : "n/a"}
      </p>
    </aside>
  );
}

function Stat({ label, value, className = "text-fore" }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px]">
      <dt className="min-w-0 truncate text-quiet">{label}</dt>
      <dd className={`shrink-0 tabular-nums ${className}`} style={{ fontFamily: MONO }}>
        {value || "n/a"}
      </dd>
    </div>
  );
}

const SPARK_H = 36;
const SPARK_W = 240;

/** Daily totals as a line, with the 1-year average as a dotted rule; gaps break the line. */
function Sparkline({ totals, average, label }: { totals: (number | null)[]; average: number | null; label: string }) {
  const values = totals.filter((v): v is number => v !== null);
  if (values.length < 2) return null;
  const max = Math.max(...values, average ?? 0, 1);
  const pad = 2;
  const x = (i: number) => (i / (totals.length - 1)) * SPARK_W;
  const y = (v: number) => pad + (1 - v / max) * (SPARK_H - pad * 2);
  let d = "";
  let pen = false;
  totals.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  return (
    <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" role="img" aria-label={label} className="mt-2 block w-full text-fore-3" style={{ height: SPARK_H }}>
      {average !== null ? (
        <line x1={0} x2={SPARK_W} y1={y(average)} y2={y(average)} stroke="currentColor" strokeOpacity={0.35} strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
      ) : null}
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

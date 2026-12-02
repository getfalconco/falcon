"use client";

import { X } from "lucide-react";
import { addDays, avgText, longDate, shortDate, signedPct, type Chokepoint, type ChokepointsResponse } from "@/lib/chokepoints/stats";
import { PORTWATCH_COVERAGE, PORTWATCH_COVERAGE_SHORT } from "@/lib/chokepoints/context";
import { ExternalAnchor, MONO } from "../parts";

/**
 * One IMF PortWatch chokepoint, as the popup on the Vessels map shows it
 * (GET /api/chokepoints): the last complete day's transit calls, the 7-day
 * average against the same week last year (52 weeks back: traffic has
 * seasons) for all ships and for tankers, the 1-year average as context,
 * what the counts cover, and the daily totals as a sparkline. A newest day still filling in at
 * PortWatch is named under the numbers and left out of them
 * (lib/chokepoints/stats.ts).
 *
 * The days after PortWatch's last complete day come from Falcon's AIS
 * nowcast when its coverage there is good enough: the last day is then
 * marked Preliminary, the sparkline draws those days dashed and lighter, and
 * the source line names the nowcast. Where coverage is too thin, the card
 * says so and keeps PortWatch's numbers alone.
 */
export function ChokepointCard({ c, data, onClose }: { c: Chokepoint; data: ChokepointsResponse; onClose: () => void }) {
  const seasonal = c.seasonal ?? null;
  const lyYear = seasonal ? seasonal.lastYearTo.slice(0, 4) : "";
  const vsLy = seasonal?.vsLastYear7Pct ?? null;
  // Tankers against the same week last year; the 1-year comparison only when last year has no data.
  const tankerLy = seasonal?.tankerVsLastYear7Pct ?? null;
  const pct = tankerLy ?? c.tankerVsYearPct;
  const prelimFrom = c.series.preliminaryFrom ?? null;
  const prelimIndex = prelimFrom && c.series.from ? c.series.totals.findIndex((_, i) => addDays(c.series.from, i) >= prelimFrom) : -1;
  const prelim7 = prelimFrom !== null && c.lastDay !== null && prelimFrom > addDays(c.lastDay.date, -7);
  const nowcastOk = c.nowcast?.status === "ok" && prelimFrom !== null;
  return (
    <aside className="w-[264px] max-w-[calc(100vw-32px)] rounded-lg border border-line/[0.08] bg-surface/95 p-3 text-fs-12.5 text-fore shadow-lg backdrop-blur" aria-label={`${c.name} transits`}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 truncate text-fs-14 font-medium text-fore">{c.name}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-quiet outline-none hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20">
          <X size={15} aria-hidden />
        </button>
      </div>
      <Sparkline
        totals={c.series.totals}
        average={c.avg365}
        prelimIndex={prelimIndex}
        label={`${c.name}, daily transits over the last ${c.series.totals.length} days${prelimFrom ? `, preliminary from ${shortDate(prelimFrom)}` : ""}`}
      />
      <dl className="mt-2 border-t border-line/[0.08] pt-1.5">
        <Stat
          label={c.lastDay ? `Last day, ${shortDate(c.lastDay.date)}` : "Last day"}
          badge={c.lastDay?.preliminary ? "Preliminary" : undefined}
          value={c.lastDay ? c.lastDay.total.toLocaleString("en-US") : ""}
        />
        <Stat label={prelim7 ? "7-day average, incl. preliminary" : "7-day average"} value={avgText(c.avg7)} />
        {seasonal ? <Stat label={`vs same week ${lyYear}`} value={signedPct(vsLy)} className={pctTone(vsLy)} /> : null}
        <Stat label={tankerLy !== null ? `Tankers vs same week ${lyYear}` : "Tankers vs 1 year"} value={signedPct(pct)} className={pctTone(pct)} />
        <Stat label="1-year average" value={avgText(c.avg365)} />
      </dl>
      {c.partial ? (
        <p className="mt-1 text-fs-11.5 leading-fs-16 text-quiet" title="PortWatch's newest day is still filling in, so it is left out of these numbers">
          {shortDate(c.partial.date)} partial so far: {c.partial.total.toLocaleString("en-US")}
        </p>
      ) : null}
      {nowcastOk && c.lastDay ? (
        <p
          className="mt-1 text-fs-11.5 leading-fs-16 text-quiet"
          title="Falcon's own estimate from ships seen crossing in live AIS, scaled to PortWatch's counts. Not official; PortWatch's figure replaces it once published."
        >
          Preliminary {prelimFrom === c.lastDay.date ? shortDate(prelimFrom) : `${shortDate(prelimFrom!)} to ${shortDate(c.lastDay.date)}`}: Falcon AIS nowcast
          {c.nowcast?.share ? `, AIS sees about ${Math.round(c.nowcast.share * 100)}% of ships` : ""}
        </p>
      ) : c.nowcast?.status === "insufficient" ? (
        <p className="mt-1 text-fs-11.5 leading-fs-16 text-quiet" title={c.nowcast.reason}>
          Recent days: insufficient AIS coverage for a nowcast
        </p>
      ) : null}
      <p className="mt-2 border-t border-line/[0.08] pt-1.5 text-fs-11 leading-fs-15 text-quiet">
        Source: <ExternalAnchor href={data.source.url}>IMF PortWatch</ExternalAnchor>
        {nowcastOk && data.nowcastSource ? (
          <>
            ; recent days: Falcon AIS nowcast (<ExternalAnchor href={data.nowcastSource.url}>Open Waters</ExternalAnchor>)
          </>
        ) : null}
        , PortWatch data through {data.dataThrough ? longDate(data.dataThrough) : "n/a"}
      </p>
      <p className="mt-0.5 text-fs-11 leading-fs-15 text-quiet" title={PORTWATCH_COVERAGE}>
        Counts: {PORTWATCH_COVERAGE_SHORT}
      </p>
    </aside>
  );
}

/** Up green, down red, about zero quiet. */
function pctTone(p: number | null): string {
  return p === null || Math.round(p) === 0 ? "text-quiet" : p > 0 ? "text-up" : "text-down";
}

function Stat({ label, value, badge, className = "text-fore" }: { label: string; value: string; badge?: string; className?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px]">
      <dt className="flex min-w-0 items-baseline gap-1.5 text-quiet">
        <span className="truncate">{label}</span>
        {badge ? <span className="shrink-0 rounded border border-line/[0.12] px-1 text-fs-11 leading-fs-15 text-quiet">{badge}</span> : null}
      </dt>
      <dd className={`shrink-0 tabular-nums ${className}`} style={{ fontFamily: MONO }}>
        {value || "n/a"}
      </dd>
    </div>
  );
}

const SPARK_H = 36;
const SPARK_W = 240;

/**
 * Daily totals as a line, with the 1-year average as a dotted rule; gaps
 * break the line. From `prelimIndex` on (the nowcast's preliminary days) the
 * line is dashed and lighter, joined to the last PortWatch day.
 */
function Sparkline({ totals, average, prelimIndex = -1, label }: { totals: (number | null)[]; average: number | null; prelimIndex?: number; label: string }) {
  const values = totals.filter((v): v is number => v !== null);
  if (values.length < 2) return null;
  const max = Math.max(...values, average ?? 0, 1);
  const pad = 2;
  const x = (i: number) => (i / (totals.length - 1)) * SPARK_W;
  const y = (v: number) => pad + (1 - v / max) * (SPARK_H - pad * 2);
  const split = prelimIndex > 0 ? prelimIndex : prelimIndex === 0 ? 0 : totals.length;
  const path = (from: number, to: number) => {
    let d = "";
    let pen = false;
    for (let i = from; i < to; i++) {
      const v = totals[i];
      if (v === null || v === undefined) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const d = path(0, split);
  // The preliminary stretch starts on the last PortWatch point so the line stays joined.
  const dPrelim = split < totals.length ? path(Math.max(0, split - 1), totals.length) : "";
  return (
    <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" role="img" aria-label={label} className="mt-2 block w-full text-fore-3" style={{ height: SPARK_H }}>
      {average !== null ? (
        <line x1={0} x2={SPARK_W} y1={y(average)} y2={y(average)} stroke="currentColor" strokeOpacity={0.35} strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
      ) : null}
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      {dPrelim ? (
        <path d={dPrelim} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="3 2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke">
          <title>Preliminary: Falcon AIS nowcast</title>
        </path>
      ) : null}
    </svg>
  );
}

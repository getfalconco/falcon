"use client";

import { useEffect, useRef, useState } from "react";
import { avgText, longDate, shortDate, signedPct, type Chokepoint, type ChokepointsResponse } from "@/lib/chokepoints/stats";
import { EmptyState, ExternalAnchor, MONO } from "../parts";
import { CardHeader } from "../shell/ui";

/**
 * The Database workspace's Chokepoints view: one card per IMF PortWatch
 * chokepoint (GET /api/chokepoints), Hormuz, Bosporus, Suez, Bab el-Mandeb,
 * Panama and Malacca first. Each card shows the last complete day's transit
 * calls, the 7-day and 1-year daily averages, the 7-day tanker average
 * against the 1-year one, and 90 days of daily totals. A newest day that is
 * still filling in at PortWatch is named under the numbers and left out of
 * them (lib/chokepoints/stats.ts). `focus` scrolls to a card (a chokepoint
 * picked on the Vessels map).
 */

type State = { data: ChokepointsResponse | null; error: string | null };

export function ChokepointsView({ focus = null, onFocused }: { focus?: string | null; onFocused?: () => void }) {
  const [state, setState] = useState<State>({ data: null, error: null });
  const [flash, setFlash] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void fetch("/api/chokepoints?days=90", { signal: ctrl.signal })
      .then(async (r) => {
        const body = (await r.json().catch(() => null)) as (ChokepointsResponse & { error?: string }) | null;
        if (!r.ok || !body?.chokepoints) throw new Error(body?.error ?? `Could not load chokepoints (HTTP ${r.status})`);
        setState({ data: body, error: null });
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setState({ data: null, error: e instanceof Error ? e.message : "Could not load chokepoints" });
      });
    return () => ctrl.abort();
  }, []);

  // Scroll to the card picked on the map once the cards are in, and mark it for a moment.
  useEffect(() => {
    if (!focus || !state.data) return;
    const el = scroller.current?.querySelector<HTMLElement>(`[data-chokepoint="${CSS.escape(focus)}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(focus);
    onFocused?.();
  }, [focus, state.data, onFocused]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2200);
    return () => clearTimeout(t);
  }, [flash]);

  const data = state.data;
  return (
    <>
      <CardHeader title="Chokepoints" rule={false} />
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {data ? (
          <>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {data.chokepoints.map((c) => (
                <ChokepointCard key={c.id} c={c} highlighted={flash === c.id} />
              ))}
            </ul>
            <p className="mt-4 text-fs-12 leading-fs-17 text-quiet">
              Source: <ExternalAnchor href={data.source.url}>IMF PortWatch</ExternalAnchor>, daily transit calls
              {data.dataThrough ? ` through ${longDate(data.dataThrough)}` : ""}. Averages end on each card&apos;s last complete day; tankers compare the 7-day
              average with the 1-year average.
            </p>
          </>
        ) : state.error ? (
          <EmptyState title={state.error} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" aria-busy="true" aria-label="Loading chokepoints">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} className="h-[214px] animate-pulse rounded-lg border border-line/[0.08] bg-line/[0.03]" />
            ))}
          </ul>
        )}
      </div>
    </>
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

function ChokepointCard({ c, highlighted }: { c: Chokepoint; highlighted: boolean }) {
  const pct = c.tankerVsYearPct;
  const pctClass = pct === null || Math.round(pct) === 0 ? "text-quiet" : pct > 0 ? "text-up" : "text-down";
  return (
    <li
      data-chokepoint={c.id}
      className={`flex min-w-0 flex-col rounded-lg border bg-surface px-4 pb-3 pt-3.5 transition-shadow duration-500 ${
        highlighted ? "border-iris/50 shadow-[0_0_0_3px_rgb(var(--f-iris)/0.18)]" : "border-line/[0.08]"
      }`}
    >
      <h2 className="truncate text-fs-14 font-medium text-fore">{c.name}</h2>
      <Sparkline totals={c.series.totals} average={c.avg365} label={`${c.name}, daily transits over the last ${c.series.totals.length} days`} />
      <dl className="mt-2 text-fs-12.5">
        <Stat label={c.lastDay ? `Last day, ${shortDate(c.lastDay.date)}` : "Last day"} value={c.lastDay ? c.lastDay.total.toLocaleString("en-US") : ""} />
        <Stat label="7-day average" value={avgText(c.avg7)} />
        <Stat label="1-year average" value={avgText(c.avg365)} />
        <Stat label="Tankers vs 1 year" value={signedPct(pct)} className={pctClass} />
      </dl>
      {c.partial ? (
        <p className="mt-1.5 text-fs-11.5 leading-fs-16 text-quiet" title="PortWatch's newest day is still filling in, so it is left out of these numbers">
          {shortDate(c.partial.date)} partial so far: {c.partial.total.toLocaleString("en-US")}
        </p>
      ) : null}
    </li>
  );
}

const SPARK_H = 40;
const SPARK_W = 240;

/** Daily totals as a line, with the 1-year average as a dotted rule; gaps break the line. */
function Sparkline({ totals, average, label }: { totals: (number | null)[]; average: number | null; label: string }) {
  const values = totals.filter((v): v is number => v !== null);
  if (values.length < 2) return <div className="mt-2" style={{ height: SPARK_H }} aria-hidden />;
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

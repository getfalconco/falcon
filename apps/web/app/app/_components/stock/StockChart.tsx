"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { ChevronDown, Info } from "lucide-react";
import {
  CHART_RANGES,
  activityMarkers,
  formatCap,
  formatPrice,
  formatTick,
  niceTicks,
  placeMarkerLabels,
  rangeFrom,
  sessionIndex,
  type ActivityEvent,
  type ActivityMarker,
  type ChartRange,
  type StockChartData,
} from "@/lib/stock/chart";

/**
 * The stock page price chart, under the company header (TickerTab.tsx
 * StockMain). Data: GET /api/stock/[symbol]/chart (lib/stock/chart.ts).
 *
 *   top left    the latest close (or market cap), and the Price / Market cap selector
 *   top right   legend (Market Price, Company Activity), an info tip, range tabs
 *   plot        the iris (--f-iris) daily close, right y-axis, a crosshair with a tooltip, and a
 *               thin grey vertical marker at each Company Activity session
 *   strip       under the plot: a tick and a short label per marker (labels that would collide are
 *               shortened or left to the tooltip), then the month labels
 */

type Mode = "price" | "cap";

// Geometry (px). The plot fills the width left of the axis gutter.
const HEADER_H = 92;
/** Below this width the legend and range tabs go under the value instead of beside it. */
const COMPACT_W = 640;
const HEADER_COMPACT_H = 150;
const PLOT_H = 248;
const XAXIS_H = 30;
/** The Company Activity strip between the plot and the month labels. */
const EVENTS_H = 22;
const headerHeight = (width: number) => (width > 0 && width < COMPACT_W ? HEADER_COMPACT_H : HEADER_H);
const AXIS_W = 58;

/** Width of a strip label: 10px upper case medium with 0.06em tracking. */
const labelWidth = (text: string) => text.length * 6.6;

const cache = new Map<string, StockChartData>();

function useChartData(ticker: string): { data: StockChartData | null | undefined; failed: boolean } {
  const [data, setData] = useState<StockChartData | null | undefined>(() => cache.get(ticker));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const hit = cache.get(ticker);
    setFailed(false);
    if (hit) {
      setData(hit);
      return;
    }
    setData(undefined);
    const controller = new AbortController();
    fetch(`/api/stock/${encodeURIComponent(ticker)}/chart`, { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as StockChartData | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !body || !Array.isArray(body.points)) {
          setFailed(true);
          setData(null);
          return;
        }
        cache.set(ticker, body);
        setData(body);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          setData(null);
        }
      });
    return () => controller.abort();
  }, [ticker]);
  return { data, failed };
}

function useWidth<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const dateOf = (d: string) => new Date(`${d}T12:00:00Z`);
const longDate = (d: string) => dateOf(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function StockChart({ ticker }: { ticker: string }) {
  const { data, failed } = useChartData(ticker);
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [mode, setMode] = useState<Mode>("price");
  const [range, setRange] = useState<ChartRange>("1Y");

  const shares = data?.shares?.count ?? null;
  const canCap = shares !== null;
  const activeMode: Mode = canCap ? mode : "price";

  return (
    <section aria-label={`${ticker} price chart`} className="px-7 pb-7">
      <div ref={wrapRef} className="relative" style={{ height: headerHeight(width) + PLOT_H + EVENTS_H + XAXIS_H }}>
        {data === undefined ? (
          <Skeleton />
        ) : !data || !data.points.length ? (
          <Empty text={failed ? "Prices could not be loaded right now." : `No price history for ${ticker} yet.`} />
        ) : width > 0 ? (
          <Chart key={ticker} data={data} width={width} mode={activeMode} setMode={setMode} canCap={canCap} range={range} setRange={setRange} />
        ) : null}
      </div>
    </section>
  );
}

function Skeleton() {
  return (
    <div aria-hidden className="absolute inset-0">
      <div className="h-8 w-36 animate-pulse rounded-md bg-line/[0.05]" />
      <div className="mt-3 h-4 w-16 animate-pulse rounded bg-line/[0.04]" />
      <div className="absolute inset-x-0 h-px bg-line/[0.06]" style={{ bottom: EVENTS_H + XAXIS_H }} />
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center rounded-xl border border-dashed border-line/[0.1]">
      <p className="text-fs-13 leading-fs-20 text-quiet">{text}</p>
    </div>
  );
}

type ChartProps = {
  data: StockChartData;
  width: number;
  mode: Mode;
  setMode: (m: Mode) => void;
  canCap: boolean;
  range: ChartRange;
  setRange: (r: ChartRange) => void;
};

function Chart({ data, width, mode, setMode, canCap, range, setRange }: ChartProps) {
  const { points } = data;
  const mult = mode === "cap" && data.shares ? data.shares.count : 1;
  const fmt = (v: number) => (mode === "cap" ? formatCap(v * mult) : formatPrice(v));
  const end = points.length - 1;
  const asOf = points[end]![0];
  const from = rangeFrom(range, asOf);
  const start = from ? Math.max(0, sessionIndex(points.map((p) => p[0]), from)) : 0;
  const visible = points.slice(start, end + 1);
  const markers = useMemo(() => activityMarkers(points, data.activity, start, end), [points, data.activity, start, end]);

  const plotL = 0;
  const plotR = width - AXIS_W;
  const plotW = Math.max(40, plotR - plotL);
  const compact = width < COMPACT_W;
  const headerH = headerHeight(width);
  const baseY = headerH + PLOT_H;
  const totalH = baseY + EVENTS_H + XAXIS_H;
  const plotT = headerH + 10;
  const plotB = headerH + PLOT_H - 6;

  // The y scale covers the closes in view.
  let min = Infinity;
  let max = -Infinity;
  for (const p of visible) {
    min = Math.min(min, p[1]);
    max = Math.max(max, p[1]);
  }
  const { ticks, lo, hi, step } = niceTicks(min * mult, max * mult, 6);
  const y = (v: number) => plotB - ((v * mult - lo) / (hi - lo || 1)) * (plotB - plotT);
  const span = Math.max(1, end - start);
  const x = (i: number) => plotL + ((i - start) / span) * plotW;
  const single = visible.length < 2;

  const line = visible.map((p, k) => `${k ? "L" : "M"}${x(start + k).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  // Month labels at the first session of a month, at least 64px apart; weeks in a 1 month view.
  const xLabels = useMemo(() => {
    const out: { i: number; text: string }[] = [];
    const monthsInView = visible.length / 21;
    const every = monthsInView > 15 ? 3 : monthsInView > 8 ? 2 : 1;
    let lastX = -Infinity;
    for (let k = 0; k < visible.length; k++) {
      const i = start + k;
      const d = visible[k]![0];
      const prev = k ? visible[k - 1]![0] : null;
      let text: string | null = null;
      if (range === "1M") {
        if (k % 5 === 0) text = dateOf(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      } else if (prev && prev.slice(0, 7) !== d.slice(0, 7) && (Number(d.slice(5, 7)) - 1) % every === 0) {
        text = dateOf(d).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
      }
      if (!text) continue;
      const px = x(i);
      if (px - lastX < 64 || px > plotR - 20) continue;
      out.push({ i, text });
      lastX = px;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, start, range, plotW]);

  const labels = useMemo(
    () => placeMarkerLabels(markers.map((m) => ({ x: x(m.i), label: m.label, kind: m.kind })), plotL, plotR, labelWidth),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [markers, start, span, plotW],
  );

  // Hover and keyboard: the crosshair snaps to the nearest session; over the strip, to the marker whose tick or label is under the pointer.
  const [hover, setHover] = useState<number | null>(null);
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = plotL + ((e.clientX - box.left) / box.width) * plotW;
    if (e.clientY - box.top + plotT - 10 > baseY) {
      let best: { i: number; d: number } | null = null;
      for (let k = 0; k < markers.length; k++) {
        const m = markers[k]!;
        const l = labels[k];
        const d = l && px >= l.x0 && px <= l.x1 ? 0 : Math.abs(px - x(m.i));
        if (d <= 12 && (!best || d < best.d)) best = { i: m.i, d };
      }
      if (best) {
        setHover(best.i);
        return;
      }
    }
    const i = Math.round(start + ((px - plotL) / plotW) * span);
    setHover(Math.min(end, Math.max(start, i)));
  };
  const onKey = (e: KeyboardEvent<SVGRectElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const d = e.key === "ArrowLeft" ? -1 : 1;
      setHover((h) => Math.min(end, Math.max(start, (h ?? end) + d * (e.shiftKey ? 5 : 1))));
    } else if (e.key === "Escape") setHover(null);
  };
  const hoverEvents = hover === null ? [] : data.activity.filter((a) => a.date === points[hover]![0]);

  const last = points[end]!;
  const lastX = x(end);
  const lastY = y(last[1]);
  const first = points[start]!;
  const rangePct = first[1] ? ((last[1] - first[1]) / first[1]) * 100 : null;

  return (
    <>
      {/* Header: value and selector on the left, legend and ranges on the right. */}
      <div className={`absolute left-0 top-0 z-10 flex gap-4 ${compact ? "flex-col items-start" : "items-start justify-between"}`} style={{ width: compact ? width : plotR }}>
        <div className="min-w-0">
          <p className="flex items-baseline gap-2.5">
            <span className="text-[32px] font-medium leading-[38px] tracking-[-0.01em] text-fore [font-variant-numeric:tabular-nums]">{fmt(last[1])}</span>
            {rangePct !== null && !single ? (
              <span className="whitespace-nowrap text-fs-13 leading-fs-20 [font-variant-numeric:tabular-nums]">
                <span className={rangePct > 0 ? "text-up" : rangePct < 0 ? "text-down" : "text-quiet"}>
                  {rangePct > 0 ? "+" : rangePct < 0 ? "-" : ""}
                  {Math.abs(rangePct).toFixed(2)}%
                </span>
                <span className="text-quiet"> {rangeWords(range, first[0], from === null || from < points[0]![0])}</span>
              </span>
            ) : null}
          </p>
          {canCap ? (
            // The visible label hugs the chosen option; a transparent native select over it does the choosing.
            <label className="relative mt-1.5 inline-flex items-center gap-1 rounded text-fs-13 leading-fs-20 text-quiet hover:text-fore has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-line/20">
              <span aria-hidden>{mode === "cap" ? "Market cap" : "Price"}</span>
              <ChevronDown aria-hidden className="h-3.5 w-3.5" strokeWidth={2} />
              <select
                aria-label="Chart value"
                value={mode}
                onChange={(e) => setMode(e.target.value as Mode)}
                className="absolute inset-0 cursor-pointer appearance-none opacity-0"
              >
                <option value="price">Price</option>
                <option value="cap">Market cap</option>
              </select>
            </label>
          ) : (
            <p className="mt-1.5 text-fs-13 leading-fs-20 text-quiet">Price</p>
          )}
        </div>
        <div className={`flex shrink-0 flex-col gap-3 ${compact ? "items-start" : "items-end pt-1.5"}`}>
          <Legend />
          <div role="tablist" aria-label="Range" className="flex items-center gap-0.5">
            {CHART_RANGES.map((r) => (
              <button
                key={r}
                type="button"
                role="tab"
                aria-selected={r === range}
                onClick={() => setRange(r)}
                className={`rounded-md px-1.5 py-0.5 text-fs-11.5 leading-fs-16 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-line/20 ${r === range ? "bg-line/[0.06] text-fore" : "text-faint hover:text-fore"}`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* The SVG spans the header too: only its hover layer takes the pointer, so the selector and range tabs stay clickable. */}
      <svg
        width={width}
        height={totalH}
        className="pointer-events-none absolute inset-0 overflow-visible"
        role="img"
        aria-label={summary(data, start, end, fmt)}
        data-range={range}
        data-first={first[0]}
        data-last={last[0]}
        data-count={visible.length}
      >
        {/* Faint ticks only: no gridlines, a single baseline under the plot. */}
        <line x1={plotL} x2={plotR} y1={baseY + 0.5} y2={baseY + 0.5} className="stroke-line/[0.07]" />
        {ticks.map((t) => {
          const ty = plotB - ((t - lo) / (hi - lo || 1)) * (plotB - plotT);
          if (ty < plotT - 14 || ty > plotB + 2) return null;
          return (
            <text key={t} x={width} y={ty} dy="0.32em" textAnchor="end" className="fill-faint text-[11px] [font-variant-numeric:tabular-nums]">
              {formatTick(t, step, mode === "cap")}
            </text>
          );
        })}
        {xLabels.map((l) => (
          <text key={l.i} x={x(l.i)} y={baseY + EVENTS_H + 20} textAnchor={l.i === start ? "start" : "middle"} className="fill-faint text-[11px]">
            {l.text}
          </text>
        ))}

        {/* Company Activity: thin vertical markers at the event sessions, ticks and labels in the strip. */}
        <Markers markers={markers} labels={labels} x={x} top={plotT - 6} baseY={baseY} hover={hover} />

        {/* Market price. */}
        {single ? (
          <circle cx={lastX} cy={lastY} r={4} fill="rgb(var(--f-iris))" />
        ) : (
          <path d={line} fill="none" stroke="rgb(var(--f-iris))" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
        )}
        <circle cx={lastX} cy={lastY} r={3} fill="rgb(var(--f-iris))" className="stroke-surface" strokeWidth={2} />

        {/* Crosshair. */}
        {hover !== null ? (
          <g pointerEvents="none">
            <line x1={x(hover) + 0.5} x2={x(hover) + 0.5} y1={plotT - 6} y2={baseY} className="stroke-fore/[0.25]" />
            <circle cx={x(hover)} cy={y(points[hover]![1])} r={4.5} fill="rgb(var(--f-iris))" className="stroke-surface" strokeWidth={2} />
          </g>
        ) : null}

        <rect
          x={plotL}
          y={plotT - 10}
          width={plotW}
          height={baseY + EVENTS_H - plotT + 10}
          fill="transparent"
          tabIndex={0}
          aria-label="Price history. Use the arrow keys to read the closes."
          className="pointer-events-auto cursor-crosshair outline-none"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? end)}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
        />
      </svg>

      {hover !== null ? <HoverTip data={data} i={hover} x={x(hover)} plotW={plotW} top={plotT} fmt={fmt} mult={mult} events={hoverEvents} /> : null}

    </>
  );
}

/** "past year", or "since Jul 2024" when the range reaches back past the first stored close: what the change beside the value is measured over. */
function rangeWords(range: ChartRange, from: string, wholeHistory: boolean): string {
  if (range === "All" || wholeHistory) return `since ${dateOf(from).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`;
  return { "1M": "past month", "3M": "past 3 months", "6M": "past 6 months", "1Y": "past year" }[range];
}

/** One sentence for screen readers: the range, the last close and its high and low, and the activity in view. */
function summary(data: StockChartData, start: number, end: number, fmt: (v: number) => string): string {
  const pts = data.points.slice(start, end + 1);
  const closes = pts.map((p) => p[1]);
  const events = data.activity.filter((a) => a.date >= pts[0]![0]).map((a) => `${a.label.toLowerCase()} ${a.date}`);
  return `${data.ticker} daily closes from ${pts[0]![0]} to ${pts[pts.length - 1]![0]}: last ${fmt(closes[closes.length - 1]!)}, high ${fmt(Math.max(...closes))}, low ${fmt(Math.min(...closes))}.${events.length ? ` Company activity: ${events.join(", ")}.` : ""}`;
}

function Legend() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-4 text-fs-12 leading-fs-16 text-quiet">
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-2 w-2 rounded-full bg-[rgb(var(--f-iris))]" />
        Market Price
      </span>
      <span className="flex items-center gap-1.5">
        <svg aria-hidden width="2" height="12" className="shrink-0">
          <line x1={1} x2={1} y1={0} y2={12} strokeDasharray="2 2" strokeWidth={1.5} className="stroke-faint" />
        </svg>
        Company Activity
      </span>
      <span className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
        <button
          type="button"
          aria-label="About this chart"
          aria-describedby="sc-info"
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          className="flex h-5 w-5 items-center justify-center rounded-full text-faint outline-none hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
        >
          <Info className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </button>
        <span
          id="sc-info"
          role="tooltip"
          className={`absolute right-0 top-7 z-20 w-[280px] rounded-lg border border-line/10 bg-raised px-3 py-2.5 text-fs-12 leading-fs-17 text-fore-3 shadow-[0_8px_24px_rgba(0,0,0,0.10)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)] ${open ? "" : "hidden"}`}
        >
          <span className="block">
            <span className="text-fore">Market Price</span> is the closing price of each trading day, adjusted for stock splits.
          </span>
          <span className="mt-1.5 block">
            <span className="text-fore">Company Activity</span> marks earnings reports, notable SEC filings and major news with a thin line on the first trading day that could react to them. Hover a line or its label for the details.
          </span>
        </span>
      </span>
    </div>
  );
}

type MarkersProps = {
  markers: ActivityMarker[];
  labels: ReturnType<typeof placeMarkerLabels>;
  x: (i: number) => number;
  /** Top of the marker lines. */
  top: number;
  /** The plot baseline: the strip starts here. */
  baseY: number;
  hover: number | null;
};

/**
 * One thin dashed grey line per marker across the plot, a short tick under
 * the baseline and its label in the strip (placeMarkerLabels: never overlapping,
 * a label with no room leaves its marker to the tooltip). The hovered marker darkens.
 */
function Markers({ markers, labels, x, top, baseY, hover }: MarkersProps) {
  if (!markers.length) return null;
  return (
    <g pointerEvents="none">
      {markers.map((m, k) => {
        const mx = Math.round(x(m.i)) + 0.5;
        const on = hover === m.i;
        const l = labels[k];
        return (
          <g key={m.i}>
            <line x1={mx} x2={mx} y1={top} y2={baseY} strokeDasharray="2 3" className={on ? "stroke-fore/[0.4]" : "stroke-fore/[0.16] dark:stroke-fore/[0.2]"} />
            <line x1={mx} x2={mx} y1={baseY} y2={baseY + 5} className={on ? "stroke-fore/[0.6]" : "stroke-fore/[0.32]"} />
            {l ? (
              <text x={(l.x0 + l.x1) / 2} y={baseY + 15} textAnchor="middle" className={`text-[10px] font-medium uppercase tracking-[0.06em] ${on ? "fill-fore" : "fill-quiet"}`}>
                {l.text}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

function HoverTip({ data, i, x, plotW, top, fmt, mult, events }: { data: StockChartData; i: number; x: number; plotW: number; top: number; fmt: (v: number) => string; mult: number; events: ActivityEvent[] }) {
  const p = data.points[i]!;
  const prev = data.points[i - 1];
  const change = prev ? (p[1] - prev[1]) * mult : null;
  const pct = prev && prev[1] ? ((p[1] - prev[1]) / prev[1]) * 100 : null;
  const flip = x > plotW - 220;
  const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "-" : "");
  const abs = (v: number) => (mult === 1 ? Math.abs(v).toFixed(2) : formatCap(Math.abs(v)).slice(1));
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 min-w-[168px] max-w-[260px] rounded-lg border border-line/10 bg-raised px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.10)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
      style={{ top, ...(flip ? { right: `calc(100% - ${x - 12}px)` } : { left: x + 12 }) }}
    >
      <p className="text-fs-11.5 leading-fs-16 text-quiet">{longDate(p[0])}</p>
      <p className="mt-0.5 flex items-center gap-2 text-fs-15 font-medium leading-fs-20 text-fore [font-variant-numeric:tabular-nums]">
        <span aria-hidden className="h-0.5 w-3 rounded-full bg-[rgb(var(--f-iris))]" />
        {fmt(p[1])}
      </p>
      {change !== null && pct !== null ? (
        <p className={`text-fs-12 leading-fs-17 [font-variant-numeric:tabular-nums] ${change > 0 ? "text-up" : change < 0 ? "text-down" : "text-quiet"}`}>
          {sign(change)}${abs(change)} ({sign(pct)}
          {Math.abs(pct).toFixed(2)}%)
          <span className="text-quiet"> on the day</span>
        </p>
      ) : null}
      {events.length ? (
        <div className="mt-1.5 border-t border-line/[0.08] pt-1.5">
          {events.map((e) => (
            <div key={`${e.kind}-${e.label}`} className="mt-1 first:mt-0">
              <p className="text-[10px] font-medium uppercase leading-fs-15 tracking-[0.06em] text-quiet">{e.label}</p>
              <p className="line-clamp-2 text-fs-12 leading-fs-16 text-fore-3">{e.title}</p>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

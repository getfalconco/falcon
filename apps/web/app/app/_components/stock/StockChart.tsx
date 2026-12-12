"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { ChevronDown, Info } from "lucide-react";
import {
  CHART_RANGES,
  activitySteps,
  formatCap,
  formatPrice,
  formatTick,
  niceTicks,
  rangeFrom,
  sessionIndex,
  type ActivityEvent,
  type ChartNews,
  type ChartRange,
  type StockChartData,
} from "@/lib/stock/chart";

/**
 * The stock page price chart, under the company header (TickerTab.tsx
 * StockMain). Data: GET /api/stock/[symbol]/chart (lib/stock/chart.ts).
 *
 *   top left    the latest close (or market cap), and the Price / Market cap selector
 *   top right   legend (Market Price, Company Activity), an info tip, range tabs
 *   plot        the orange daily close, grey Company Activity steps with short labels, right y-axis,
 *               month labels, a crosshair with a tooltip
 *   News        recent stories as round source badges, dotted lines to the last close
 */

type Mode = "price" | "cap";

// Geometry (px). The plot fills the width left of the axis gutter and the News column.
const HEADER_H = 92;
const PLOT_H = 248;
const XAXIS_H = 30;
const TOTAL_H = HEADER_H + PLOT_H + XAXIS_H;
const NEWS_W = 116;
const AXIS_W = 58;
const BADGE = 28;
const ROW_GAP = 46;

/** Two series hues, validated (dataviz validate_palette.js): light on #fff, dark on #141414. */
const THEME = "[--sc-price:217_102_31] dark:[--sc-price:232_125_52]";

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

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

export function StockChart({ ticker }: { ticker: string }) {
  const { data, failed } = useChartData(ticker);
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [mode, setMode] = useState<Mode>("price");
  const [range, setRange] = useState<ChartRange>("1Y");

  const shares = data?.shares?.count ?? null;
  const canCap = shares !== null;
  const activeMode: Mode = canCap ? mode : "price";

  return (
    <section aria-label={`${ticker} price chart`} className={`px-7 pb-7 ${THEME}`}>
      <div ref={wrapRef} className="relative" style={{ height: TOTAL_H }}>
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
      <div className="absolute inset-x-0 bottom-[30px] h-px bg-line/[0.06]" />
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
  const steps = useMemo(() => activitySteps(points, data.activity, start, end), [points, data.activity, start, end]);

  const newsLeft = width - NEWS_W;
  const plotL = 0;
  const plotR = newsLeft - AXIS_W;
  const plotW = Math.max(40, plotR - plotL);
  const plotT = HEADER_H + 10;
  const plotB = HEADER_H + PLOT_H - 6;

  // The y scale covers the closes and the steps in view.
  let min = Infinity;
  let max = -Infinity;
  for (const p of visible) {
    min = Math.min(min, p[1]);
    max = Math.max(max, p[1]);
  }
  for (const s of steps) {
    min = Math.min(min, s.level);
    max = Math.max(max, s.level);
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

  // Hover and keyboard: the crosshair snaps to the nearest session.
  const [hover, setHover] = useState<number | null>(null);
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(start + ((e.clientX - box.left) / box.width) * span);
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

  /** How many closes fall inside a box (screen coordinates): labels pick the side of their step that covers fewer. */
  const priceHits = (x0: number, x1: number, y0: number, y1: number): number => {
    const i0 = Math.max(start, Math.floor(start + ((x0 - plotL) / plotW) * span));
    const i1 = Math.min(end, Math.ceil(start + ((x1 - plotL) / plotW) * span));
    let n = 0;
    for (let i = i0; i <= i1; i++) {
      const py = y(points[i]![1]);
      if (py >= y0 && py <= y1) n++;
    }
    return n;
  };

  const last = points[end]!;
  const lastX = x(end);
  const lastY = y(last[1]);
  const first = points[start]!;
  const rangePct = first[1] ? ((last[1] - first[1]) / first[1]) * 100 : null;

  return (
    <>
      {/* Header: value and selector on the left, legend and ranges on the right. */}
      <div className="absolute left-0 top-0 z-10 flex items-start justify-between gap-4" style={{ width: newsLeft - 16 }}>
        <div className="min-w-0">
          <p className="flex items-baseline gap-2.5">
            <span className="text-[32px] font-medium leading-[38px] tracking-[-0.01em] text-fore [font-variant-numeric:tabular-nums]">{fmt(last[1])}</span>
            {rangePct !== null && !single ? (
              <span className="text-fs-13 leading-fs-20 [font-variant-numeric:tabular-nums]">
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
        <div className="flex shrink-0 flex-col items-end gap-3 pt-1.5">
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
        height={TOTAL_H}
        className="pointer-events-none absolute inset-0 overflow-visible"
        role="img"
        aria-label={summary(data, start, end, fmt)}
        data-range={range}
        data-first={first[0]}
        data-last={last[0]}
        data-count={visible.length}
      >
        {/* News column hairline, full height. */}
        <line x1={newsLeft + 0.5} x2={newsLeft + 0.5} y1={0} y2={TOTAL_H} className="stroke-line/[0.08]" />

        {/* Faint ticks only: no gridlines, a single baseline under the plot. */}
        <line x1={plotL} x2={plotR} y1={HEADER_H + PLOT_H + 0.5} y2={HEADER_H + PLOT_H + 0.5} className="stroke-line/[0.07]" />
        {ticks.map((t) => {
          const ty = plotB - ((t - lo) / (hi - lo || 1)) * (plotB - plotT);
          if (ty < plotT - 14 || ty > plotB + 2) return null;
          return (
            <text key={t} x={newsLeft - 12} y={ty} dy="0.32em" textAnchor="end" className="fill-faint text-[11px] [font-variant-numeric:tabular-nums]">
              {formatTick(t, step, mode === "cap")}
            </text>
          );
        })}
        {xLabels.map((l) => (
          <text key={l.i} x={x(l.i)} y={HEADER_H + PLOT_H + 20} textAnchor={l.i === start ? "start" : "middle"} className="fill-faint text-[11px]">
            {l.text}
          </text>
        ))}

        {/* Company Activity steps. */}
        <Steps steps={steps} x={x} y={y} plotT={plotT} plotB={plotB} priceHits={priceHits} />

        {/* News connectors from the last close. */}
        <NewsLines news={data.news} fromX={lastX} fromY={lastY} toX={newsLeft + 18} rows={newsRows(data.news.length, lastY, plotT, plotB)} />

        {/* Market price. */}
        {single ? (
          <circle cx={lastX} cy={lastY} r={4} fill="rgb(var(--sc-price))" />
        ) : (
          <path d={line} fill="none" stroke="rgb(var(--sc-price))" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
        )}
        <circle cx={lastX} cy={lastY} r={3} fill="rgb(var(--sc-price))" className="stroke-surface" strokeWidth={2} />

        {/* Crosshair. */}
        {hover !== null ? (
          <g pointerEvents="none">
            <line x1={x(hover) + 0.5} x2={x(hover) + 0.5} y1={plotT - 6} y2={HEADER_H + PLOT_H} className="stroke-fore/[0.25]" />
            <circle cx={x(hover)} cy={y(points[hover]![1])} r={4.5} fill="rgb(var(--sc-price))" className="stroke-surface" strokeWidth={2} />
          </g>
        ) : null}

        <rect
          x={plotL}
          y={plotT - 10}
          width={plotW}
          height={HEADER_H + PLOT_H - plotT + 10}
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

      {/* News column. */}
      <div className="absolute top-0" style={{ left: newsLeft + 16, width: NEWS_W - 16 }}>
        <p className="pt-1.5 text-fs-13 leading-fs-20 text-quiet">News</p>
      </div>
      <NewsBadges news={data.news} week={data.newsWeek} left={newsLeft + 18} rows={newsRows(data.news.length, lastY, plotT, plotB)} />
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
        <span aria-hidden className="h-2 w-2 rounded-full bg-[rgb(var(--sc-price))]" />
        Market Price
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-2 w-2 rounded-full bg-faint" />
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
            <span className="text-fore">Company Activity</span> marks earnings reports, notable SEC filings and major news, each step holding the closing price after the event until the next one.
          </span>
        </span>
      </span>
    </div>
  );
}

type StepsProps = {
  steps: ReturnType<typeof activitySteps>;
  x: (i: number) => number;
  y: (v: number) => number;
  plotT: number;
  plotB: number;
  priceHits: (x0: number, x1: number, y0: number, y1: number) => number;
};

/**
 * The grey step outline and its labels. A label sits centred on its step,
 * above the step line or below it, whichever crosses the price line less
 * (a surface halo keeps it legible where it does); a step too short for its
 * label leaves it to the tooltip.
 */
function Steps({ steps, x, y, plotT, plotB, priceHits }: StepsProps) {
  if (!steps.length) return null;
  let d = "";
  steps.forEach((s, k) => {
    const sy = y(s.level).toFixed(1);
    const prev = steps[k - 1];
    d += prev && prev.to === s.from ? `V${sy}H${x(s.to).toFixed(1)}` : `M${x(s.from).toFixed(1)},${sy}H${x(s.to).toFixed(1)}`;
  });
  return (
    <g pointerEvents="none">
      <path d={d} fill="none" className="stroke-fore/[0.32] dark:stroke-fore/[0.30]" strokeWidth={1} />
      {steps.map((s) => {
        const w = x(s.to) - x(s.from);
        const textW = s.label.length * 6.4 + 14;
        if (w < textW) return null;
        const sy = y(s.level);
        const cx = (x(s.from) + x(s.to)) / 2;
        // Text boxes 12px tall, 5px off the step line, inside the plot; the side over fewer closes wins.
        const fits = (y0: number) => y0 >= plotT - 4 && y0 + 12 <= plotB + 4;
        const hits = (y0: number) => (fits(y0) ? priceHits(cx - textW / 2, cx + textW / 2, y0 - 2, y0 + 14) : Infinity);
        const above = hits(sy - 17);
        const below = hits(sy + 5);
        if (above === Infinity && below === Infinity) return null;
        const ty = above <= below ? sy - 17 : sy + 5;
        return (
          <text
            key={`${s.from}-${s.label}`}
            x={cx}
            y={ty + 9.5}
            textAnchor="middle"
            className="fill-quiet stroke-surface text-[10px] font-medium uppercase tracking-[0.06em] [paint-order:stroke]"
            strokeWidth={3}
            strokeLinejoin="round"
          >
            {s.label}
          </text>
        );
      })}
    </g>
  );
}

/** Where the news badge rows sit: up to three, around the last close, inside the plot. */
function newsRows(count: number, lastY: number, plotT: number, plotB: number): number[] {
  const n = Math.min(3, count === 0 ? 0 : count <= 2 ? 1 : count <= 3 ? 2 : 3);
  if (!n) return [];
  const first = Math.min(plotB - BADGE / 2 - (n - 1) * ROW_GAP, Math.max(plotT + BADGE / 2, lastY - ((n - 1) * ROW_GAP) / 2));
  return Array.from({ length: n }, (_, k) => first + k * ROW_GAP);
}

/** Row 1 holds two stories and the overflow count; rows 2 and 3 one story each. */
function rowItems(news: ChartNews[], rows: number): ChartNews[][] {
  const out: ChartNews[][] = [];
  if (rows >= 1) out.push(news.slice(0, rows === 1 ? Math.min(2, news.length) : 2));
  if (rows >= 2) out.push(news.slice(2, 3));
  if (rows >= 3) out.push(news.slice(3, 4));
  return out;
}

function NewsLines({ news, fromX, fromY, toX, rows }: { news: ChartNews[]; fromX: number; fromY: number; toX: number; rows: number[] }) {
  if (!news.length) return null;
  return (
    <g pointerEvents="none">
      {rows.map((ry, k) => (
        <path key={k} d={`M${fromX},${fromY}L${toX - 2},${ry}`} fill="none" className="stroke-faint" strokeWidth={1} strokeDasharray="1.5 3" strokeLinecap="round" />
      ))}
    </g>
  );
}

function NewsBadges({ news, week, left, rows }: { news: ChartNews[]; week: number; left: number; rows: number[] }) {
  const [tip, setTip] = useState<{ item: ChartNews; y: number } | null>(null);
  if (!news.length) {
    return (
      <p className="absolute text-fs-12 leading-fs-16 text-faint" style={{ left: left - 2, top: HEADER_H + PLOT_H / 2 - 8 }}>
        No recent news
      </p>
    );
  }
  const items = rowItems(news, rows.length);
  const shown = items.reduce((s, r) => s + r.length, 0);
  const more = Math.max(0, Math.max(week, news.length) - shown);
  return (
    <>
      {items.map((row, k) => (
        <div key={k} className="absolute flex items-center" style={{ left, top: rows[k]! - BADGE / 2, height: BADGE }}>
          {row.map((item, j) => (
            <button
              key={item.id}
              type="button"
              aria-label={`${item.source}: ${item.headline}`}
              // TODO: open the story in the right frame; nothing yet.
              onClick={() => undefined}
              onMouseEnter={() => setTip({ item, y: rows[k]! })}
              onMouseLeave={() => setTip(null)}
              onFocus={() => setTip({ item, y: rows[k]! })}
              onBlur={() => setTip(null)}
              // A white tile in both themes (icons are drawn for white), a hairline inside, a surface ring where badges overlap.
              className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white text-[10.5px] font-semibold tracking-[0.02em] text-[#3d3b3a] ring-2 ring-surface outline-none transition-transform hover:z-10 hover:-translate-y-px focus-visible:z-10 focus-visible:ring-line/30"
              style={{ width: BADGE, height: BADGE, marginLeft: j ? -9 : 0, zIndex: row.length - j }}
            >
              <PublisherMark item={item} />
              <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)]" />
            </button>
          ))}
          {k === 0 && more > 0 ? (
            <span className="ml-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-line/[0.05] px-1.5 text-[10.5px] font-medium text-quiet [font-variant-numeric:tabular-nums]" title={`${more} more stories this week`}>
              +{more}
            </span>
          ) : null}
        </div>
      ))}
      {tip ? (
        <div role="tooltip" className="pointer-events-none absolute z-30 w-[240px] rounded-lg border border-line/10 bg-raised px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.10)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)]" style={{ right: `calc(100% - ${left - 10}px)`, top: tip.y - 18 }}>
          <p className="line-clamp-3 text-fs-12.5 leading-fs-17 text-fore">{tip.item.headline}</p>
          <p className="mt-1 text-fs-11 leading-fs-15 text-quiet">
            {tip.item.source || "News"}, {ago(tip.item.at)}
          </p>
        </div>
      ) : null}
    </>
  );
}

/** The publisher's icon at 70% of the badge (GET /api/publisher-icon/[domain]); its initials when unknown or the icon fails. */
function PublisherMark({ item }: { item: ChartNews }) {
  const [failed, setFailed] = useState(false);
  if (!item.domain || failed) return <>{item.initials}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a same-origin icon proxy; next/image adds nothing here.
    <img
      src={`/api/publisher-icon/${encodeURIComponent(item.domain)}`}
      alt=""
      width={Math.round(BADGE * 0.7)}
      height={Math.round(BADGE * 0.7)}
      decoding="async"
      onError={() => setFailed(true)}
      className="object-contain"
      style={{ width: "70%", height: "70%" }}
    />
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
        <span aria-hidden className="h-0.5 w-3 rounded-full bg-[rgb(var(--sc-price))]" />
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

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchEquity, fetchHistory, type EquityAnswer } from "@/lib/portfolio-client";
import { closeDay, dailyCloses, isDailyRange, nearestIndex, nominalStart, snapshotOf, snapshotPoints, timeScale, timeTicks, type EquityCurve } from "@/lib/workspace/equity";
import { fixtureVariant } from "@/lib/workspace/holdings";
import { HIDDEN, money, pctText } from "@/lib/workspace/positions-view";
import { CHART_QUERY, type ChartRange } from "@/lib/workspace/portfolio-chart";
import { useWorkspace } from "../context";

/**
 * The portfolio card's chart (today/TodayPositions.tsx): the member's real
 * value history over a range. The history is the member's holdings
 * snapshots x market prices, rebuilt on Falcon's server
 * (/api/portfolio/equity, lib/workspace/equity.ts: quantities stay there,
 * values come back), from the moment the portfolio was first saved, never
 * before; the line ends at the live total in a pill with its return over the
 * range. The x axis is market time with closed hours left out (equity.ts
 * timeScale; 1M and longer one point per session close).
 */

export const YOURS_COLOR = "rgb(var(--f-quiet))";
const BENCH = "SPY";

/* ------------------------------------------------------------------ history */

/**
 * The member's value history for a range, refetched on change, after the
 * holdings change, and every few minutes while visible.
 */
export function usePortfolioHistory(range: ChartRange, currency: string, enabled: boolean): { answer: EquityAnswer | null; loading: boolean } {
  const { holdings, getToken } = useWorkspace();
  const query = CHART_QUERY[range];
  const localPaper = holdings.paperInMemory && !holdings.test ? holdings.paper : null;
  const source = holdings.test
    ? `seed:${holdings.seed}`
    : holdings.mode === "fixture"
      ? `fixture:${String(fixtureVariant() ?? true)}`
      : holdings.mode === "sizes"
        ? "member"
        : localPaper
          ? `paper:${localPaper.asOf}:${localPaper.cash}`
          : "none";
  // Re-read after the holdings change too (a save writes a new snapshot).
  const key = `${query}|${currency}|${source}|${holdings.data?.positions.length ?? 0}|${holdings.data?.accounts.length ?? 0}`;
  const [state, setState] = useState<{ key: string; answer: EquityAnswer | null } | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    const load = async () => {
      setLoadingKey(key);
      let answer: EquityAnswer | null = null;
      if (localPaper && source.startsWith("paper:")) {
        // A paper account kept in this browser only: its one snapshot (its cash, from its creation); SPY gives the times.
        const series = await fetchHistory([BENCH], query, ctrl.signal);
        const now = Date.now();
        const from = nominalStart(query, now) ?? series[BENCH]?.t[0] ?? now - 86_400_000;
        const at = Date.parse(localPaper.asOf ?? "") || now;
        const built = snapshotPoints({ snapshots: [{ at, source: "paper", ...snapshotOf([localPaper], []) }], series, from, nowMs: now, currency });
        answer = { points: built.points, firstAt: built.firstAt, from, at: now };
      } else if (source !== "none") {
        const member = holdings.mode === "sizes" && !holdings.test;
        const token = member ? await getToken() : null;
        if (!member || token) {
          const fixture = holdings.test ? holdings.seed ?? false : holdings.mode === "fixture" ? fixtureVariant() ?? true : false;
          answer = await fetchEquity(token ? { Authorization: `Bearer ${token}` } : {}, { range: query, currency, fixture, signal: ctrl.signal });
        }
      }
      if (ctrl.signal.aborted) return;
      setState({ key, answer });
      setLoadingKey(null);
    };
    void load();
    const every = query === "1D" ? 60_000 : query === "1W" ? 2 * 60_000 : 15 * 60_000;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, every);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
    // `key` covers the range, the currency and where the history comes from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return { answer: state?.key === key ? state.answer : null, loading: loadingKey === key };
}

/* ------------------------------------------------------------------ plot */

function useWidth(): { ref: (el: HTMLElement | null) => void; w: number } {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return { ref: setEl, w };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function tipDate(t: number, range: ChartRange): string {
  const q = CHART_QUERY[range];
  // A daily close: its New York session date.
  const close = isDailyRange(q) ? closeDay(t) : null;
  if (close) {
    const [y, m, day] = close.split("-").map(Number) as [number, number, number];
    return y === new Date().getFullYear() ? `${MONTHS[m - 1]} ${day}` : `${MONTHS[m - 1]} ${day}, ${y}`;
  }
  const d = new Date(t);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

const PAD = { top: 12, right: 58, bottom: 22, left: 2 };
const PILL_H = 18;

const path = (xs: readonly number[], ys: readonly number[]) => xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i]!.toFixed(1)}`).join("");

export function PortfolioChart({ curve, range, currency, hidden, height }: { curve: EquityCurve; range: ChartRange; currency: string; hidden: boolean; height: number }) {
  const { ref, w } = useWidth();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const q = CHART_QUERY[range];
  // 1M and longer: one point per session at its close (equity.ts dailyCloses).
  const points = useMemo(() => (isDailyRange(q) ? dailyCloses(curve.points) : curve.points), [curve.points, q]);
  const scale = useMemo(() => timeScale(q, points.map((p) => p.t)), [q, points]);
  const plotW = Math.max(1, w - PAD.left - PAD.right);
  const plotH = Math.max(1, height - PAD.top - PAD.bottom);
  const dateTicks = useMemo(() => timeTicks(scale, Math.max(2, Math.min(5, Math.floor(plotW / 70)))), [scale, plotW]);

  const start = points[0]?.v ?? 0;
  const values = points.map((p) => p.v);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < Math.max(1, Math.abs(hi) * 0.002)) {
    const mid = (hi + lo) / 2;
    const pad = Math.max(1, Math.abs(mid) * 0.01);
    lo = mid - pad;
    hi = mid + pad;
  }
  const span = hi - lo;
  lo -= span * 0.1;
  hi += span * 0.1;
  const xAt = (t: number) => PAD.left + scale.at(t) * plotW;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * plotH;
  const xs = points.map((p) => xAt(p.t));
  const ys = points.map((p) => y(p.v));
  const lastX = xs[xs.length - 1] ?? 0;
  const lastY = ys[ys.length - 1] ?? 0;
  const pillY = Math.min(Math.max(lastY, PILL_H / 2), height - PAD.bottom);
  const dates = dateTicks.reduce<{ x: number; label: string }[]>((kept, k) => {
    const x = xAt(k.t);
    if (!kept.length || x - kept[kept.length - 1]!.x >= 48) kept.push({ x, label: k.label });
    return kept;
  }, []);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    const i = nearestIndex(xs, e.clientX - r.left);
    setHover(i < 0 ? null : i);
  };
  const hp = hover !== null ? points[hover] : null;
  const pctFrom = (v: number, s: number) => (s ? ((v - s) / Math.abs(s)) * 100 : 0);

  return (
    <div ref={ref} className="relative" style={{ height }}>
      {w > 0 ? (
        <svg
          ref={svgRef}
          width={w}
          height={height}
          role="img"
          aria-label={`Yours ${pctText(curve.pct ?? 0, 1)} over ${range}`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          className="block touch-none select-none"
        >
          <line x1={PAD.left} x2={PAD.left + plotW} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="rgb(var(--f-line) / 0.08)" />
          <path d={path(xs, ys)} fill="none" stroke={YOURS_COLOR} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={lastX} cy={lastY} r={2.5} fill={YOURS_COLOR} />
          {dates.map((d) => (
            <text
              key={`${d.label}-${d.x}`}
              x={d.x}
              y={height - 5}
              textAnchor={d.x < PAD.left + 24 ? "start" : d.x > PAD.left + plotW - 24 ? "end" : "middle"}
              className="fill-[rgb(var(--f-fore)/0.45)] text-[10.5px]"
            >
              {d.label}
            </text>
          ))}
          {hp ? (
            <g pointerEvents="none">
              <line x1={xs[hover!]!} x2={xs[hover!]!} y1={PAD.top} y2={PAD.top + plotH} stroke="rgb(var(--f-fore) / 0.2)" />
              <circle cx={xs[hover!]!} cy={ys[hover!]} r={3} fill={YOURS_COLOR} stroke="rgb(var(--f-raised))" strokeWidth={1.5} />
            </g>
          ) : null}
        </svg>
      ) : null}
      {w > 0 && points.length ? <Pill y={pillY} left={lastX + 7} className="bg-quiet text-surface" text={pctText(curve.pct ?? 0, 1)} label="Yours" /> : null}
      {hp ? (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-lg border border-line/[0.08] bg-raised px-2.5 py-1.5 text-fs-12 leading-fs-17 tabular-nums shadow-[0_4px_16px_-4px_rgba(0,0,0,0.18)]"
          style={xs[hover!]! > w / 2 ? { right: w - xs[hover!]! + 10 } : { left: xs[hover!]! + 10 }}
        >
          <div className="text-quiet">{tipDate(hp.t, range)}</div>
          <TipLine color={YOURS_COLOR} name="Yours" value={hidden ? HIDDEN : money(hp.v, currency, { digits: 0 })} pct={pctText(pctFrom(hp.v, start), 2)} />
        </div>
      ) : null}
    </div>
  );
}

function Pill({ y, left, className, text, label }: { y: number; left: number; className: string; text: string; label: string }) {
  return (
    <span
      aria-label={`${label} ${text}`}
      className={`pointer-events-none absolute inline-flex items-center rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums ${className}`}
      style={{ top: y - PILL_H / 2, left, height: PILL_H }}
    >
      {text}
    </span>
  );
}

function TipLine({ color, name, value, pct }: { color: string; name: string; value: string; pct: string }) {
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
      <span className="text-quiet">{name}</span>
      <span className="font-medium text-fore">{value}</span>
      <span className="text-quiet">{pct}</span>
    </div>
  );
}

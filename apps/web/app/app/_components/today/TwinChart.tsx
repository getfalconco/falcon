"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fetchEquity, fetchHistory, type EquityAnswer } from "@/lib/portfolio-client";
import { closeDay, dailyCloses, isDailyRange, nearestIndex, nominalStart, snapshotOf, snapshotPoints, timeScale, timeTicks, type EquityPoint } from "@/lib/workspace/equity";
import { fixtureVariant } from "@/lib/workspace/holdings";
import { HIDDEN, money, pctText } from "@/lib/workspace/positions-view";
import { TWIN_QUERY, spreadLabels, type TwinCurves, type TwinPoint, type TwinRange } from "@/lib/workspace/twin";
import { useWorkspace } from "../context";

/**
 * The Falcon vs Yours chart (today/TodayPositions.tsx): the member's real
 * value history and Falcon's beside it, over a range. The history is the
 * member's holdings snapshots x market prices, rebuilt on Falcon's server
 * (/api/portfolio/equity, lib/workspace/equity.ts: quantities stay there,
 * values come back), from the moment the portfolio was first saved, never
 * before; both lines end at the live totals. Falcon's line is orange, the
 * member's gray, each ending in a pill with its return over the range; the
 * room between them hatched. The x axis is market time with closed hours
 * left out (equity.ts timeScale; 1M and longer one point per session close).
 */

export const FALCON_COLOR = "rgb(var(--f-warn))";
export const YOURS_COLOR = "rgb(var(--f-quiet))";
const BENCH = "SPY";

/* ------------------------------------------------------------------ history */

/** Development only: `twin=1` in the address shows a fixture copy that has made a paper trade (with a fixture portfolio). */
function fixtureTwinOn(): boolean {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("twin") === "1";
}

/**
 * The member's value history for a range, refetched on change, after the
 * holdings change, and every few minutes while visible; with Falcon's side
 * (`answer.falcon`, the paper copy once it has traded) for a signed-in member.
 */
export function useTwinHistory(range: TwinRange, currency: string, enabled: boolean): { answer: EquityAnswer | null; loading: boolean } {
  const { holdings, getToken } = useWorkspace();
  const query = TWIN_QUERY[range];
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
          const twin = member ? "1" : !holdings.test && holdings.mode === "fixture" && fixtureTwinOn() ? "fixture" : null;
          answer = await fetchEquity(token ? { Authorization: `Bearer ${token}` } : {}, { range: query, currency, fixture, twin, signal: ctrl.signal });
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

function tipDate(t: number, range: TwinRange): string {
  const q = TWIN_QUERY[range];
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

/** `solo`: Falcon Duo is off, so only the member's line is drawn. */
export function TwinChart({ curves, range, currency, hidden, height, solo = false }: { curves: TwinCurves; range: TwinRange; currency: string; hidden: boolean; height: number; solo?: boolean }) {
  const { ref, w } = useWidth();
  const hatch = useId().replace(/:/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const q = TWIN_QUERY[range];
  // 1M and longer: one point per session at its close (equity.ts dailyCloses). The Falcon value rides along in `spy`'s place.
  const points = useMemo((): TwinPoint[] => {
    if (!isDailyRange(q)) return curves.points;
    const asEquity: EquityPoint[] = curves.points.map((p) => ({ t: p.t, v: p.yours, spy: p.falcon }));
    return dailyCloses(asEquity).map((p) => ({ t: p.t, yours: p.v, falcon: p.spy ?? p.v }));
  }, [curves.points, q]);
  const scale = useMemo(() => timeScale(q, points.map((p) => p.t)), [q, points]);
  const plotW = Math.max(1, w - PAD.left - PAD.right);
  const plotH = Math.max(1, height - PAD.top - PAD.bottom);
  const dateTicks = useMemo(() => timeTicks(scale, Math.max(2, Math.min(5, Math.floor(plotW / 70)))), [scale, plotW]);

  const start = { yours: points[0]?.yours ?? 0, falcon: points[0]?.falcon ?? 0 };
  const values = points.flatMap((p) => (solo ? [p.yours] : [p.yours, p.falcon]));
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
  const yYours = points.map((p) => y(p.yours));
  const yFalcon = points.map((p) => y(p.falcon));
  // The hatched room between the lines: only where they part.
  const apart = !solo && yYours.some((v, i) => Math.abs(v - yFalcon[i]!) > 0.5);
  const between = apart ? `${path(xs, yFalcon)}${path([...xs].reverse(), [...yYours].reverse()).replace(/^M/, "L")}Z` : "";
  const lastX = xs[xs.length - 1] ?? 0;
  const [pillFalcon, pillYours] = spreadLabels(yFalcon[yFalcon.length - 1] ?? 0, yYours[yYours.length - 1] ?? 0, PILL_H + 3, PILL_H / 2, height - PAD.bottom);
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
          aria-label={solo ? `Yours ${pctText(curves.yours.pct ?? 0, 1)} over ${range}` : `Falcon Duo ${pctText(curves.falcon.pct ?? 0, 1)} and yours ${pctText(curves.yours.pct ?? 0, 1)} over ${range}`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          className="block touch-none select-none"
        >
          <defs>
            <pattern id={hatch} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1={0} y1={0} x2={0} y2={5} stroke="rgb(var(--f-fore) / 0.14)" strokeWidth={1} />
            </pattern>
          </defs>
          <line x1={PAD.left} x2={PAD.left + plotW} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="rgb(var(--f-line) / 0.08)" />
          {between ? <path d={between} fill={`url(#${hatch})`} /> : null}
          <path d={path(xs, yYours)} fill="none" stroke={YOURS_COLOR} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
          {solo ? null : <path d={path(xs, yFalcon)} fill="none" stroke={FALCON_COLOR} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />}
          <circle cx={lastX} cy={yYours[yYours.length - 1]} r={2.5} fill={YOURS_COLOR} />
          {solo ? null : <circle cx={lastX} cy={yFalcon[yFalcon.length - 1]} r={2.5} fill={FALCON_COLOR} />}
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
              <circle cx={xs[hover!]!} cy={yYours[hover!]} r={3} fill={YOURS_COLOR} stroke="rgb(var(--f-raised))" strokeWidth={1.5} />
              {solo ? null : <circle cx={xs[hover!]!} cy={yFalcon[hover!]} r={3} fill={FALCON_COLOR} stroke="rgb(var(--f-raised))" strokeWidth={1.5} />}
            </g>
          ) : null}
        </svg>
      ) : null}
      {w > 0 && points.length ? (
        <>
          {solo ? null : <Pill y={pillFalcon} left={lastX + 7} className="bg-warn text-surface" text={pctText(curves.falcon.pct ?? 0, 1)} label="Falcon" />}
          <Pill y={solo ? (yYours[yYours.length - 1] ?? 0) : pillYours} left={lastX + 7} className="bg-quiet text-surface" text={pctText(curves.yours.pct ?? 0, 1)} label="Yours" />
        </>
      ) : null}
      {hp ? (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-lg border border-line/[0.08] bg-raised px-2.5 py-1.5 text-fs-12 leading-fs-17 tabular-nums shadow-[0_4px_16px_-4px_rgba(0,0,0,0.18)]"
          style={xs[hover!]! > w / 2 ? { right: w - xs[hover!]! + 10 } : { left: xs[hover!]! + 10 }}
        >
          <div className="text-quiet">{tipDate(hp.t, range)}</div>
          {solo ? null : <TipLine color={FALCON_COLOR} name="Falcon" value={hidden ? HIDDEN : money(hp.falcon, currency, { digits: 0 })} pct={pctText(pctFrom(hp.falcon, start.falcon), 2)} />}
          <TipLine color={YOURS_COLOR} name="Yours" value={hidden ? HIDDEN : money(hp.yours, currency, { digits: 0 })} pct={pctText(pctFrom(hp.yours, start.yours), 2)} />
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

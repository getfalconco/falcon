"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  addDays,
  dayDiff,
  dayOfYear,
  formatEnergy,
  formatGw,
  formatPct,
  formatPeople,
  smooth,
  yearLines,
  type PowerPassengersResponse,
  type SeriesStats,
  type Smoothing,
} from "@/lib/power-passengers/math";
import { MONO } from "../parts";
import { CardHeader } from "../shell/ui";

/**
 * Database > Power and travel: electricity demand in the Lower 48 and
 * nine regions (EIA Hourly Electric Grid Monitor) and people through TSA
 * checkpoints, each against its own history (GET /api/power-passengers,
 * lib/power-passengers/math.ts for the definitions).
 *
 * The table picks a series (click, or Up and Down): it drives the year chart
 * and, for electricity, the hourly panels. Left and Right move the day of the
 * year the chart reads out; Esc goes back to the latest day. Charts are plain
 * SVG coloured from the theme tokens, so light and dark need nothing extra.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** dayOfYear of each month's first day (366-day calendar). */
const MONTH_STARTS = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const SHORT: Record<string, string> = {
  US48: "Lower 48",
  PJM: "PJM",
  ERCO: "ERCOT",
  MISO: "MISO",
  CAL: "California",
  SWPP: "SPP",
  NYIS: "New York",
  ISNE: "New England",
  SOCO: "Southern",
  TVA: "TVA",
  TSA: "Air",
};
const SMOOTHINGS: { id: Smoothing; label: string }[] = [
  { id: 1, label: "Daily" },
  { id: 7, label: "7 days" },
  { id: 28, label: "28 days" },
];
/** Line colours for the year chart: the current year in the text colour, earlier ones from the chart tokens. */
const YEAR_STROKE = ["rgb(var(--f-fore))", "rgb(var(--f-iris))", "rgb(var(--f-chart-customer))", "rgb(var(--f-chart-peer))"];

const at = (day: string) => new Date(`${day}T12:00:00Z`);
/** "2026-12-01" -> "1 Dec 2026". */
const longDay = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
/** "2026-12-01" -> "Tue 1 Dec". */
const shortDay = (day: string) => `${WEEKDAYS[at(day).getUTCDay()]} ${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
/** "2026-12-02T14:00:00Z" -> "14:00". */
const hhmm = (hour: string) => hour.slice(11, 16);
const isTyping = (el: Element | null) => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable);
const pctClass = (x: number | null) => (x === null ? "text-faint" : x > 0.0005 ? "text-up" : x < -0.0005 ? "text-down" : "text-quiet");

/** Display units for a series' daily values. */
function unitsOf(s: SeriesStats): { div: number; unit: string; digits: number } {
  if (s.kind === "air") return { div: 1e6, unit: "M", digits: 2 };
  const max = Math.max(0, ...s.daily.v.map((x) => x ?? 0));
  return max >= 1e6 ? { div: 1e6, unit: "TWh", digits: 2 } : { div: 1e3, unit: "GWh", digits: 0 };
}
const amount = (s: SeriesStats, x: number | null) => (s.kind === "air" ? formatPeople(x) : formatEnergy(x));

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.floor(el.clientWidth)));
    ro.observe(el);
    setW(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function useUtcClock(): string {
  const [now, setNow] = useState("");
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString().slice(11, 19));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function PowerPassengersView() {
  const [data, setData] = useState<PowerPassengersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState("US48");
  const [powerSel, setPowerSel] = useState("US48");
  const [smoothing, setSmoothing] = useState<Smoothing>(7);
  /** Day of the year the chart reads out; null is the latest day. */
  const [cursor, setCursor] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [gridRef, width] = useWidth<HTMLDivElement>();
  const clock = useUtcClock();

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/power-passengers", { signal: ctrl.signal })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as (PowerPassengersResponse & { error?: string }) | null;
        if (!res.ok || !body?.series) throw new Error(body?.error ?? `Could not load (HTTP ${res.status})`);
        setData(body);
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => ctrl.abort();
  }, []);

  const series = useMemo(() => data?.series ?? [], [data]);
  const selected = series.find((s) => s.id === sel) ?? series[0] ?? null;
  const power = series.find((s) => s.id === powerSel) ?? series.find((s) => s.id === "US48") ?? null;
  const us48 = series.find((s) => s.id === "US48") ?? null;
  const air = series.find((s) => s.kind === "air") ?? null;

  const pick = useCallback(
    (id: string) => {
      setSel(id);
      const s = series.find((x) => x.id === id);
      if (s?.kind === "power") setPowerSel(id);
    },
    [series],
  );

  const endDoy = selected?.end ? dayOfYear(selected.end) : 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(document.activeElement)) return;
      if (!rootRef.current?.offsetParent || !series.length) return;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const i = series.findIndex((s) => s.id === sel);
        const next = series[Math.min(series.length - 1, Math.max(0, i + (e.key === "ArrowUp" ? -1 : 1)))];
        if (next) pick(next.id);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1);
        setCursor((c) => {
          const n = Math.min(endDoy, Math.max(0, (c ?? endDoy) + step));
          return n === endDoy ? null : n;
        });
      } else if (e.key === "Escape") {
        setCursor(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [endDoy, pick, sel, series]);

  const two = width >= 1060;

  return (
    <>
      <CardHeader
        title="Power and travel"
        rule={false}
        actions={
          <div className="flex min-w-0 items-center gap-3 text-fs-11.5 text-quiet" style={{ fontFamily: MONO }}>
            {data?.asOf.power || data?.asOf.air ? (
              <span className="hidden truncate sm:inline">
                Demand to {data.asOf.power ? longDay(data.asOf.power) : "n/a"}, airports to {data.asOf.air ? longDay(data.asOf.air) : "n/a"}
              </span>
            ) : null}
            <span className="tabular-nums text-faint">{clock ? `${clock} UTC` : ""}</span>
          </div>
        }
      />

      <div ref={rootRef} className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
        <div ref={gridRef} className="flex flex-col gap-3">
          {error ? <Empty text={error} /> : !data ? <Empty text="Loading demand and travel numbers" /> : data.source === "none" || !series.some((s) => s.end) ? <Empty text={data.notes.join(". ") || "No data yet"} /> : null}

          {data && us48 && air ? <StatStrip us48={us48} air={air} wide={width >= 900} /> : null}

          {data && selected ? (
            <>
              <div className={`grid gap-3 ${two ? "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" : "grid-cols-1"}`}>
                <SeriesTable series={series} sel={sel} onPick={pick} />
                <YearPanel s={selected} smoothing={smoothing} onSmoothing={setSmoothing} cursor={cursor} onCursor={setCursor} />
              </div>
              <div className={`grid gap-3 ${two ? "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" : "grid-cols-1"}`}>
                <WeekHeatmap data={data} sel={sel} onPick={pick} />
                <ScatterPanel series={series} sel={sel} onPick={pick} />
              </div>
              <div className={`grid gap-3 ${two ? "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" : "grid-cols-1"}`}>
                {power ? <HourlyPanel s={power} /> : <div />}
                {air ? <AirPanel s={air} /> : null}
              </div>
            </>
          ) : null}
          <footer className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 px-1 pt-1 text-fs-11.5 text-quiet">
            <span className="min-w-0 max-w-[900px]">
              Sources: U.S. Energy Information Administration, Hourly Electric Grid Monitor (Form EIA-930); Transportation Security Administration, checkpoint travel numbers. Electricity days are Eastern time, as EIA&apos;s daily numbers; hours are UTC.
              A day is the average of the last 7. Changes compare the same days 52 weeks earlier; year to date compares the same calendar days; the 3-year average is the same 7 days 52, 104 and 156 weeks earlier; the 52-week range is the lowest and highest day.
              {data?.notes.length ? <span className="text-faint"> {data.notes.join(". ")}.</span> : null}
            </span>
            <span className="flex flex-wrap gap-x-3 text-faint">
              <Key k="↑ ↓">series</Key>
              <Key k="← →">day of the year</Key>
              <Key k="Esc">clear</Key>
            </span>
          </footer>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ parts */

function Empty({ text }: { text: string }) {
  return <div className="flex h-40 items-center justify-center text-fs-13 text-quiet">{text}</div>;
}

function Key({ k, children }: { k: string; children: string }) {
  return (
    <span>
      <kbd className="rounded border border-line/[0.1] px-1 text-[10.5px] text-quiet" style={{ fontFamily: MONO }}>
        {k}
      </kbd>{" "}
      {children}
    </span>
  );
}

function Panel({ title, right, children, className = "" }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-lg border border-line/[0.08] px-3 pb-3 pt-2.5 ${className}`}>
      <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 truncate text-fs-12.5 font-medium text-fore">{title}</h3>
        {right ? <div className="flex shrink-0 items-center gap-2 text-fs-11.5 text-quiet">{right}</div> : null}
      </div>
      {children}
    </section>
  );
}

function Pct({ x, className = "" }: { x: number | null; className?: string }) {
  return <span className={`tabular-nums ${pctClass(x)} ${className}`}>{x === null ? "n/a" : formatPct(x)}</span>;
}

function Stat({ label, children, big = false }: { label: string; children: ReactNode; big?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-fs-11 leading-tight text-quiet">{label}</div>
      <div className={`whitespace-nowrap tabular-nums text-fore ${big ? "text-fs-22 font-medium leading-tight" : "text-fs-14"}`}>{children}</div>
    </div>
  );
}

function StatStrip({ us48, air, wide }: { us48: SeriesStats; air: SeriesStats; wide: boolean }) {
  const h = us48.hourly;
  const last = h?.last ?? null;
  return (
    <div className={`grid gap-3 ${wide ? "grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : "grid-cols-1"}`}>
      <section className="rounded-lg border border-line/[0.08] px-3 py-2.5">
        <div className="mb-2 text-fs-12.5 font-medium text-fore">Lower 48 states</div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(116px,1fr))] items-end gap-x-4 gap-y-3">
          <Stat label={last ? `Load, hour to ${hhmm(last.hour)} UTC` : "Load"} big>
            {last ? formatGw(last.mw) : "n/a"}
          </Stat>
          <Stat label="A day, 7 days" big>
            {formatEnergy(us48.avg7) || "n/a"}
          </Stat>
          <Stat label="On the hour before">
            <Pct x={last?.h1 ?? null} />
          </Stat>
          <Stat label="On a day ago">
            <Pct x={last?.h24 ?? null} />
          </Stat>
          <Stat label="On a week ago">
            <Pct x={last?.h168 ?? null} />
          </Stat>
          <Stat label="On the year, 7 days">
            <Pct x={us48.d7} />
          </Stat>
          <Stat label="On the year, 28 days">
            <Pct x={us48.d28} />
          </Stat>
          <Stat label={h?.high ? `14-day high, ${shortDay(startDay(h.high.hour))} ${hhmm(h.high.hour)}` : "14-day high"}>{h?.high ? formatGw(h.high.mw) : "n/a"}</Stat>
          <Stat label={h?.low ? `14-day low, ${shortDay(startDay(h.low.hour))} ${hhmm(h.low.hour)}` : "14-day low"}>{h?.low ? formatGw(h.low.mw) : "n/a"}</Stat>
          <Stat label={us48.end ? `${us48.end.slice(0, 4)} to date` : "Year to date"}>
            {us48.ytdTotal !== null ? `${Math.round(us48.ytdTotal / 1e6).toLocaleString("en-US")} TWh ` : "n/a "}
            <Pct x={us48.ytd} className="text-fs-12.5" />
          </Stat>
          <Stat label="On 3-year average">
            <Pct x={us48.avg3} />
          </Stat>
        </div>
      </section>
      <section className="rounded-lg border border-line/[0.08] px-3 py-2.5">
        <div className="mb-2 text-fs-12.5 font-medium text-fore">Air passengers</div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(116px,1fr))] items-end gap-x-4 gap-y-3">
          <Stat label={air.end ? `${shortDay(air.end)}, screened` : "Screened"} big>
            {air.day !== null ? `${(air.day / 1e6).toFixed(2)} million` : "n/a"}
          </Stat>
          <Stat label="On that weekday a year ago">
            <Pct x={air.dayOnYear} />
          </Stat>
          <Stat label="A day, 7 days">{formatPeople(air.avg7) || "n/a"}</Stat>
          <Stat label={air.end ? `${air.end.slice(0, 4)} to date` : "Year to date"}>{formatPeople(air.ytdTotal) || "n/a"}</Stat>
          <Stat label="On the year, 7 days">
            <Pct x={air.d7} />
          </Stat>
          <Stat label={air.end ? `On ${Number(air.end.slice(0, 4)) - 1}, to date` : "On last year"}>
            <Pct x={air.ytd} />
          </Stat>
        </div>
      </section>
    </div>
  );
}

/** EIA hours are named by their end; the day they belong to starts an hour earlier. */
function startDay(hour: string): string {
  return new Date(Date.parse(hour) - 3_600_000).toISOString().slice(0, 10);
}

/* --------------------------------------------------------------- the table */

function Spark({ s }: { s: SeriesStats }) {
  const v = s.daily.v.slice(-90);
  const w = 96;
  const h = 22;
  const nums = v.filter((x): x is number => x !== null);
  if (nums.length < 2) return <svg width={w} height={h} aria-hidden />;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  const y = (x: number) => h - 2 - ((x - lo) / (hi - lo || 1)) * (h - 4);
  let d = "";
  v.forEach((x, i) => {
    if (x === null) return;
    d += `${d && v[i - 1] !== null ? "L" : "M"}${((i / (v.length - 1)) * w).toFixed(1)},${y(x).toFixed(1)}`;
  });
  return (
    <svg width={w} height={h} className="block" aria-hidden>
      <path d={d} fill="none" className="stroke-fore/70" strokeWidth={1} />
    </svg>
  );
}

function RangeBar({ s }: { s: SeriesStats }) {
  const r = s.range;
  if (!r || r.now === null) return <span className="text-faint">n/a</span>;
  const p = (r.now - r.low) / (r.high - r.low || 1);
  return (
    <span className="relative block h-3 w-[72px]" title={`52-week low ${amount(s, r.low)} (${longDay(r.lowDay)}), high ${amount(s, r.high)} (${longDay(r.highDay)})`}>
      <span className="absolute left-0 right-0 top-1/2 h-px bg-line/25" />
      <span className="absolute top-0.5 h-2 w-[3px] -translate-x-1/2 rounded-sm bg-fore" style={{ left: `${Math.max(0, Math.min(1, p)) * 100}%` }} />
    </span>
  );
}

function SeriesTable({ series, sel, onPick }: { series: SeriesStats[]; sel: string; onPick: (id: string) => void }) {
  return (
    <Panel title="Demand and travel against their own history" right={<span>change on the same days a year earlier</span>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-fs-12">
          <thead>
            <tr className="text-left text-fs-11 text-quiet">
              <th className="py-1 pr-2 font-normal">Series</th>
              <th className="px-2 py-1 font-normal">Last 90 days</th>
              <th className="px-2 py-1 text-right font-normal" title="The average day over the last 7">
                A day
              </th>
              <th className="px-2 py-1 text-right font-normal">7 days</th>
              <th className="px-2 py-1 text-right font-normal">28 days</th>
              <th className="px-2 py-1 text-right font-normal">Year to date</th>
              <th className="px-2 py-1 text-right font-normal">3-year avg</th>
              <th className="py-1 pl-2 font-normal">52 weeks</th>
            </tr>
          </thead>
          <tbody>
            {series.map((s) => {
              const on = s.id === sel;
              return (
                <tr
                  key={s.id}
                  onClick={() => onPick(s.id)}
                  aria-selected={on}
                  className={`cursor-pointer border-t border-line/[0.06] ${on ? "bg-line/[0.05]" : "hover:bg-line/[0.03]"} ${s.kind === "air" ? "border-t-line/[0.14]" : ""}`}
                >
                  <td className={`whitespace-nowrap py-1 pr-2 ${on ? "font-medium text-fore" : "text-fore/85"}`}>
                    <span className={`mr-1.5 inline-block h-3 w-[3px] translate-y-0.5 rounded-sm ${on ? "bg-fore" : "bg-transparent"}`} aria-hidden />
                    {s.label}
                  </td>
                  <td className="px-2 py-1">
                    <Spark s={s} />
                  </td>
                  <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums text-fore" title={s.end ? `${shortDay(s.end)}: ${amount(s, s.day)}` : undefined}>
                    {amount(s, s.avg7) || "n/a"}
                  </td>
                  <td className="px-2 py-1 text-right">
                    <Pct x={s.d7} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <Pct x={s.d28} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <Pct x={s.ytd} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <Pct x={s.avg3} />
                  </td>
                  <td className="py-1 pl-2">
                    <RangeBar s={s} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ year chart */

function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-line/[0.05] p-0.5">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={String(o.id)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={`h-6 whitespace-nowrap rounded-md px-2 text-fs-11.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20 ${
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

function niceTicks(lo: number, hi: number, n = 4): number[] {
  const step = (hi - lo) / n;
  return Array.from({ length: n + 1 }, (_, i) => lo + step * i);
}

function YearPanel({ s, smoothing, onSmoothing, cursor, onCursor }: { s: SeriesStats; smoothing: Smoothing; onSmoothing: (v: Smoothing) => void; cursor: number | null; onCursor: (v: number | null) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const yl = useMemo(() => (s.end ? yearLines(s.daily, s.end, smoothing) : null), [s, smoothing]);
  const u = unitsOf(s);
  const H = 210;
  const BAR_H = 54;
  const L = 44;
  const R = 8;
  const T = 8;
  const B = 18;
  const plotW = Math.max(10, w - L - R);
  const x = (k: number) => L + (k / 365) * plotW;
  const { lo, hi } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const l of yl?.lines ?? []) for (const v of l.v) if (v !== null) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    if (!Number.isFinite(lo)) return { lo: 0, hi: 1 };
    const pad = (hi - lo) * 0.04;
    return { lo: lo - pad, hi: hi + pad };
  }, [yl]);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const path = (v: (number | null)[]) => {
    let d = "";
    v.forEach((p, k) => {
      if (p === null) return;
      d += `${d && v[k - 1] !== null && v[k - 1] !== undefined ? "L" : "M"}${x(k).toFixed(1)},${y(p).toFixed(1)}`;
    });
    return d;
  };
  const band = useMemo(() => {
    if (!yl) return "";
    let top = "";
    let bottom: string[] = [];
    let out = "";
    const flush = () => {
      if (top) out += `${top}L${bottom.reverse().join("L")}Z`;
      top = "";
      bottom = [];
    };
    for (let k = 0; k < 366; k++) {
      const a = yl.band.lo[k];
      const b = yl.band.hi[k];
      if (a === null || b === null) {
        flush();
        continue;
      }
      top += `${top ? "L" : "M"}${x(k).toFixed(1)},${y(b).toFixed(1)}`;
      bottom.push(`${x(k).toFixed(1)},${y(a).toFixed(1)}`);
    }
    flush();
    return out;
    // x and y depend on w, lo, hi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yl, w, lo, hi]);

  if (!yl || !s.end) return <Panel title={`${s.label}, the year against the last three`}>{null}</Panel>;
  const endK = dayOfYear(s.end);
  const k = cursor === null ? endK : Math.min(cursor, endK);
  const cursorDay = dayFromDoy(yl.year, k);
  const fmt = (v: number | null) => (v === null ? "n/a" : `${(v / u.div).toLocaleString("en-US", { minimumFractionDigits: u.digits, maximumFractionDigits: u.digits })}`);
  const barMax = Math.max(0.05, ...yl.onYear.map((v) => Math.abs(v ?? 0)));
  const bx = (kk: number) => x(kk);
  const barW = Math.max(1, plotW / 366 - 0.3);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const kk = Math.round(((e.clientX - r.left - L) / plotW) * 365);
    if (kk >= 0 && kk <= endK) onCursor(kk === endK ? null : kk);
  };

  return (
    <Panel
      title={`${s.label}, the year against the last three`}
      right={<Segmented label="Smoothing" options={SMOOTHINGS} value={smoothing} onChange={onSmoothing} />}
    >
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-fs-11.5">
        <span className="font-medium text-fore">{cursorDay ? shortDay(cursorDay) : ""}</span>
        {yl.lines.map((l, i) => (
          <span key={l.year} className="inline-flex items-center gap-1 tabular-nums text-quiet">
            <span className="inline-block h-[2px] w-3 rounded" style={{ background: YEAR_STROKE[i] }} aria-hidden />
            {l.year} <span className="text-fore">{fmt(l.v[k] ?? null)}</span>
          </span>
        ))}
        <span className="text-faint">{u.unit}{smoothing > 1 ? `, ${smoothing}-day average` : ""}</span>
        <span className="ml-auto">
          on a year earlier <Pct x={yl.onYear[k] ?? null} />
        </span>
      </div>
      <div ref={ref} className="w-full">
        {w > 0 ? (
          <svg width={w} height={H + BAR_H} className="block select-none" onMouseMove={onMove} onMouseLeave={() => undefined} role="img" aria-label={`${s.label}: ${yl.year} against the three years before`}>
            {niceTicks(lo, hi).map((t) => (
              <g key={t}>
                <line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="stroke-line/[0.07]" />
                <text x={L - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-quiet text-[10px] tabular-nums" style={{ fontFamily: MONO }}>
                  {(t / u.div).toFixed(u.digits === 0 ? 0 : 2)}
                </text>
              </g>
            ))}
            {MONTH_STARTS.map((m, i) => (
              <text key={m} x={x(m + 15)} y={H - 4} textAnchor="middle" className="fill-faint text-[10px]">
                {MONTHS[i]}
              </text>
            ))}
            <path d={band} className="fill-fore/[0.07]" />
            {[...yl.lines].reverse().map((l, ri) => {
              const i = yl.lines.length - 1 - ri;
              return <path key={l.year} d={path(l.v)} fill="none" stroke={YEAR_STROKE[i]} strokeWidth={i === 0 ? 2 : 1} strokeOpacity={i === 0 ? 1 : 0.75} strokeLinejoin="round" />;
            })}
            <line x1={x(k)} x2={x(k)} y1={T} y2={H + BAR_H - 2} className="stroke-fore/30" strokeDasharray="2 3" />
            {yl.lines[0]?.v[k] !== null && yl.lines[0]?.v[k] !== undefined ? <circle cx={x(k)} cy={y(yl.lines[0].v[k]!)} r={3} className="fill-fore" /> : null}

            {/* Each day of this year against 52 weeks earlier. */}
            <g transform={`translate(0, ${H + 4})`}>
              <line x1={L} x2={w - R} y1={(BAR_H - 10) / 2} y2={(BAR_H - 10) / 2} className="stroke-line/15" />
              {yl.onYear.map((v, kk) =>
                v === null ? null : (
                  <rect
                    key={kk}
                    x={bx(kk) - barW / 2}
                    width={barW}
                    y={v >= 0 ? (BAR_H - 10) / 2 - (v / barMax) * ((BAR_H - 10) / 2) : (BAR_H - 10) / 2}
                    height={Math.max(0.5, (Math.abs(v) / barMax) * ((BAR_H - 10) / 2))}
                    className={v >= 0 ? "fill-up/80" : "fill-down/80"}
                  />
                ),
              )}
              <text x={L - 6} y={4} dy="0.32em" textAnchor="end" className="fill-quiet text-[10px]" style={{ fontFamily: MONO }}>
                +{Math.round(barMax * 100)}%
              </text>
              <text x={L - 6} y={BAR_H - 14} dy="0.32em" textAnchor="end" className="fill-quiet text-[10px]" style={{ fontFamily: MONO }}>
                {"−"}
                {Math.round(barMax * 100)}%
              </text>
              <text x={w - R} y={4} dy="0.32em" textAnchor="end" className="fill-faint text-[10px]">
                {yl.year} on {yl.year - 1}, each day
              </text>
            </g>
          </svg>
        ) : null}
      </div>
    </Panel>
  );
}

/** The date at a dayOfYear index in `year` (null for 29 Feb in a common year). */
function dayFromDoy(year: number, k: number): string | null {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  if (!leap && k === 59) return null;
  const i = !leap && k > 59 ? k - 1 : k;
  return addDays(`${year}-01-01`, i);
}

/* ------------------------------------------------------------ heatmap */

function WeekHeatmap({ data, sel, onPick }: { data: PowerPassengersResponse; sel: string; onPick: (id: string) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const LABEL = 138;
  const ROW = 19;
  const top = 14;
  const n = data.weekEnds.length;
  const cellW = Math.max(3, (w - LABEL - 4) / Math.max(1, n));
  const cap = Math.min(0.3, Math.max(0.05, ...data.series.flatMap((s) => s.weeks.map((x) => Math.abs(x ?? 0)))));
  const fill = (x: number | null) => {
    if (x === null) return "rgb(var(--f-line) / 0.04)";
    const a = 0.1 + 0.85 * Math.min(1, Math.abs(x) / cap);
    return x >= 0 ? `rgb(var(--f-up) / ${a.toFixed(2)})` : `rgb(var(--f-down) / ${a.toFixed(2)})`;
  };
  const H = top + data.series.length * ROW + 4;
  return (
    <Panel
      title="Fifty-two weeks, change on a year earlier"
      right={
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <span>{formatPct(-cap, 0)}</span>
          <span className="inline-block h-2 w-16 rounded-sm" style={{ background: "linear-gradient(90deg, rgb(var(--f-down)), rgb(var(--f-line) / 0.06), rgb(var(--f-up)))" }} aria-hidden />
          <span>{formatPct(cap, 0)}</span>
          <span className="text-faint">week ending</span>
        </span>
      }
    >
      <div ref={ref} className="w-full">
        {w > 0 ? (
          <svg width={w} height={H} className="block" role="img" aria-label="Weekly change on a year earlier per series">
            {data.weekEnds.map((d, i) =>
              i === 0 || d.slice(5, 7) !== data.weekEnds[i - 1]!.slice(5, 7) ? (
                <text key={d} x={LABEL + i * cellW} y={9} className="fill-faint text-[10px]">
                  {MONTHS[Number(d.slice(5, 7)) - 1]}
                </text>
              ) : null,
            )}
            {data.series.map((s, r) => (
              <g key={s.id} onClick={() => onPick(s.id)} className="cursor-pointer">
                <text x={0} y={top + r * ROW + ROW / 2} dy="0.32em" className={`text-[11px] ${s.id === sel ? "fill-fore font-medium" : "fill-quiet"}`}>
                  {s.label}
                </text>
                {s.weeks.map((x, i) => (
                  <rect key={i} x={LABEL + i * cellW + 0.5} y={top + r * ROW + 1} width={Math.max(1, cellW - 1)} height={ROW - 2} rx={1.5} style={{ fill: fill(x) }}>
                    <title>{`${s.label}, week ending ${longDay(data.weekEnds[i]!)}: ${x === null ? "n/a" : formatPct(x)}`}</title>
                  </rect>
                ))}
                {s.id === sel ? <rect x={LABEL - 2} y={top + r * ROW} width={w - LABEL + 1} height={ROW} rx={3} fill="none" className="stroke-fore/40" /> : null}
              </g>
            ))}
          </svg>
        ) : null}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ scatter */

function ScatterPanel({ series, sel, onPick }: { series: SeriesStats[]; sel: string; onPick: (id: string) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const pts = series.filter((s) => s.ytd !== null && s.d7 !== null);
  const H = 240;
  const P = { l: 36, r: 12, t: 10, b: 22 };
  const roundUp = (v: number) => Math.max(0.02, Math.ceil(v * 100) / 100);
  const xm = roundUp(Math.max(...pts.map((s) => Math.abs(s.ytd!)), 0.01) * 1.15);
  const ym = roundUp(Math.max(...pts.map((s) => Math.abs(s.d7!)), 0.01) * 1.15);
  const x = (v: number) => P.l + ((v + xm) / (2 * xm)) * (w - P.l - P.r);
  const y = (v: number) => P.t + ((ym - v) / (2 * ym)) * (H - P.t - P.b);
  // Labels: right of the dot, else left, else nudged down, whichever does not cover one already placed.
  // Every dot is an obstacle too.
  const placed: { x0: number; x1: number; y: number }[] = pts.map((s) => ({ x0: x(s.ytd!) - 4, x1: x(s.ytd!) + 4, y: y(s.d7!) }));
  const labels = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  for (const s of [...pts].sort((a, b) => (a.id === sel ? -1 : b.id === sel ? 1 : 0))) {
    const cx = x(s.ytd!);
    const cy = y(s.d7!);
    const tw = (SHORT[s.id] ?? s.label).length * 5.8;
    const tries: { x: number; y: number; anchor: "start" | "end" }[] = [
      { x: cx + 7, y: cy, anchor: "start" },
      { x: cx - 7, y: cy, anchor: "end" },
      { x: cx + 7, y: cy + 11, anchor: "start" },
      { x: cx - 7, y: cy - 11, anchor: "end" },
    ];
    const box = (t: (typeof tries)[number]) => ({ x0: t.anchor === "start" ? t.x : t.x - tw, x1: t.anchor === "start" ? t.x + tw : t.x, y: t.y });
    const fits = (t: (typeof tries)[number]) => {
      const b = box(t);
      return b.x0 >= 0 && b.x1 <= w && !placed.some((p) => Math.abs(p.y - b.y) < 11 && p.x0 < b.x1 && b.x0 < p.x1);
    };
    const own = placed.findIndex((p) => p.x0 === cx - 4 && p.y === cy);
    const mine = own >= 0 ? placed.splice(own, 1)[0] : undefined;
    const pick = tries.find(fits) ?? tries[cx < w - 90 ? 0 : 1]!;
    if (mine) placed.push(mine);
    placed.push(box(pick));
    labels.set(s.id, pick);
  }
  return (
    <Panel title="This year against this week" right={<span>year to date across, last 7 days up</span>}>
      <div ref={ref} className="w-full">
        {w > 0 ? (
          <svg width={w} height={H} className="block" role="img" aria-label="Year to date change against the last 7 days' change">
            <line x1={x(0)} x2={x(0)} y1={P.t} y2={H - P.b} className="stroke-line/20" />
            <line x1={P.l} x2={w - P.r} y1={y(0)} y2={y(0)} className="stroke-line/20" />
            {[-xm, -xm / 2, xm / 2, xm].map((t) => (
              <text key={`x${t}`} x={x(t)} y={H - 6} textAnchor="middle" className="fill-faint text-[10px]" style={{ fontFamily: MONO }}>
                {formatPct(t, 0)}
              </text>
            ))}
            {[-ym, ym].map((t) => (
              <text key={`y${t}`} x={P.l - 4} y={y(t)} dy="0.32em" textAnchor="end" className="fill-faint text-[10px]" style={{ fontFamily: MONO }}>
                {formatPct(t, 0)}
              </text>
            ))}
            <text x={w - P.r - 2} y={P.t + 10} textAnchor="end" className="fill-faint text-[10px]">
              up this year, up this week
            </text>
            <text x={P.l + 4} y={H - P.b - 6} className="fill-faint text-[10px]">
              down this year, down this week
            </text>
            {pts.map((s) => {
              const on = s.id === sel;
              const cx = x(s.ytd!);
              const cy = y(s.d7!);
              const lab = labels.get(s.id)!;
              return (
                <g key={s.id} onClick={() => onPick(s.id)} className="cursor-pointer">
                  <title>{`${s.label}: year to date ${formatPct(s.ytd)}, 7 days ${formatPct(s.d7)}`}</title>
                  <circle cx={cx} cy={cy} r={on ? 5 : 3.5} className={on ? "fill-fore" : s.kind === "air" ? "fill-iris" : "fill-fore/55"} />
                  <text x={lab.x} y={lab.y} dy="0.32em" textAnchor={lab.anchor} className={`text-[10.5px] ${on ? "fill-fore font-medium" : "fill-quiet"}`}>
                    {SHORT[s.id] ?? s.label}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : null}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ hourly */

function HourlyPanel({ s }: { s: SeriesStats }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = s.hourly;
  if (!h || !h.high || !h.low) return <Panel title={`${SHORT[s.id] ?? s.label}, each hour`}>{<Empty text="No hourly data" />}</Panel>;
  const gw = (mw: number) => (mw / 1000).toLocaleString("en-US", { maximumFractionDigits: mw >= 100_000 ? 0 : 1 });
  const n = h.mw.length;
  const LH = 120;
  const L = 36;
  const R = 6;
  const lo = h.low.mw;
  const hi = h.high.mw;
  const x = (i: number) => L + (i / Math.max(1, n - 1)) * (w - L - R);
  const y = (v: number) => 6 + (1 - (v - lo) / (hi - lo || 1)) * (LH - 22);
  let d = "";
  h.mw.forEach((v, i) => {
    if (v === null) return;
    d += `${d && h.mw[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  // Heatmap: one column per UTC date, one row per hour of the day (the hour's start).
  const firstStart = new Date(Date.parse(h.from) - 3_600_000);
  const day0 = firstStart.toISOString().slice(0, 10);
  const cols = dayDiff(day0, new Date(Date.parse(h.from) + (n - 2) * 3_600_000).toISOString().slice(0, 10)) + 1;
  const ROWH = 6;
  const HM = 24 * ROWH;
  const cw = (w - L - R) / Math.max(1, cols);
  const cells: { c: number; r: number; v: number }[] = [];
  h.mw.forEach((v, i) => {
    if (v === null) return;
    const start = new Date(Date.parse(h.from) + (i - 1) * 3_600_000);
    cells.push({ c: dayDiff(day0, start.toISOString().slice(0, 10)), r: start.getUTCHours(), v });
  });
  const midnights: number[] = [];
  for (let i = 0; i < n; i++) if (new Date(Date.parse(h.from) + i * 3_600_000).getUTCHours() === 0) midnights.push(i);

  return (
    <Panel
      title={`${SHORT[s.id] ?? s.label}, each hour`}
      right={
        <span className="tabular-nums">
          high {gw(hi)}, low {gw(lo)}, mean {h.mean !== null ? gw(h.mean) : "n/a"} GW, UTC
        </span>
      }
    >
      <div ref={ref} className="w-full">
        {w > 0 ? (
          <svg width={w} height={LH + HM + 20} className="block" role="img" aria-label={`${s.label}: hourly load over 14 days`}>
            {[lo, (lo + hi) / 2, hi].map((t) => (
              <g key={t}>
                <line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="stroke-line/[0.07]" />
                <text x={L - 4} y={y(t)} dy="0.32em" textAnchor="end" className="fill-quiet text-[10px]" style={{ fontFamily: MONO }}>
                  {gw(t)}
                </text>
              </g>
            ))}
            {midnights.map((i) => (
              <line key={i} x1={x(i)} x2={x(i)} y1={6} y2={LH - 16} className="stroke-line/[0.06]" />
            ))}
            <path d={d} fill="none" className="stroke-fore" strokeWidth={1.25} strokeLinejoin="round" />
            <circle cx={x(h.mw.length - 1)} cy={y(h.mw[h.mw.length - 1] ?? lo)} r={2.5} className="fill-fore" />
            {midnights
              .filter((_, k) => k % 2 === 0)
              .map((i) => {
                const day = new Date(Date.parse(h.from) + i * 3_600_000).toISOString().slice(0, 10);
                return (
                  <text key={i} x={x(i)} y={LH - 4} textAnchor="middle" className="fill-faint text-[10px]">
                    {WEEKDAYS[at(day).getUTCDay()]} {Number(day.slice(8, 10))}
                  </text>
                );
              })}
            <g transform={`translate(0, ${LH + 4})`}>
              {cells.map((c) => (
                <rect key={`${c.c}-${c.r}`} x={L + c.c * cw + 0.5} y={c.r * ROWH} width={Math.max(1, cw - 1)} height={ROWH - 0.5} style={{ fill: `rgb(var(--f-fore) / ${(0.06 + 0.84 * ((c.v - lo) / (hi - lo || 1))).toFixed(2)})` }}>
                  <title>{`${longDay(new Date(Date.parse(day0 + "T00:00:00Z") + c.c * 86_400_000).toISOString().slice(0, 10))}, ${String(c.r).padStart(2, "0")}:00 UTC: ${formatGw(c.v)}`}</title>
                </rect>
              ))}
              {[0, 6, 12, 18].map((r) => (
                <text key={r} x={L - 4} y={r * ROWH + ROWH / 2} dy="0.32em" textAnchor="end" className="fill-faint text-[9.5px]" style={{ fontFamily: MONO }}>
                  {String(r).padStart(2, "0")}
                </text>
              ))}
              <text x={L} y={HM + 12} className="fill-faint text-[10px]">
                {shortDay(day0)}
              </text>
              <text x={w - R} y={HM + 12} textAnchor="end" className="fill-faint text-[10px]">
                {shortDay(addDays(day0, cols - 1))}
              </text>
            </g>
          </svg>
        ) : null}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ air */

function AirPanel({ s }: { s: SeriesStats }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const DAYS = 150;
  const v = s.daily.v.slice(-DAYS);
  const from = s.end ? addDays(s.end, -(v.length - 1)) : s.daily.from;
  const avg = useMemo(() => smooth(s.daily.v, 7).slice(-DAYS), [s]);
  const H = 284;
  const L = 36;
  const R = 6;
  const T = 8;
  const B = 18;
  const hi = Math.max(1, ...v.map((x) => x ?? 0)) * 1.04;
  const bw = (w - L - R) / Math.max(1, v.length);
  const y = (x: number) => T + (1 - x / hi) * (H - T - B);
  let d = "";
  avg.forEach((a, i) => {
    if (a === null) return;
    d += `${d && avg[i - 1] !== null ? "L" : "M"}${(L + (i + 0.5) * bw).toFixed(1)},${y(a).toFixed(1)}`;
  });
  return (
    <Panel title="Air passengers, each day" right={<span>people screened, bars; 7-day average, line</span>}>
      <div ref={ref} className="w-full">
        {w > 0 ? (
          <svg width={w} height={H} className="block" role="img" aria-label="TSA checkpoint numbers over 150 days">
            {[1e6, 2e6, 3e6]
              .filter((t) => t < hi)
              .map((t) => (
                <g key={t}>
                  <line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="stroke-line/[0.07]" />
                  <text x={L - 4} y={y(t)} dy="0.32em" textAnchor="end" className="fill-quiet text-[10px]" style={{ fontFamily: MONO }}>
                    {t / 1e6}M
                  </text>
                </g>
              ))}
            {v.map((x, i) =>
              x === null ? null : (
                <rect key={i} x={L + i * bw + 0.25} y={y(x)} width={Math.max(0.5, bw - 0.5)} height={H - B - y(x)} className={i === v.length - 1 ? "fill-fore/60" : "fill-fore/[0.16]"}>
                  <title>{`${shortDay(addDays(from, i))} ${addDays(from, i).slice(0, 4)}: ${x.toLocaleString("en-US")}`}</title>
                </rect>
              ),
            )}
            <path d={d} fill="none" className="stroke-fore" strokeWidth={1.5} strokeLinejoin="round" />
            {v.map((_, i) => {
              const day = addDays(from, i);
              return day.endsWith("-01") && L + i * bw < w - R - 24 ? (
                <text key={day} x={L + i * bw} y={H - 4} className="fill-faint text-[10px]">
                  {MONTHS[Number(day.slice(5, 7)) - 1]}
                </text>
              ) : null;
            })}
          </svg>
        ) : null}
      </div>
    </Panel>
  );
}

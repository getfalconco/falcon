"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, Download } from "lucide-react";
import {
  LINES,
  RANGES,
  axisLabels,
  SOURCE_LABEL,
  fmtPct,
  fmtUsd,
  heatCells,
  monthName,
  niceMax,
  rangeFor,
  shortDay,
  summarize,
  toCsv,
  type LineId,
  type LineTotal,
  type RangeId,
  type Source,
  type SpendingResponse,
  type Summary,
} from "@/lib/admin/spending/aggregate";
import { CardHeader, Dropdown } from "../../app/_components/shell/ui";

const REFRESH_MS = 60_000;
const HAIR = "border-line/[0.08]";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
/** Soft gray fill, no border; a shade darker on hover and while its menu is open. */
const GRAY_BUTTON = `inline-flex shrink-0 items-center rounded-lg bg-line/[0.05] font-medium text-fore-2 transition-colors hover:bg-line/[0.09] hover:text-fore aria-expanded:bg-line/[0.09] disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
const HEADER_BUTTON = `${GRAY_BUTTON} h-8 gap-1.5 px-2.5 text-fs-13`;

/** Soft, distinct colors: warm for Anthropic's lines, cool for Databento's. */
const SOURCE_COLOR: Record<Source, string> = { anthropic: "#c96442", databento: "#5b7fa6" };
const LINE_COLOR: Record<LineId, string> = {
  "news-process-auto": "#c96442",
  "news-classify": "#e3a07f",
  "sightings-judge": "#a8705a",
  "news-origin": "#efc9b3",
  "falcon-ai": "#d8b4a0",
  "news-process-manual": "#b98d78",
  "help-chat": "#e9dcd4",
  "portfolio-import": "#e9dcd4",
  "db-options-daily": "#5b7fa6",
  "db-prices-daily": "#9cb7d4",
  "db-straddle": "#7fa39b",
  "db-desk": "#b9cfe6",
  "db-other": "#bcd3cc",
  "db-sightings-options": "#8e9fc2",
};
const OTHER_COLOR = "#d4d7dc";

const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");
/** "1 story", "2 stories", "1 run". */
const unitFor = (unit: string, n: number) => (Math.round(n) !== 1 ? unit : unit.endsWith("ies") ? `${unit.slice(0, -3)}y` : unit.replace(/s$/, ""));
/** Axis money: "$0", "$2.5", "$40". */
const fmtAxis = (n: number) => (n === 0 ? "$0" : n < 1 ? `$${n.toFixed(2)}` : `$${Number.isInteger(n) ? n : n.toFixed(1)}`);

/* -------------------------------------------------------------- controls */

function SourceTabs({ value, onChange }: { value: Source | "all"; onChange: (v: Source | "all") => void }) {
  const tabs: { id: Source | "all"; label: string }[] = [
    { id: "all", label: "All" },
    { id: "anthropic", label: "Anthropic" },
    { id: "databento", label: "Databento" },
  ];
  return (
    <div role="tablist" aria-label="Source" className="flex items-center gap-1">
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-fs-13 transition-colors ${FOCUS} ${on ? "bg-line/[0.06] font-medium text-fore" : "text-quiet hover:bg-line/[0.04] hover:text-fore"}`}
          >
            {t.id !== "all" ? <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: SOURCE_COLOR[t.id] }} /> : null}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

function RangePicker({ value, today, onChange }: { value: RangeId; today: string; onChange: (v: RangeId) => void }) {
  return (
    <Dropdown
      label="Date range"
      width={240}
      align="right"
      groups={[{ label: "Date range", items: RANGES.map((r) => ({ id: r.id, label: r.label, description: rangeFor(r.id, today).label, selected: r.id === value })) }]}
      onSelect={(id) => onChange(id as RangeId)}
      button={({ props }) => (
        <button {...props} className={HEADER_BUTTON}>
          <CalendarDays width={15} height={15} strokeWidth={1.75} aria-hidden className="text-quiet" />
          <span className="tabular-nums">{rangeFor(value, today).label}</span>
        </button>
      )}
    />
  );
}

/* ------------------------------------------------------------------ tiles */

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="text-fs-12.5 text-quiet">{label}</div>
      <div className="mt-2 truncate text-fs-28 font-medium tabular-nums tracking-[-0.02em] text-fore">{value}</div>
      <div className="mt-1 truncate text-fs-12 text-faint" title={sub}>
        {sub}
      </div>
    </div>
  );
}

function Tiles({ s, data, rangeLabel }: { s: Summary; data: SpendingResponse; rangeLabel: string }) {
  const change = s.prev24h > 0 ? (s.last24h - s.prev24h) / s.prev24h : null;
  const monthFrom = shortDay(`${data.today.slice(0, 7)}-01`);
  return (
    <div className={`grid grid-cols-2 border-b ${HAIR} xl:grid-cols-4 [&>*]:border-line/[0.08] [&>*:nth-child(odd)]:border-r [&>*:nth-child(-n+2)]:border-b xl:[&>*:nth-child(-n+2)]:border-b-0 xl:[&>*:not(:last-child)]:border-r`}>
      <Tile label="Month to date" value={fmtUsd(s.mtd)} sub={`${monthFrom} to ${shortDay(data.today)}, New York days`} />
      <Tile
        label="Last 24 hours"
        value={fmtUsd(s.last24h)}
        sub={change === null ? `${fmtUsd(s.prev24h)} the 24 hours before` : `${change >= 0 ? "Up" : "Down"} ${fmtPct(Math.abs(change))} on the 24 hours before (${fmtUsd(s.prev24h)})`}
      />
      <Tile label="Projected month end" value={fmtUsd(s.projected)} sub={`At ${fmtUsd(s.runRate)} a day, the last 7 days' rate`} />
      <Tile label="Daily average" value={fmtUsd(s.dailyAvg)} sub={s.avgDays ? `${fmtUsd(s.total)} over ${s.avgDays} ${s.avgDays === 1 ? "day" : "days"}, ${rangeLabel}` : `No days yet in ${rangeLabel}`} />
    </div>
  );
}

/* ------------------------------------------------------------------ table */

function Pill({ tone, children, title }: { tone: "warm" | "muted" | "red"; children: React.ReactNode; title?: string }) {
  const cls = tone === "warm" ? "bg-orange-50 text-[#c2571d]" : tone === "red" ? "bg-rose-50 text-[#c2412d]" : "bg-zinc-100 text-[#6b6f76]";
  return (
    <span title={title} className={`inline-flex h-[22px] items-center whitespace-nowrap rounded-md px-1.5 text-fs-11.5 font-medium tabular-nums ${cls}`}>
      {children}
    </span>
  );
}

const COLS = "grid grid-cols-[minmax(0,1fr)_96px_96px_64px] items-center gap-3";

function LineRow({ t }: { t: LineTotal }) {
  const { line } = t;
  return (
    <div className={`${COLS} min-h-[33px] py-1 ${line.tracked && !t.error && t.usd === 0 && t.count === 0 ? "opacity-55" : ""}`} title={`${line.label}: ${line.from}`}>
      <div className="flex min-w-0 items-baseline gap-2">
        <span aria-hidden className="h-2 w-2 shrink-0 translate-y-[-1px] self-center rounded-[3px]" style={{ background: line.tracked ? LINE_COLOR[line.id] : OTHER_COLOR }} />
        <span className="truncate text-fs-13 text-fore">{line.label}</span>
        <span className="hidden truncate text-fs-11.5 text-faint 2xl:inline">{line.detail}</span>
      </div>
      <div className="text-right text-fs-12.5 tabular-nums text-fore-2">{line.tracked && !t.error ? `${fmtInt(t.count)} ${unitFor(line.unit, t.count)}` : ""}</div>
      <div className="flex justify-end text-fs-12.5 tabular-nums text-fore">
        {!line.tracked ? (
          <Pill tone="muted" title={line.from}>
            Not tracked
          </Pill>
        ) : t.error ? (
          <Pill tone="red" title={t.error}>
            Read failed
          </Pill>
        ) : (
          fmtUsd(t.usd)
        )}
      </div>
      <div className="flex justify-end text-fs-12.5 tabular-nums text-quiet">{line.tracked && !t.error ? t.share >= 0.25 ? <Pill tone="warm">{fmtPct(t.share)}</Pill> : fmtPct(t.share) : ""}</div>
    </div>
  );
}

function CostTable({ s, source, rangeLabel }: { s: Summary; source: Source | "all"; rangeLabel: string }) {
  const groups: Source[] = source === "all" ? ["anthropic", "databento"] : [source];
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-fs-14 font-medium text-fore">Cost lines</h2>
        <span className="text-fs-12 tabular-nums text-faint">{rangeLabel}</span>
      </div>
      <div className={`${COLS} mt-3 border-b ${HAIR} pb-1.5 text-fs-11.5 text-faint`}>
        <span>Line</span>
        <span className="text-right">Calls / runs</span>
        <span className="text-right">Cost</span>
        <span className="text-right">Share</span>
      </div>
      {groups.map((g) => {
        const lines = s.lines.filter((t) => t.line.source === g);
        const sub = lines.reduce((a, t) => a + t.usd, 0);
        return (
          <div key={g} className={`border-b ${HAIR} py-1`}>
            {groups.length > 1 ? (
              <div className={`${COLS} pb-0.5 pt-1.5`}>
                <span className="text-fs-12 font-medium text-quiet">{SOURCE_LABEL[g]}</span>
                <span />
                <span className="text-right text-fs-12 font-medium tabular-nums text-quiet">{fmtUsd(sub)}</span>
                <span className="text-right text-fs-12 tabular-nums text-faint">{fmtPct(s.total > 0 ? sub / s.total : 0)}</span>
              </div>
            ) : null}
            {lines.map((t) => (
              <LineRow key={t.line.id} t={t} />
            ))}
          </div>
        );
      })}
      <div className={`${COLS} pt-2.5`}>
        <span className="text-fs-13 font-medium text-fore">Total</span>
        <span />
        <span className="text-right text-fs-13 font-medium tabular-nums text-fore">{fmtUsd(s.total)}</span>
        <span className="text-right text-fs-12.5 tabular-nums text-quiet">{s.total > 0 ? "100%" : "0%"}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ donut */

type Slice = { id: string; label: string; usd: number; color: string };

function slices(s: Summary, by: "source" | "feature"): Slice[] {
  const tracked = s.lines.filter((t) => t.usd > 0);
  if (by === "source") {
    const m = new Map<Source, number>();
    for (const t of tracked) m.set(t.line.source, (m.get(t.line.source) ?? 0) + t.usd);
    return [...m].map(([src, usd]) => ({ id: src, label: SOURCE_LABEL[src], usd, color: SOURCE_COLOR[src] })).sort((a, b) => b.usd - a.usd);
  }
  const sorted = tracked.map((t) => ({ id: t.line.id, label: t.line.label, usd: t.usd, color: LINE_COLOR[t.line.id] })).sort((a, b) => b.usd - a.usd);
  if (sorted.length <= 7) return sorted;
  const rest = sorted.slice(6).reduce((a, x) => a + x.usd, 0);
  return [...sorted.slice(0, 6), { id: "other", label: "Other", usd: rest, color: OTHER_COLOR }];
}

function Donut({ parts, total }: { parts: Slice[]; total: number }) {
  const R = 64;
  const C = 2 * Math.PI * R;
  const gap = parts.length > 1 ? 3 : 0;
  let at = 0;
  return (
    <svg width={176} height={176} viewBox="0 0 176 176" role="img" aria-label="Spend composition" className="shrink-0">
      <circle cx={88} cy={88} r={R} fill="none" stroke="#f1f2f4" strokeWidth={22} />
      {total > 0
        ? parts.map((p) => {
            const len = (p.usd / total) * C;
            const seg = Math.max(0.5, len - gap);
            const el = (
              <circle
                key={p.id}
                cx={88}
                cy={88}
                r={R}
                fill="none"
                stroke={p.color}
                strokeWidth={22}
                strokeDasharray={`${seg} ${C - seg}`}
                strokeDashoffset={-at}
                transform="rotate(-90 88 88)"
              >
                <title>{`${p.label}: ${fmtUsd(p.usd)} (${fmtPct(p.usd / total)})`}</title>
              </circle>
            );
            at += len;
            return el;
          })
        : null}
      <text x={88} y={84} textAnchor="middle" className="fill-[#8a8f98]" style={{ fontSize: 11 }}>
        Total
      </text>
      <text x={88} y={102} textAnchor="middle" className="fill-[#1f2328]" style={{ fontSize: 15, fontWeight: 500 }}>
        {fmtUsd(total)}
      </text>
    </svg>
  );
}

function Composition({ s }: { s: Summary }) {
  const [by, setBy] = useState<"source" | "feature">("feature");
  const parts = slices(s, by);
  const total = parts.reduce((a, p) => a + p.usd, 0);
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-fs-14 font-medium text-fore">Spend composition</h2>
        <Dropdown
          label="Group by"
          width={180}
          align="right"
          groups={[
            {
              items: [
                { id: "source", label: "By source", selected: by === "source" },
                { id: "feature", label: "By feature", selected: by === "feature" },
              ],
            },
          ]}
          onSelect={(id) => setBy(id as "source" | "feature")}
          button={({ props }) => (
            <button {...props} className={`${GRAY_BUTTON} h-7 gap-1 px-2 text-fs-12.5`}>
              {by === "source" ? "By source" : "By feature"}
              <ChevronDown width={14} height={14} strokeWidth={1.75} aria-hidden className="text-faint" />
            </button>
          )}
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-4">
        <Donut parts={parts} total={total} />
        <ul className="flex min-w-[220px] flex-1 flex-col gap-2">
          {parts.length ? (
            parts.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-fs-12.5">
                <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} />
                <span className="min-w-0 flex-1 truncate text-fore-2">{p.label}</span>
                <span className="tabular-nums text-fore">{fmtUsd(p.usd)}</span>
                <span className="w-10 text-right tabular-nums text-faint">{fmtPct(total > 0 ? p.usd / total : 0)}</span>
              </li>
            ))
          ) : (
            <li className="text-fs-12.5 text-quiet">No recorded spend in this range.</li>
          )}
        </ul>
      </div>
      <BusiestDays s={s} />
    </div>
  );
}

/** The range's five most expensive days, with a bar against the highest. */
function BusiestDays({ s }: { s: Summary }) {
  const top = s.daily
    .map((d) => ({ day: d.day, usd: d.anthropic + d.databento, anthropic: d.anthropic }))
    .filter((d) => d.usd > 0)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 5);
  if (!top.length) return null;
  const max = top[0]!.usd;
  return (
    <div className={`mt-5 border-t ${HAIR} pt-4`}>
      <h3 className="text-fs-12.5 font-medium text-quiet">Highest days</h3>
      <ul className="mt-2 flex flex-col gap-1.5">
        {top.map((d) => (
          <li key={d.day} className="flex items-center gap-3 text-fs-12.5">
            <span className="w-14 shrink-0 tabular-nums text-fore-2">{shortDay(d.day)}</span>
            <span className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[#f3f4f6]">
              <span className="absolute inset-y-0 left-0 flex overflow-hidden rounded-full" style={{ width: `${Math.max(2, (d.usd / max) * 100)}%` }}>
                <span style={{ width: `${(d.anthropic / d.usd) * 100}%`, background: SOURCE_COLOR.anthropic }} />
                <span className="flex-1" style={{ background: SOURCE_COLOR.databento }} />
              </span>
            </span>
            <span className="w-16 shrink-0 text-right tabular-nums text-fore">{fmtUsd(d.usd)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* --------------------------------------------------------------- heat map */

const ROWS = 10;

/** One column per day, cells filled up to the day's spend (Databento at the bottom, Anthropic above), darker higher up; days after today stay empty. */
function SpendOverTime({ s, data, source }: { s: Summary; data: SpendingResponse; source: Source | "all" }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = s.daily;
  const max = niceMax(Math.max(0, ...days.map((d) => d.anthropic + d.databento)));
  const AXIS = 48;
  const TOP = 34;
  const BOTTOM = 22;
  const gap = 2;
  const step = (width - AXIS) / Math.max(1, days.length);
  const cellH = Math.max(12, Math.min(18, step));
  const h = TOP + ROWS * cellH + BOTTOM;
  const every = Math.max(1, Math.ceil(days.length / 9));
  const events = data.events.filter((e) => (source === "all" || e.source === source) && e.day >= days[0]!.day && e.day <= days[days.length - 1]!.day);
  const labels = axisLabels(
    days.map((d) => d.day),
    every,
  );
  const yOf = (row: number) => TOP + (ROWS - 1 - row) * cellH;

  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-fs-14 font-medium text-fore">Spend over time</h2>
        <div className="flex items-center gap-4 text-fs-12 text-quiet">
          {(source === "all" ? (["anthropic", "databento"] as Source[]) : [source]).map((src) => (
            <span key={src} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: SOURCE_COLOR[src] }} />
              {SOURCE_LABEL[src]}
            </span>
          ))}
          <span className="text-faint">Each column is a New York day</span>
        </div>
      </div>
      <div ref={wrap} className="mt-3">
        <svg width={width} height={h} viewBox={`0 0 ${width} ${h}`} role="img" aria-label="Daily spend" className="block">
          {[0, 0.5, 1].map((f) => (
            <text key={f} x={AXIS - 10} y={TOP + (1 - f) * ROWS * cellH + (f === 1 ? 9 : f === 0 ? -2 : 4)} textAnchor="end" className="fill-[#9097a1]" style={{ fontSize: 10.5 }}>
              {fmtAxis(max * f)}
            </text>
          ))}
          {days.map((d, i) => {
            const x = AXIS + i * step;
            const future = d.day > data.today;
            const cells = heatCells(d.anthropic, d.databento, max, ROWS);
            const label = future ? `${shortDay(d.day)}: not yet` : `${shortDay(d.day)}: ${fmtUsd(d.anthropic + d.databento)}${source === "all" ? ` (Anthropic ${fmtUsd(d.anthropic)}, Databento ${fmtUsd(d.databento)})` : ""}`;
            return (
              <g key={d.day}>
                <title>{label}</title>
                {Array.from({ length: ROWS }, (_, r) => {
                  const src: Source | null = r < cells.databento ? "databento" : r < cells.databento + cells.anthropic ? "anthropic" : null;
                  return (
                    <rect
                      key={r}
                      x={x + gap / 2}
                      y={yOf(r) + gap / 2}
                      width={Math.max(1, step - gap)}
                      height={cellH - gap}
                      rx={1.5}
                      fill={src ? SOURCE_COLOR[src] : future ? "#fafafb" : "#f3f4f6"}
                      fillOpacity={src ? 0.28 + 0.72 * ((r + 1) / ROWS) : 1}
                    />
                  );
                })}
                {labels.has(i) ? (
                  <text x={x + step / 2} y={TOP + ROWS * cellH + 15} textAnchor="middle" className="fill-[#9097a1]" style={{ fontSize: 10.5 }}>
                    {d.day.endsWith("-01") ? `${monthName(d.day)} 1` : shortDay(d.day)}
                  </text>
                ) : null}
              </g>
            );
          })}
          {events.map((e) => {
            const i = days.findIndex((d) => d.day === e.day);
            const x = AXIS + i * step;
            const right = x + 180 < width;
            return (
              <g key={`${e.day}-${e.label}`}>
                <line x1={x} x2={x} y1={TOP - 26} y2={TOP + ROWS * cellH} stroke="#c2412d" strokeWidth={1} strokeDasharray="3 3" />
                <text x={right ? x + 6 : x - 6} y={TOP - 17} textAnchor={right ? "start" : "end"} className="fill-[#c2412d]" style={{ fontSize: 11 }}>
                  {e.label}
                </text>
                <text x={right ? x + 6 : x - 6} y={TOP - 4} textAnchor={right ? "start" : "end"} className="fill-[#c2412d]" style={{ fontSize: 11 }}>
                  {shortDay(e.day)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

/** The admin's Spending page: recorded Anthropic and Databento costs per line and day. Refreshes every minute. */
export function AdminSpending() {
  const [data, setData] = useState<SpendingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<Source | "all">("all");
  const [range, setRange] = useState<RangeId>("month");

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/spending", { cache: "no-store" });
      const body = (await res.json()) as SpendingResponse & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const r = data ? rangeFor(range, data.today) : null;
  const s = useMemo(() => (data && r ? summarize(data, source, r.from, r.to) : null), [data, source, r?.from, r?.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = useCallback(() => {
    if (!data || !r) return;
    const blob = new Blob([toCsv(data, source, r.from, r.to)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `falcon-spending-${source}-${r.from}-to-${r.to}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [data, r, source]);

  const untracked = LINES.filter((l) => !l.tracked && (source === "all" || l.source === source));

  return (
    <div role="region" aria-label="Spending" className="falcon-shadcn flex min-h-0 flex-1 flex-col">
      <CardHeader
        title="Spending"
        rule={false}
        actions={
          data ? (
            <div className="flex items-center gap-2">
              <RangePicker value={range} today={data.today} onChange={setRange} />
              <button type="button" onClick={exportCsv} className={HEADER_BUTTON}>
                <Download width={15} height={15} strokeWidth={1.75} aria-hidden className="text-quiet" />
                Export
              </button>
            </div>
          ) : null
        }
      />
      <div className="flex items-center justify-between gap-3 px-4 pb-3">
        <SourceTabs value={source} onChange={setSource} />
        {error && data ? <span className="text-fs-12 text-quiet">Last refresh failed: {error}</span> : null}
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto border-t ${HAIR}`}>
        {!data || !s || !r ? (
          <div className="px-5 py-6 text-fs-13 text-quiet">{error ? `Could not load the spending report: ${error}` : "Loading..."}</div>
        ) : (
          <>
            <Tiles s={s} data={data} rangeLabel={r.label} />
            <div className={`grid border-b ${HAIR} lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]`}>
              <div className={`border-b ${HAIR} lg:border-b-0 lg:border-r`}>
                <CostTable s={s} source={source} rangeLabel={r.label} />
              </div>
              <Composition s={s} />
            </div>
            <div className={`border-b ${HAIR}`}>
              <SpendOverTime s={s} data={data} source={source} />
            </div>
            <ul className="flex flex-col gap-1 px-5 py-4 text-fs-11.5 text-faint">
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
              {untracked.length ? <li>Not tracked yet: {untracked.map((l) => `${l.label} (${l.from})`).join("; ")}.</li> : null}
              {data.errors.length ? <li>Read failed: {[...new Set(data.errors.map((e) => e.message))].join("; ")}</li> : null}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}


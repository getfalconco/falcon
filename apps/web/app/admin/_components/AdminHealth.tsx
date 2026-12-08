"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, TriangleAlert, X } from "lucide-react";
import type { HealthDay, HealthError, HealthJob, HealthResponse, HealthSource } from "@/lib/admin/health/server";
import type { Level } from "@/lib/admin/health/rules";
import { StatusBadge, type BadgeStatus } from "@/components/ui/status-badge";
import { StatusBar, StatusBarContent } from "@/components/ui/status-bar";
import type { StatusBarData, StatusType } from "@/components/ui/status-bar-utils/status.types";
import { CardHeader } from "../../app/_components/shell/ui";

const REFRESH_MS = 60_000;
const TZ = "America/New_York";

const COLOR: Record<Level, string> = { ok: "#16a34a", warn: "#d97706", red: "#dc2626" };

function LevelIcon({ level, size = 16 }: { level: Level; size?: number }) {
  const Icon = level === "ok" ? Check : level === "warn" ? TriangleAlert : X;
  return <Icon aria-label={level === "ok" ? "Healthy" : level === "warn" ? "Late" : "Down"} width={size} height={size} strokeWidth={2.25} style={{ color: COLOR[level] }} className="shrink-0" />;
}

const nyDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
const nyTime = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const monthDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);
const fmtInt = (n: number) => n.toLocaleString("en-US");

/** "3 min ago", "today 07:12 ET", "yesterday 15:45 ET", "Dec 4 15:45 ET". */
function when(iso: string, now: number): string {
  const t = Date.parse(iso);
  const min = Math.round((now - t) / 60_000);
  if (min >= 0 && min < 1) return "just now";
  if (min >= 1 && min < 60) return `${min} min ago`;
  const d = dayDiff(nyDay(now), nyDay(t));
  const day = d === 0 ? "today" : d === 1 ? "yesterday" : d === -1 ? "tomorrow" : monthDay(t);
  return `${day} ${nyTime(t)} ET`;
}

/** "in 12 min", "today 15:40 ET". */
function next(iso: string, now: number): string {
  const t = Date.parse(iso);
  const min = Math.round((t - now) / 60_000);
  if (min <= 0) return "now";
  if (min < 60) return `in ${min} min`;
  return when(iso, now);
}

/** A source's lag: "42 s", "6 min", "3 h", "2 days" (from its last row, or its newest date). */
function lag(s: HealthSource, now: number): string {
  if (s.lastAt) {
    const sec = Math.max(0, Math.round((now - Date.parse(s.lastAt)) / 1000));
    if (sec < 90) return `${sec} s`;
    const min = Math.round(sec / 60);
    if (min < 120) return `${min} min`;
    const h = Math.round(min / 60);
    if (h < 48) return `${h} h`;
    return `${Math.round(h / 24)} days`;
  }
  if (s.lastDay) {
    const d = dayDiff(nyDay(now), s.lastDay);
    return d <= 0 ? "today" : d === 1 ? "1 day" : `${d} days`;
  }
  return "none";
}

function duration(sec: number | null): string {
  if (sec === null) return "";
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function sourceBadge(s: HealthSource): { status: BadgeStatus; label: string } {
  if (s.reason === "No data found") return { status: "expired", label: "No data" };
  if (s.level === "red") return { status: "failed", label: "Down" };
  if (s.level === "warn") return { status: "pending", label: "Late" };
  return { status: "success", label: "Healthy" };
}

function jobBadge(j: HealthJob): { status: BadgeStatus; label: string } {
  if (j.level === "red") return { status: "failed", label: "Failed" };
  if (j.level === "warn") return { status: j.result === "no runs" ? "expired" : "pending", label: j.result === "no runs" ? "No runs" : "Degraded" };
  if (j.result === "running") return { status: "in-progress", label: "Running" };
  if (j.result === "no runs") return { status: "expired", label: "No runs" };
  return { status: "success", label: "Healthy" };
}

/** A small line chart of recent values, colored by the row's level. */
function Sparkline({ values, level, title }: { values: number[]; level: Level; title?: string }) {
  const W = 72;
  const H = 20;
  if (values.length < 2) return <span aria-hidden className="block h-[20px] w-[72px] shrink-0" />;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * (W - 2) + 1).toFixed(1)},${(max === min ? H / 2 : H - 2 - ((v - min) / span) * (H - 4)).toFixed(1)}`);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0" role="img" aria-label={title}>
      {title ? <title>{title}</title> : null}
      <polyline points={pts.join(" ")} fill="none" stroke={COLOR[level]} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

type BarKind = "source" | "runs" | "ticker";

const CARD_LABELS: Record<BarKind, Partial<Record<StatusType, string>>> = {
  source: {},
  runs: { success: "Succeeded", degraded: "Missed or cancelled", error: "Failed" },
  ticker: { success: "Running", error: "Not running" },
};

/** A day's counts as bar segments (red on top), card rows and events. */
function toBarData(days: HealthDay[], kind: BarKind): StatusBarData[] {
  return days.map((d) => {
    const total = d.ok + d.warn + d.red;
    const events = d.events.map((e) => ({
      id: e.id,
      name: e.name,
      type: e.type,
      from: new Date(e.from),
      to: new Date(e.to ?? e.from),
      isAggregated: e.aggregated,
    }));
    if (!total) return { day: d.day, bar: [{ status: "empty" as const, height: 100 }], card: [{ status: "empty" as const, value: d.note ?? "" }], events };
    const share = (n: number) => (n ? Math.max(10, Math.round((n / total) * 100)) : 0);
    const red = share(d.red);
    const warn = share(d.warn);
    const bar: StatusBarData["bar"] = [];
    if (red) bar.push({ status: "error", height: d.ok || d.warn ? red : 100 });
    if (warn) bar.push({ status: "degraded", height: d.ok ? warn : 100 - red });
    if (d.ok) bar.push({ status: "success", height: 100 - red - warn });
    const value = (n: number) => (kind === "runs" ? `${n} ${n === 1 ? "run" : "runs"}` : `${((n / total) * 100).toFixed(1)}%`);
    const card: StatusBarData["card"] = [];
    if (d.ok) card.push({ status: "success", value: value(d.ok) });
    if (d.warn) card.push({ status: "degraded", value: value(d.warn) });
    if (d.red) card.push({ status: "error", value: value(d.red) });
    return { day: d.day, bar, card, events };
  });
}

/** Share of judged hours (or runs) that were fine over the 30 days. */
function uptime(days: HealthDay[]): string | null {
  let ok = 0;
  let all = 0;
  for (const d of days) {
    ok += d.ok;
    all += d.ok + d.warn + d.red;
  }
  return all ? `${((ok / all) * 100).toFixed(1)}%` : null;
}

function DailyBar({ days, kind }: { days: HealthDay[]; kind: BarKind }) {
  const labels = CARD_LABELS[kind];
  const up = uptime(days);
  return (
    <div className="mt-1.5">
      <StatusBar
        data={toBarData(days, kind)}
        className="h-3.5 gap-[2px]"
        renderCard={(item, i) => <StatusBarContent key={i} status={item.status} value={item.value} label={labels[item.status] ?? (item.status === "empty" ? (item.value ? "No data" : undefined) : undefined)} />}
      />
      <div className="mt-0.5 flex items-center justify-between text-fs-9 leading-14 text-faint">
        <span>30 days ago</span>
        {up ? <span className="tabular-nums">{kind === "runs" ? `${up} of runs fine` : `${up} healthy`}</span> : <span />}
        <span>Today</span>
      </div>
    </div>
  );
}

function Row({
  level,
  name,
  sub,
  line,
  lineTone,
  spark,
  sparkTitle,
  value,
  secondary,
  badge,
  title,
  days,
  kind,
}: {
  level: Level;
  name: React.ReactNode;
  sub: string;
  line?: React.ReactNode;
  lineTone?: Level;
  spark: number[];
  sparkTitle?: string;
  value: string;
  secondary: string;
  badge: { status: BadgeStatus; label: string };
  title?: string;
  days: HealthDay[];
  kind: BarKind;
}) {
  return (
    <li data-slot="status-component" className="py-2">
      <div className="flex items-center gap-2.5">
        <LevelIcon level={level} size={14} />
        <div className="min-w-0 flex-1" title={title}>
          <div className="truncate text-fs-13 font-medium leading-18 text-fore">{name}</div>
          <div className="truncate font-mono text-fs-10.5 leading-15 text-quiet">{sub}</div>
          {line ? (
            <div className="truncate text-fs-10.5 leading-15" style={lineTone && lineTone !== "ok" ? { color: COLOR[lineTone] } : undefined}>
              <span className={lineTone && lineTone !== "ok" ? "" : "text-faint"}>{line}</span>
            </div>
          ) : null}
        </div>
        <Sparkline values={spark} level={level} title={sparkTitle} />
        <div className="w-[56px] shrink-0 text-right text-fs-12 tabular-nums text-fore-2">{value}</div>
        <div className="w-[84px] shrink-0 truncate text-right font-mono text-fs-11 tabular-nums text-quiet">{secondary}</div>
        <div className="flex w-[96px] shrink-0 justify-end">
          <StatusBadge status={badge.status} label={badge.label} title={title} />
        </div>
      </div>
      <div className="pl-6">
        <DailyBar days={days} kind={kind} />
      </div>
    </li>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-0.5 flex items-baseline justify-between gap-3">
        <h2 className="text-fs-13 font-medium text-fore">{title}</h2>
        {right ? <div className="text-fs-11.5 text-faint">{right}</div> : null}
      </div>
      {children}
    </section>
  );
}

const LIST = "divide-y divide-line/[0.08] border-y border-line/[0.08]";

function Sources({ sources, now }: { sources: HealthSource[]; now: number }) {
  return (
    <ul className={LIST}>
      {sources.map((s) => (
        <Row
          key={s.id}
          level={s.level}
          name={s.label}
          sub={s.table}
          line={s.level === "ok" ? `${s.cadence}${s.detail ? `. ${s.detail[0]!.toUpperCase()}${s.detail.slice(1)}` : ""}` : s.reason}
          lineTone={s.level}
          spark={s.spark}
          sparkTitle={s.sparkUnit ? `${s.sparkUnit}: ${s.spark.join(", ")}` : undefined}
          value={lag(s, now)}
          secondary={s.volume ? `${fmtInt(s.volume.value)}${s.volume.unit === "24h" ? "/24h" : " rows"}` : ""}
          badge={sourceBadge(s)}
          title={`${s.label}: ${s.reason}. Cadence: ${s.cadence}. Thresholds: ${s.thresholds}.${s.lastAt ? ` Last data ${when(s.lastAt, now)}.` : ""}`}
          days={s.history}
          kind="source"
        />
      ))}
    </ul>
  );
}

function Jobs({ jobs, now }: { jobs: HealthJob[]; now: number }) {
  return (
    <ul className={LIST}>
      {jobs.map((j) => {
        const last = j.lastRunAt ? (
          j.lastRunUrl ? (
            <a href={j.lastRunUrl} target="_blank" rel="noopener noreferrer" className="underline decoration-line/30 underline-offset-2 hover:decoration-current">
              {when(j.lastRunAt, now)}
            </a>
          ) : (
            when(j.lastRunAt, now)
          )
        ) : (
          "none"
        );
        const nextText = j.nextText && j.nextText !== "successor" ? j.nextText : j.nextAt ? `${next(j.nextAt, now)}${j.nextText === "successor" ? " (successor)" : ""}` : "";
        return (
          <Row
            key={j.id}
            level={j.level}
            name={j.label}
            sub={j.file}
            line={
              j.level === "ok" ? (
                <>
                  {j.schedule}. Last run {last}
                  {nextText ? `, next ${nextText}` : ""}
                </>
              ) : (
                <>
                  {j.reason}. Last run {last}
                </>
              )
            }
            lineTone={j.level}
            spark={j.spark}
            sparkTitle={j.spark.length ? `Run durations (s): ${j.spark.join(", ")}` : undefined}
            value={duration(j.durationSec)}
            secondary={j.result === "inferred from data" ? "from data" : j.result}
            badge={jobBadge(j)}
            title={`${j.label}: ${j.reason}. ${j.schedule}.`}
            days={j.history}
            kind={j.id === "ticker" || j.id === "news-sweep" ? (j.id === "ticker" ? "ticker" : "source") : "runs"}
          />
        );
      })}
    </ul>
  );
}

function Errors({ errors, now }: { errors: HealthError[]; now: number }) {
  if (!errors.length)
    return (
      <div className={`${LIST} flex items-center gap-2.5 py-2 text-fs-12 text-quiet`}>
        <LevelIcon level="ok" size={14} />
        No errors in the last 24 hours.
      </div>
    );
  return (
    <ul className={LIST}>
      {errors.map((e, i) => (
        <li key={`${e.at}-${i}`} className="flex items-center gap-2.5 py-2">
          <LevelIcon level="red" size={14} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-fs-13 font-medium leading-18 text-fore">{e.source}</div>
            <div className="truncate font-mono text-fs-10.5 leading-15 text-quiet" title={e.message}>
              {e.message}
            </div>
          </div>
          {e.count > 1 ? <span className="shrink-0 font-mono text-fs-11.5 tabular-nums text-quiet">{e.count} times</span> : null}
          {e.url ? (
            <a href={e.url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-fs-11.5 text-quiet underline underline-offset-2 hover:text-fore">
              View run
            </a>
          ) : null}
          <span className="w-[132px] shrink-0 text-right text-fs-12 tabular-nums text-fore-2">{when(e.at, now)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The admin's System Health page: one status line, the data sources, the scheduled jobs and the last day's errors, each with a 30 day bar. Refreshes every minute. */
export function AdminHealth() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/health", { cache: "no-store" });
      const body = (await res.json()) as HealthResponse & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const level: Level = !data ? "warn" : data.issues ? "red" : data.warnings ? "warn" : "ok";
  const headline = !data ? (error ? "Could not load the health report" : "Checking...") : data.issues ? `${data.issues} issue${data.issues === 1 ? "" : "s"}` : "All systems working";

  return (
    <div role="region" aria-label="System Health" className="falcon-shadcn flex min-h-0 flex-1 flex-col">
      <CardHeader
        title="System Health"
        rule={false}
        actions={data ? <span className="text-fs-12 tabular-nums text-quiet">Updated {nyTime(Date.parse(data.generatedAt))} ET</span> : null}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-1">
        <div className="mx-auto flex max-w-[920px] flex-col gap-6">
          <div className="flex items-center gap-3" aria-live="polite">
            {data ? <LevelIcon level={level} size={18} /> : <span aria-hidden className="inline-block h-[18px] w-[18px] shrink-0 rounded-full bg-line/10" />}
            <div>
              <div className="text-fs-18 font-medium leading-tight text-fore">{headline}</div>
              {data ? (
                <div className="mt-0.5 text-fs-11.5 text-quiet">
                  {data.warnings ? `${data.warnings} amber, ` : ""}
                  {data.sources.length} sources and {data.jobs.length} jobs checked
                  {error ? `. Last refresh failed: ${error}` : ""}
                </div>
              ) : error ? (
                <div className="mt-0.5 text-fs-12 text-quiet">{error}</div>
              ) : null}
            </div>
          </div>

          {data ? (
            <>
              <Section title="Data sources" right="Lag since the last data, volume, last 30 days">
                <Sources sources={data.sources} now={now} />
              </Section>
              <Section title="Scheduled jobs" right={data.githubAt ? `GitHub read ${when(data.githubAt, now)}` : null}>
                <Jobs jobs={data.jobs} now={now} />
              </Section>
              <Section title="Recent errors" right="Last 24 hours, newest first">
                <Errors errors={data.errors} now={now} />
              </Section>
              {data.notes.length ? (
                <ul className="flex flex-col gap-1 text-fs-11.5 text-quiet">
                  {data.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

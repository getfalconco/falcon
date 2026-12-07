"use client";

import { useCallback, useEffect, useState } from "react";
import type { HealthError, HealthJob, HealthResponse, HealthSource } from "@/lib/admin/health/server";
import type { Level } from "@/lib/admin/health/rules";
import { CardHeader } from "../../app/_components/shell/ui";

const REFRESH_MS = 60_000;
const TZ = "America/New_York";

const DOT: Record<Level, string> = { ok: "#16a34a", warn: "#d97706", red: "#dc2626" };
const WORD: Record<Level, string> = { ok: "OK", warn: "Late", red: "Down" };

function Dot({ level, big = false }: { level: Level; big?: boolean }) {
  return <span aria-hidden className={`inline-block shrink-0 rounded-full ${big ? "h-3 w-3" : "h-2 w-2"}`} style={{ background: DOT[level] }} />;
}

const nyDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
const nyTime = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const monthDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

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

/** "today", "yesterday", "Nov 29, 8 days ago" for a YYYY-MM-DD date. */
function onDay(day: string, now: number): string {
  const d = dayDiff(nyDay(now), day);
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  const label = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return d > 1 ? `${label}, ${d} days ago` : label;
}

/** "in 12 min", "today 15:40 ET", "tomorrow 06:15 ET". */
function next(iso: string, now: number): string {
  const t = Date.parse(iso);
  const min = Math.round((t - now) / 60_000);
  if (min <= 0) return "now";
  if (min < 60) return `in ${min} min`;
  return when(iso, now);
}

function duration(sec: number | null): string {
  if (sec === null) return "";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const TH = "px-3 py-2 text-left text-fs-11.5 font-medium text-quiet";
const TD = "px-3 py-2 align-top";

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-fs-14 font-medium text-fore">{title}</h2>
        {right ? <div className="text-fs-11.5 text-faint">{right}</div> : null}
      </div>
      <div className="overflow-x-auto rounded-lg border border-line/[0.08]">{children}</div>
    </section>
  );
}

function Status({ level, reason }: { level: Level; reason: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-[5px]">
        <Dot level={level} />
      </span>
      <div className="min-w-0">
        <div className="text-fore">{WORD[level]}</div>
        <div className="text-fs-11.5 text-quiet">{reason}</div>
      </div>
    </div>
  );
}

function SourcesTable({ sources, now }: { sources: HealthSource[]; now: number }) {
  return (
    <table className="w-full min-w-[760px] border-collapse text-fs-12.5">
      <thead className="border-b border-line/[0.08]">
        <tr>
          <th className={TH}>Source</th>
          <th className={TH}>Last data</th>
          <th className={TH}>Expected cadence</th>
          <th className={`${TH} w-[30%]`}>Status</th>
        </tr>
      </thead>
      <tbody>
        {sources.map((s) => (
          <tr key={s.id} className="border-b border-line/[0.06] last:border-0">
            <td className={TD}>
              <div className="text-fore">{s.label}</div>
              <div className="text-fs-11.5 text-faint">{s.table}</div>
            </td>
            <td className={`${TD} tabular-nums`}>
              <div className="text-fore">{s.lastAt ? when(s.lastAt, now) : s.lastDay ? onDay(s.lastDay, now) : "none"}</div>
              {s.detail ? <div className="text-fs-11.5 text-quiet">{s.detail}</div> : null}
            </td>
            <td className={TD} title={`Thresholds: ${s.thresholds}`}>
              <div className="text-fore">{s.cadence}</div>
              <div className="text-fs-11.5 text-faint">{s.thresholds}</div>
            </td>
            <td className={TD}>
              <Status level={s.level} reason={s.reason} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function JobsTable({ jobs, now }: { jobs: HealthJob[]; now: number }) {
  return (
    <table className="w-full min-w-[820px] border-collapse text-fs-12.5">
      <thead className="border-b border-line/[0.08]">
        <tr>
          <th className={TH}>Job</th>
          <th className={TH}>Last run</th>
          <th className={TH}>Duration</th>
          <th className={TH}>Result</th>
          <th className={TH}>Next run</th>
          <th className={`${TH} w-[28%]`}>Status</th>
        </tr>
      </thead>
      <tbody>
        {jobs.map((j) => (
          <tr key={j.id} className="border-b border-line/[0.06] last:border-0">
            <td className={TD}>
              <div className="text-fore">{j.label}</div>
              <div className="text-fs-11.5 text-faint">{j.schedule}</div>
            </td>
            <td className={`${TD} tabular-nums`}>
              {j.lastRunAt ? (
                j.lastRunUrl ? (
                  <a href={j.lastRunUrl} target="_blank" rel="noopener noreferrer" className="text-fore underline decoration-line/30 underline-offset-2 hover:decoration-current">
                    {when(j.lastRunAt, now)}
                  </a>
                ) : (
                  <span className="text-fore">{when(j.lastRunAt, now)}</span>
                )
              ) : (
                <span className="text-quiet">none</span>
              )}
              {j.lastRunEvent ? <div className="text-fs-11.5 text-faint">{j.lastRunEvent.replace(/_/g, " ")}</div> : null}
            </td>
            <td className={`${TD} whitespace-nowrap tabular-nums text-fore`}>{duration(j.durationSec)}</td>
            <td className={`${TD} text-fore`}>{j.result}</td>
            <td className={`${TD} whitespace-nowrap tabular-nums text-fore`}>
              {j.nextText && j.nextText !== "successor" ? j.nextText : j.nextAt ? `${next(j.nextAt, now)}${j.nextText === "successor" ? " (successor)" : ""}` : ""}
            </td>
            <td className={TD}>
              <Status level={j.level} reason={j.reason} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ErrorsTable({ errors, now }: { errors: HealthError[]; now: number }) {
  if (!errors.length) return <div className="px-3 py-6 text-center text-fs-12.5 text-quiet">No errors in the last 24 hours.</div>;
  return (
    <table className="w-full min-w-[720px] border-collapse text-fs-12.5">
      <thead className="border-b border-line/[0.08]">
        <tr>
          <th className={`${TH} w-[150px]`}>Time</th>
          <th className={`${TH} w-[220px]`}>Source</th>
          <th className={TH}>Message</th>
        </tr>
      </thead>
      <tbody>
        {errors.map((e, i) => (
          <tr key={`${e.at}-${i}`} className="border-b border-line/[0.06] last:border-0">
            <td className={`${TD} whitespace-nowrap tabular-nums text-fore`}>{when(e.at, now)}</td>
            <td className={`${TD} text-fore`}>{e.source}</td>
            <td className={`${TD} break-words text-fore`}>
              {e.message}
              {e.count > 1 ? <span className="ml-2 text-fs-11.5 text-quiet">{e.count} times, latest shown</span> : null}
              {e.url ? (
                <a href={e.url} target="_blank" rel="noopener noreferrer" className="ml-2 text-fs-11.5 text-quiet underline underline-offset-2 hover:text-fore">
                  View run
                </a>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The admin's System Health page: one status line, the data sources, the scheduled jobs and the last day's errors. Refreshes every minute. */
export function AdminHealth() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    setLoading(true);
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
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const level: Level = !data ? "warn" : data.issues ? "red" : "ok";
  const headline = !data ? (error ? "Could not load the health report" : "Checking...") : data.issues ? `${data.issues} issue${data.issues === 1 ? "" : "s"}` : "All systems working";

  return (
    <div role="region" aria-label="System Health" className="flex min-h-0 flex-1 flex-col">
      <CardHeader
        title="System Health"
        actions={
          <div className="flex items-center gap-3 text-fs-12 text-quiet">
            {data ? <span className="tabular-nums">Updated {nyTime(Date.parse(data.generatedAt))} ET</span> : null}
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              className="rounded-md border border-line/[0.1] px-2.5 py-1 text-fs-12 text-fore hover:bg-line/[0.04] disabled:opacity-50"
            >
              {loading ? "Refreshing" : "Refresh"}
            </button>
          </div>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-5">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-7">
          <div className="flex items-center gap-3 px-1" aria-live="polite">
            {data ? <Dot level={level} big /> : <span aria-hidden className="inline-block h-3 w-3 shrink-0 rounded-full bg-line/20" />}
            <div>
              <div className="text-fs-22 font-medium leading-tight text-fore">{headline}</div>
              {data ? (
                <div className="mt-0.5 text-fs-12 text-quiet">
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
              <Section title="Data sources">
                <SourcesTable sources={data.sources} now={now} />
              </Section>
              <Section title="Scheduled jobs" right={data.githubAt ? `GitHub read ${when(data.githubAt, now)}` : null}>
                <JobsTable jobs={data.jobs} now={now} />
              </Section>
              <Section title="Recent errors" right="Last 24 hours, newest first">
                <ErrorsTable errors={data.errors} now={now} />
              </Section>
              {data.notes.length ? (
                <ul className="flex flex-col gap-1 px-1 text-fs-11.5 text-quiet">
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

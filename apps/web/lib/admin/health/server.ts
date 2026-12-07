/**
 * GET /api/admin/health: every data source's latest data judged by its own
 * thresholds (rules.ts), the scheduled jobs (schedule.ts, GitHub's runs via
 * github.ts) and the errors of the last 24 hours. Server only.
 *
 * Reads Postgres (DATABASE_URL) with small indexed queries, each on its own
 * so one missing table only marks its source; PortWatch's newest day comes
 * from lib/chokepoints. The whole answer is kept 60 seconds per instance
 * (one read at a time); GitHub's part is kept 5 minutes inside github.ts.
 */

import pg from "pg";
import { portwatchNewestDay } from "../../chokepoints/server";
import { isNyseEarlyClose, nyInstantMs } from "../../../../../packages/engine/src/study/abnormal.ts";
import { githubHealth, type GithubHealth } from "./github";
import { SOURCES, describeRule, evaluate, sessionClosedBy, sessionDue, snapshotSessionOf, worse, type Latest, type Level, type SourceId, type Verdict } from "./rules";
import { JOBS, jobVerdict, nextRunMs, type RunInfo } from "./schedule";

export type HealthSource = {
  id: SourceId;
  label: string;
  table: string;
  cadence: string;
  thresholds: string;
  level: Level;
  reason: string;
  /** The latest data as an instant (ISO) and/or a date (YYYY-MM-DD). */
  lastAt: string | null;
  lastDay: string | null;
  detail: string | null;
};

export type HealthJob = {
  id: string;
  label: string;
  schedule: string;
  level: Level;
  reason: string;
  /** "inferred from data" for news-sweep (Netlify logs need a token). */
  inferred: boolean;
  lastRunAt: string | null;
  lastRunUrl: string | null;
  lastRunEvent: string | null;
  durationSec: number | null;
  result: string;
  nextAt: string | null;
  nextText: string | null;
};

export type HealthError = { at: string; source: string; message: string; url: string | null; count: number };

export type HealthResponse = {
  generatedAt: string;
  /** Red items (sources and jobs). */
  issues: number;
  warnings: number;
  sources: HealthSource[];
  jobs: HealthJob[];
  errors: HealthError[];
  githubAt: string | null;
  notes: string[];
};

let pool: pg.Pool | null = null;
function db(): pg.Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000, statement_timeout: 10_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const clean = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);

async function rows<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db().query(sql, params)).rows as T[];
}
async function one<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await rows<T>(sql, params))[0] ?? null;
}

const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);
const ms = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : null);
const DAY_SQL = (col: string) => `${col}::text`;

type Read = { latest: Latest; lastAt?: string | null; lastDay?: string | null; detail?: string | null; extra?: Verdict | null };
type Errors = HealthError[];

/** Each source's read: its latest data (and errors found on the way). */
async function readSource(id: SourceId, errors: Errors, nowMs: number): Promise<Read> {
  switch (id) {
    case "news": {
      const r = await one<{ f: Date | null; p: Date | null }>(`select max(fetched_at) f, max(published_at) p from public.news_items`);
      return { latest: { at: ms(r?.f) }, lastAt: iso(r?.f), detail: r?.p ? `newest story published ${fmtUtc(r.p)}` : null };
    }
    case "filings": {
      const r = await one<{ f: Date | null; p: Date | null }>(`select max(fetched_at) f, max(published_at) p from public.news_filings`);
      return { latest: { at: ms(r?.f) }, lastAt: iso(r?.f), detail: r?.p ? `newest filing accepted ${fmtUtc(r.p)}` : null };
    }
    case "classify": {
      const [run, label] = await Promise.all([
        one<{ started_at: Date; finished_at: Date | null; classified: number; stopped: string | null }>(
          `select started_at, finished_at, classified, stopped from public.news_classify_runs where command = 'live' order by started_at desc limit 1`,
        ),
        one<{ c: Date | null }>(`select max(created_at) c from public.news_classifications`),
      ]);
      const stopped = await rows<{ started_at: Date; stopped: string }>(
        `select started_at, stopped from public.news_classify_runs where stopped is not null and started_at > now() - interval '24 hours' order by started_at desc limit 20`,
      );
      for (const s of stopped) errors.push({ at: iso(s.started_at)!, source: "News classification", message: `Run stopped early: ${s.stopped}`, url: null, count: 1 });
      const failed = await rows<{ created_at: Date; error: string | null }>(
        `select created_at, error from public.news_classifications where status = 'failed' and created_at > now() - interval '24 hours' order by created_at desc limit 300`,
      );
      for (const f of failed) errors.push({ at: iso(f.created_at)!, source: "News classification", message: f.error || "failed", url: null, count: 1 });
      return {
        latest: { at: ms(run?.started_at) },
        lastAt: iso(run?.started_at),
        detail: run ? `last run labeled ${run.classified}${run.finished_at ? "" : ", still running"}${label?.c ? `; newest label ${fmtUtc(label.c)}` : ""}` : null,
      };
    }
    case "process": {
      const last = await one<{ created_at: Date; status: string }>(`select created_at, status from public.news_processing where trigger = 'auto' order by created_at desc limit 1`);
      const failed = await rows<{ at: Date; trigger: string; story_id: string; error: string | null }>(
        `select coalesce(finished_at, created_at) at, trigger, story_id, error from public.news_processing where status = 'failed' and created_at > now() - interval '24 hours' order by created_at desc limit 50`,
      );
      for (const f of failed) errors.push({ at: iso(f.at)!, source: `News Process (${f.trigger})`, message: `${f.story_id}: ${f.error || "failed"}`, url: null, count: 1 });
      const extra: Verdict | null = last?.status === "failed" ? { level: "warn", reason: "The latest automatic attempt failed" } : null;
      return { latest: { at: ms(last?.created_at) }, lastAt: iso(last?.created_at), detail: last ? `latest attempt ${last.status}` : null, extra };
    }
    case "options": {
      const r = await one<{ d: string | null }>(`select ${DAY_SQL("max(as_of)")} d from public.options_daily`);
      const d = r?.d ?? null;
      // The stored snapshot is the session's 15:45 New York minute (12:45 on early closes).
      const at = d ? new Date(nyInstantMs(d, isNyseEarlyClose(d) ? 12 * 60 + 45 : 15 * 60 + 45)).toISOString() : null;
      return { latest: { day: d }, lastAt: at, lastDay: d };
    }
    case "earnings_lock": {
      const r = await one<{ s: string | null; r: Date | null }>(`select ${DAY_SQL("max(snapshot_session)")} s, max(recorded_at) r from public.earnings_forecasts`);
      const s = r?.s ?? null;
      let idle = false;
      const due = sessionDue(nowMs, 30);
      if (s && due && due > s) {
        // Confirmed reports whose lock session falls after the latest lock and is due by now.
        const reports = await rows<{ report_date: string; report_time: string }>(
          `select report_date::text report_date, report_time from public.earnings_calendar
            where status = 'confirmed' and fetched_at > now() - interval '10 days' and report_date between $1::date and $2::date + 5`,
          [s, due],
        );
        idle = !reports.some((x) => {
          const snap = snapshotSessionOf(x.report_date, x.report_time);
          return snap > s && snap <= due;
        });
      }
      return { latest: { day: s, idle }, lastAt: iso(r?.r), lastDay: s, detail: s ? `latest lock session ${s}` : null };
    }
    case "portwatch": {
      const day = await portwatchNewestDay(AbortSignal.timeout(15_000));
      return { latest: { day }, lastDay: day };
    }
    case "ais": {
      const [run, t] = await Promise.all([
        one<{ created_at: Date; window_to: Date; crossings: number }>(`select created_at, window_to, crossings from public.chokepoint_ais_runs where mode = 'live' order by window_to desc limit 1`),
        one<{ d: string | null; c: Date | null }>(`select ${DAY_SQL("max(date)")} d, max(computed_at) c from public.chokepoint_transits_ais`),
      ]);
      return {
        latest: { at: ms(run?.window_to) },
        lastAt: iso(run?.window_to),
        detail: run ? `${run.crossings} crossings in the last window${t?.d ? `; daily counts through ${t.d}` : ""}` : null,
      };
    }
    case "finra": {
      const s = await one<{ s: string | null }>(`select ${DAY_SQL("max(settlement_date)")} s from public.short_interest`);
      const f = s?.s ? await one<{ f: Date | null }>(`select max(fetched_at) f from public.short_interest where settlement_date = $1::date`, [s.s]) : null;
      return { latest: { day: s?.s ?? null }, lastDay: s?.s ?? null, detail: f?.f ? `settlement ${s!.s}, fetched ${fmtUtc(f.f)}` : null };
    }
    case "eia_hourly": {
      const r = await one<{ h: Date | null }>(`select max(hour_utc) h from public.power_hourly`);
      return { latest: { at: ms(r?.h) }, lastAt: iso(r?.h) };
    }
    case "eia_daily": {
      const r = await one<{ d: string | null }>(`select ${DAY_SQL("max(day)")} d from public.power_daily`);
      return { latest: { day: r?.d ?? null }, lastDay: r?.d ?? null };
    }
    case "tsa": {
      const r = await one<{ d: string; u: Date }>(`select day::text d, updated_at u from public.tsa_daily order by day desc limit 1`);
      return { latest: { day: r?.d ?? null }, lastDay: r?.d ?? null, detail: r ? `stored ${fmtUtc(r.u)}` : null };
    }
    case "wikimedia": {
      const r = await one<{ d: string | null }>(`select ${DAY_SQL("max(day)")} d from public.attention_daily`);
      return { latest: { day: r?.d ?? null }, lastDay: r?.d ?? null };
    }
    case "calendar": {
      const types = await rows<{ type: string; refreshed_at: Date; ok: boolean; problems: string[] }>(`select type, refreshed_at, ok, problems from public.calendar_refresh order by type`);
      if (!types.length) return { latest: { at: null } };
      const oldest = types.reduce((a, b) => (a.refreshed_at < b.refreshed_at ? a : b));
      const bad = types.filter((t) => !t.ok);
      for (const t of types) {
        if (nowMs - t.refreshed_at.getTime() > 24 * 3_600_000) continue;
        if (!t.ok || t.problems.length) errors.push({ at: iso(t.refreshed_at)!, source: `Calendar refresh (${t.type})`, message: t.problems.length ? t.problems.join("; ") : "refresh not ok", url: null, count: 1 });
      }
      return {
        latest: { at: oldest.refreshed_at.getTime() },
        lastAt: iso(oldest.refreshed_at),
        detail: `${types.length} types${bad.length ? `; not ok: ${bad.map((t) => t.type).join(", ")}` : ", all ok"}`,
        extra: bad.length ? { level: "warn", reason: `Last refresh not ok for ${bad.map((t) => t.type).join(", ")}` } : null,
      };
    }
    case "earnings_calendar": {
      const r = await one<{ f: Date | null }>(`select max(fetched_at) f from public.earnings_calendar`);
      const at = ms(r?.f);
      return { latest: { day: at ? sessionClosedBy(at) : null }, lastAt: iso(r?.f), detail: at ? `covers the session of ${sessionClosedBy(at)}` : null };
    }
    case "prices": {
      const r = await one<{ d: string | null }>(`select ${DAY_SQL("max(date)")} d from public.prices_daily`);
      return { latest: { day: r?.d ?? null }, lastDay: r?.d ?? null };
    }
  }
}

/** "Dec 4 15:45 UTC": a compact UTC time for details. */
function fmtUtc(d: Date): string {
  const x = new Date(d);
  return `${x.toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} ${x.toISOString().slice(11, 16)} UTC`;
}

async function systemErrors(): Promise<Errors | null> {
  const exists = await one<{ t: string | null }>(`select to_regclass('public.system_errors')::text t`);
  if (!exists?.t) return null;
  const list = await rows<{ at: Date; source: string; route: string | null; message: string }>(
    `select at, source, route, message from public.system_errors where at > now() - interval '24 hours' order by at desc limit 300`,
  );
  return list.map((e) => ({ at: iso(e.at)!, source: e.route ? `${e.source} (${e.route})` : e.source, message: e.message, url: null, count: 1 }));
}

/** Same source and message within the list folded into one row (latest time, count); linked rows stay apart. Pure. */
export function foldErrors(list: Errors, limit = 150): Errors {
  const byKey = new Map<string, HealthError>();
  const out: HealthError[] = [];
  for (const e of [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    if (e.url) {
      out.push(e);
      continue;
    }
    const key = `${e.source}\n${e.message}`;
    const seen = byKey.get(key);
    if (seen) seen.count += e.count;
    else {
      const row = { ...e };
      byKey.set(key, row);
      out.push(row);
    }
  }
  return out.slice(0, limit);
}

const durationOf = (run: RunInfo | null): number | null => {
  if (!run || run.status !== "completed") return null;
  const start = Date.parse(run.startedAt ?? run.createdAt);
  return Math.max(0, Math.round((Date.parse(run.updatedAt) - start) / 1000));
};

const resultOf = (run: RunInfo | null) => (!run ? "no runs" : run.status !== "completed" ? (run.status === "in_progress" ? "running" : run.status) : (run.conclusion ?? "unknown"));

function jobsOf(gh: GithubHealth, sources: HealthSource[], nowMs: number): HealthJob[] {
  return JOBS.map((job) => {
    if (!job.workflow) {
      // news-sweep: Netlify logs need a token; its health is the freshness of what it writes.
      const news = sources.find((s) => s.id === "news");
      const filings = sources.find((s) => s.id === "filings");
      const level = worse(news?.level ?? "red", filings?.level ?? "red");
      const last = [news?.lastAt, filings?.lastAt].filter((x): x is string => !!x).sort().pop() ?? null;
      const next = nextRunMs(job, null, nowMs);
      return {
        id: job.id,
        label: job.label,
        schedule: job.schedule,
        level,
        reason: level === "ok" ? "News and filings are arriving" : `Finnhub news: ${news?.reason ?? "unknown"}; SEC filings: ${filings?.reason ?? "unknown"}`,
        inferred: true,
        lastRunAt: last,
        lastRunUrl: null,
        lastRunEvent: null,
        durationSec: null,
        result: "inferred from data",
        nextAt: next ? new Date(next).toISOString() : null,
        nextText: "every minute",
      };
    }
    const run = gh.latest[job.workflow] ?? null;
    let v = jobVerdict(job, run, nowMs);
    if (!run && gh.note) v = { level: "warn", reason: gh.note };
    const next = nextRunMs(job, run, nowMs);
    return {
      id: job.id,
      label: job.label,
      schedule: job.schedule,
      level: v.level,
      reason: v.reason,
      inferred: false,
      lastRunAt: run ? run.startedAt ?? run.createdAt : null,
      lastRunUrl: run?.url ?? null,
      lastRunEvent: run?.event ?? null,
      durationSec: durationOf(run),
      result: resultOf(run),
      nextAt: next ? new Date(next).toISOString() : null,
      nextText: job.trigger === "push" ? "on push to main" : job.id === "ticker" && run && run.status !== "completed" ? "successor" : null,
    };
  });
}

async function load(): Promise<HealthResponse> {
  const nowMs = Date.now();
  const errors: Errors = [];
  const notes: string[] = [];
  const workflows = JOBS.map((j) => j.workflow).filter((w): w is string => !!w);
  const ghPromise = githubHealth(workflows);

  const sources: HealthSource[] = await Promise.all(
    SOURCES.map(async (def): Promise<HealthSource> => {
      const base = { id: def.id, label: def.label, table: def.table, cadence: def.cadence, thresholds: describeRule(def.rule) };
      try {
        const read = await readSource(def.id, errors, nowMs);
        let v = evaluate(def.rule, read.latest, nowMs);
        if (read.extra && worse(v.level, read.extra.level) !== v.level) v = read.extra;
        return { ...base, level: v.level, reason: v.reason, lastAt: read.lastAt ?? null, lastDay: read.lastDay ?? null, detail: read.detail ?? null };
      } catch (err) {
        return { ...base, level: "red", reason: `Could not read: ${clean(err)}`, lastAt: null, lastDay: null, detail: null };
      }
    }),
  );

  try {
    const logged = await systemErrors();
    if (logged) errors.push(...logged);
    else notes.push("Failed API calls are not logged yet: the system_errors table arrives with migration 20261211_system_errors.sql.");
  } catch (err) {
    notes.push(`Could not read system_errors: ${clean(err)}`);
  }

  const gh = await ghPromise;
  if (gh.note) notes.push(gh.note);
  for (const f of gh.failures) errors.push({ at: f.createdAt, source: `GitHub: ${f.name}`, message: `Run #${f.runNumber} ${f.conclusion ?? "failed"} (${f.event})`, url: f.url, count: 1 });

  const jobs = jobsOf(gh, sources, nowMs);
  const all = [...sources.map((s) => s.level), ...jobs.map((j) => j.level)];
  return {
    generatedAt: new Date(nowMs).toISOString(),
    issues: all.filter((l) => l === "red").length,
    warnings: all.filter((l) => l === "warn").length,
    sources,
    jobs,
    errors: foldErrors(errors),
    githubAt: gh.fetchedAt,
    notes,
  };
}

const TTL_MS = 60_000;
type Memo = { memo: { at: number; body: HealthResponse } | null; inflight: Promise<HealthResponse> | null };
const g = globalThis as typeof globalThis & { __falconHealth?: Memo };
const shared: Memo = (g.__falconHealth ??= { memo: null, inflight: null });

/** The health answer, kept 60 seconds per instance; callers at the same time share one read. */
export async function loadHealth(): Promise<HealthResponse> {
  if (shared.memo && Date.now() - shared.memo.at < TTL_MS) return shared.memo.body;
  shared.inflight ??= load()
    .then((body) => {
      shared.memo = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      shared.inflight = null;
    });
  return shared.inflight;
}

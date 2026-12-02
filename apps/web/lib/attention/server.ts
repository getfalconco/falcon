/**
 * GET /api/attention: daily English Wikipedia readership per subject as a
 * multiple of its normal (lib/attention/math.ts), for the last 90, 180 or 400
 * days, with the summary of one day.
 *
 * Where the views come from, first that has them:
 *
 *   stored  public.attention_daily (the daily GitHub Actions refresh,
 *           packages/engine/src/cli/attention-refresh.ts), every subject.
 *   cache   packages/engine/.cache/attention/daily.json, written by the same
 *           refresh with --json: local development without the table.
 *   live    Wikimedia's pageviews API for the first LIVE_LIMIT subjects
 *           (largest companies, then a few of every group), kept in memory
 *           for an hour.
 *
 * The computed answer per window is kept in memory for 10 minutes. Server only.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { GROUPS } from "../../../../packages/engine/src/attention/curated.ts";
import { addUtcDays, fillDays, limitOrder } from "../../../../packages/engine/src/attention/days.ts";
import { readSeries, type LocalCache } from "../../../../packages/engine/src/attention/store.ts";
import { allSubjects, type Subject } from "../../../../packages/engine/src/attention/subjects.ts";
import { fetchHistory } from "../../../../packages/engine/src/attention/moves.ts";
import { createLimiter, WIKIMEDIA_USER_AGENT } from "../../../../packages/engine/src/attention/wikimedia.ts";
import { BASELINE_DAYS, daySummary, multiples, peakIndex, toTenths, type AttentionResponse, type AttentionSubject, type AttentionWindow } from "./math";

export const LIVE_LIMIT = 60;
const LIVE_TTL_MS = 3_600_000;
const COMPUTED_TTL_MS = 10 * 60_000;
/** Views read: the longest window plus the baseline before it. */
const HISTORY_DAYS = 400 + BASELINE_DAYS;
const LOCAL_CACHE = path.resolve(process.cwd(), "..", "..", "packages", "engine", ".cache", "attention", "daily.json");

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

/** Days from `a` to `b` (UTC dates). Pure. */
const dayIndex = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160);

type Views = { source: AttentionResponse["source"]; from: string; last: string; series: Map<string, (number | null)[]>; notes: string[] };

/* ------------------------------------------------------------------ sources */

async function fromTable(from: string): Promise<Views | null> {
  const p = db();
  if (!p) return null;
  const res = await readSeries(p, from);
  if (!res) {
    console.info("[attention] public.attention_daily is missing (migration 20261204 not applied): local cache or live");
    return null;
  }
  if (!res.last || !res.series.size) return null;
  return { source: "stored", from, last: res.last, series: res.series, notes: [] };
}

function fromLocalCache(from: string): Views | null {
  if (process.env.NODE_ENV === "production") return null;
  let cache: LocalCache;
  try {
    cache = JSON.parse(fs.readFileSync(LOCAL_CACHE, "utf8")) as LocalCache;
  } catch {
    return null;
  }
  const subjects = new Map(allSubjects().map((s) => [s.id, s]));
  const series = new Map<string, (number | null)[]>();
  let last = "";
  for (const [id, s] of Object.entries(cache.series)) {
    const sub = subjects.get(id);
    if (!sub || sub.title !== s.title || !s.views.length) continue;
    const end = addUtcDays(s.from, s.views.length - 1);
    if (end > last) last = end;
  }
  if (!last) return null;
  const len = dayIndex(from, last) + 1;
  for (const [id, s] of Object.entries(cache.series)) {
    const sub = subjects.get(id);
    if (!sub || sub.title !== s.title) continue;
    const arr: (number | null)[] = new Array(len).fill(null);
    const offset = dayIndex(from, s.from);
    s.views.forEach((v, i) => {
      const k = i + offset;
      if (k >= 0 && k < len) arr[k] = v;
    });
    series.set(id, arr);
  }
  return { source: "cache", from, last, series, notes: [`Local cache from ${cache.generatedAt.slice(0, 10)} (development)`] };
}

const live = new Map<string, { at: number; from: string; views: (number | null)[] }>();
const liveLimiter = createLimiter(2, 200);

async function fromLive(from: string, yesterday: string, signal: AbortSignal): Promise<Views> {
  const picked = limitOrder(allSubjects()).slice(0, LIVE_LIMIT);
  const now = Date.now();
  const problems: string[] = [];
  await Promise.all(
    picked.map((s) =>
      liveLimiter(async () => {
        const hit = live.get(s.title);
        if (hit && now - hit.at < LIVE_TTL_MS && hit.from === from) return;
        try {
          const { rows: got } = await fetchHistory(s.title, from, yesterday, { signal, userAgent: process.env.WIKIMEDIA_USER_AGENT?.trim() || WIKIMEDIA_USER_AGENT });
          // Days Wikimedia left out between its first and last answer had no views.
          const rows = got.length ? fillDays(got[0]!.day, got) : [];
          const len = dayIndex(from, yesterday) + 1;
          const arr: (number | null)[] = new Array(len).fill(null);
          for (const r of rows) {
            const k = dayIndex(from, r.day);
            if (k >= 0 && k < len) arr[k] = r.views;
          }
          live.set(s.title, { at: now, from, views: arr });
        } catch (err) {
          if (problems.length < 3) problems.push(`${s.label}: ${msg(err)}`);
        }
      }),
    ),
  );
  const series = new Map<string, (number | null)[]>();
  let last = "";
  for (const s of picked) {
    const hit = live.get(s.title);
    if (!hit) continue;
    series.set(s.id, hit.views);
    let k = hit.views.length - 1;
    while (k >= 0 && hit.views[k] === null) k--;
    if (k >= 0) {
      const d = addUtcDays(from, k);
      if (d > last) last = d;
    }
  }
  const notes = [`Read live from Wikimedia: the first ${picked.length} subjects only (the stored table is not available)`];
  if (problems.length) notes.push(`Not read: ${problems.join("; ")}`);
  return { source: "live", from, last: last || yesterday, series, notes };
}

/* ------------------------------------------------------------------ compute */

type Computed = { at: number; key: string; window: AttentionWindow; start: string; end: string; subjects: AttentionSubject[]; source: Views["source"]; notes: string[] };
const computed = new Map<AttentionWindow, Computed>();

/** Every subject's window: multiples over the whole history, then the last `window` days. Pure. */
export function windowSubjects(subjects: readonly Subject[], views: Views, window: AttentionWindow): { start: string; end: string; subjects: AttentionSubject[] } {
  const total = dayIndex(views.from, views.last) + 1;
  const startIdx = Math.max(0, total - window);
  const out: AttentionSubject[] = [];
  for (const s of subjects) {
    const series = views.series.get(s.id);
    if (!series) continue;
    const full = series.slice(0, total);
    while (full.length < total) full.push(null);
    const mult = multiples(full);
    const m: number[] = [];
    const v: number[] = [];
    let sum = 0;
    for (let i = startIdx; i < total; i++) {
      m.push(toTenths(mult[i] ?? null));
      const x = full[i];
      v.push(x === null || x === undefined ? -1 : x);
      if (x) sum += x;
    }
    if (!sum) continue;
    out.push({ id: s.id, label: s.label, title: s.title, group: s.group, kind: s.kind, ticker: s.ticker, sector: s.sector, m, v, peak: peakIndex(m), total: sum });
  }
  return { start: addUtcDays(views.from, startIdx), end: views.last, subjects: out };
}

async function loadViews(nowMs: number, signal: AbortSignal): Promise<Views> {
  const yesterday = addUtcDays(new Date(nowMs).toISOString().slice(0, 10), -1);
  const from = addUtcDays(yesterday, -(HISTORY_DAYS - 1));
  const notes: string[] = [];
  try {
    const t = await fromTable(from);
    if (t) return t;
  } catch (err) {
    notes.push(`Stored views not read (${msg(err)})`);
  }
  const c = fromLocalCache(from);
  if (c) return { ...c, notes: [...notes, ...c.notes] };
  const l = await fromLive(from, yesterday, signal);
  return { ...l, notes: [...notes, ...l.notes] };
}

export type AttentionQuery = { window: AttentionWindow; group: string | null; day: string | null; nowMs: number; signal?: AbortSignal };

export async function loadAttention(q: AttentionQuery): Promise<AttentionResponse> {
  const signal = AbortSignal.any([...(q.signal ? [q.signal] : []), AbortSignal.timeout(20_000)]);
  const key = new Date(q.nowMs).toISOString().slice(0, 10);
  let c = computed.get(q.window);
  if (!c || c.key !== key || q.nowMs - c.at > COMPUTED_TTL_MS) {
    const views = await loadViews(q.nowMs, signal);
    const w = windowSubjects(allSubjects(), views, q.window);
    c = { at: q.nowMs, key, window: q.window, ...w, source: views.source, notes: views.notes };
    // A live read that came back short is not kept, so the next request tries again.
    if (views.source !== "live" || w.subjects.length) computed.set(q.window, c);
  }

  const counts = new Map<string, number>();
  for (const s of c.subjects) counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
  const groups = GROUPS.map((g) => ({ id: g.id, label: g.label, count: counts.get(g.id) ?? 0 }));
  const subjects = q.group ? c.subjects.filter((s) => s.group === q.group) : c.subjects;
  const days = c.subjects[0]?.m.length ?? 0;
  const dayIdx = q.day ? dayIndex(c.start, q.day) : days - 1;
  const index = Math.min(Math.max(0, dayIdx), Math.max(0, days - 1));
  const day = addUtcDays(c.start, index);
  return {
    window: q.window,
    start: c.start,
    end: c.end,
    days,
    day,
    group: q.group,
    groups,
    subjects,
    summary: daySummary(subjects, index, day),
    source: c.source,
    listed: allSubjects().length,
    notes: c.notes,
    fetchedAt: new Date(q.nowMs).toISOString(),
  };
}

/**
 * System Health (admin): the latest GitHub Actions run of each workflow and
 * the failed runs of the last 24 hours, from the public REST API of
 * getfalconco/falcon. Server only.
 *
 * Unauthenticated, GitHub allows 60 requests an hour per IP, so:
 *   - the answer is kept for 5 minutes (one read at a time);
 *   - one list of the repo's latest 100 runs covers the frequent workflows,
 *     and only the workflows missing from it are asked for one by one
 *     (/actions/workflows/{file}/runs?per_page=1), plus one list of failed runs
 *     and, when the newest Ticker run is finished, its in-progress runs;
 *   - every request sends the ETag of its last answer: a 304 costs nothing
 *     against the limit.
 * That is about 2 to 4 counted requests per refresh. The daily bars read one
 * page (the latest 100 runs of the last 90 days) per workflow, kept an hour
 * (githubHistory), about 9 more an hour while the page is open. GITHUB_TOKEN, when set,
 * is sent (5,000 an hour) but never required. When GitHub refuses (rate limit,
 * outage) the last good answer comes back with a note.
 */

import type { RunInfo } from "./schedule";

export const REPO = "getfalconco/falcon";
const API = "https://api.github.com";
const TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 8_000;

type ApiRun = {
  id: number;
  name?: string;
  path?: string;
  status: string;
  conclusion: string | null;
  event: string;
  created_at: string;
  run_started_at?: string | null;
  updated_at: string;
  html_url: string;
  run_number: number;
};
type RunsAnswer = { workflow_runs?: ApiRun[]; total_count?: number };

export type FailedRun = RunInfo & { workflow: string; name: string };
export type GithubHealth = {
  /** Latest run per workflow file (e.g. "ticker.yml"); null when it has none. */
  latest: Record<string, RunInfo | null>;
  /** Failed runs created in the last 24 hours, newest first. */
  failures: FailedRun[];
  fetchedAt: string;
  /** Set when this is an older answer because GitHub could not be read. */
  note: string | null;
};

type Memo = { at: number; body: GithubHealth } | null;
type Cache = { memo: Memo; inflight: Promise<GithubHealth> | null; etags: Map<string, { etag: string; body: unknown }> };
const g = globalThis as typeof globalThis & { __falconHealthGithub?: Cache };
const cache: Cache = (g.__falconHealthGithub ??= { memo: null, inflight: null, etags: new Map() });

async function getJson<T>(path: string): Promise<T> {
  const url = `${API}${path}`;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "falcon-admin-health" };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  const known = cache.etags.get(url);
  if (known) headers["If-None-Match"] = known.etag;
  const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 304 && known) return known.body as T;
  if (!res.ok) {
    const left = res.headers.get("x-ratelimit-remaining");
    throw new Error(left === "0" ? "GitHub rate limit reached" : `GitHub answered HTTP ${res.status}`);
  }
  const body = (await res.json()) as T;
  const etag = res.headers.get("etag");
  if (etag) cache.etags.set(url, { etag, body });
  return body;
}

const toRun = (r: ApiRun): RunInfo => ({
  id: r.id,
  status: r.status,
  conclusion: r.conclusion,
  event: r.event,
  createdAt: r.created_at,
  startedAt: r.run_started_at ?? null,
  updatedAt: r.updated_at,
  url: r.html_url,
  runNumber: r.run_number,
});

/** "ticker.yml" from ".github/workflows/ticker.yml" (or with an @ref suffix). */
export const workflowFile = (path: string | undefined) => (path ?? "").split("@")[0]!.split("/").pop() ?? "";

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

/**
 * The Ticker run that keeps the clock: the oldest one still going. Its cron
 * starts a short run every 30 minutes that skips at once while a ticker is
 * going (the gate job), so the newest run is usually not the live one. Pure.
 */
export function liveTicker(runs: ApiRun[]): ApiRun | null {
  const going = runs.filter((r) => workflowFile(r.path) === "ticker.yml" && r.status !== "completed");
  return going.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] ?? null;
}

/** Latest run per workflow from a list (newest first; for the Ticker, the live run when one is going), and the failures in it since `sinceMs`. Pure. */
export function digestRuns(runs: ApiRun[], sinceMs: number): { latest: Map<string, RunInfo>; failures: FailedRun[] } {
  const latest = new Map<string, RunInfo>();
  const failures: FailedRun[] = [];
  const sorted = [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  for (const r of sorted) {
    const file = workflowFile(r.path);
    if (file && !latest.has(file)) latest.set(file, toRun(r));
    if (r.conclusion && FAILED.has(r.conclusion) && Date.parse(r.created_at) >= sinceMs) failures.push({ ...toRun(r), workflow: file, name: r.name ?? file });
  }
  const ticker = liveTicker(runs);
  if (ticker) latest.set("ticker.yml", toRun(ticker));
  return { latest, failures };
}

async function load(workflows: string[]): Promise<GithubHealth> {
  const now = Date.now();
  const since = now - 24 * 3_600_000;
  const [recent, failed] = await Promise.all([
    getJson<RunsAnswer>(`/repos/${REPO}/actions/runs?per_page=100`),
    getJson<RunsAnswer>(`/repos/${REPO}/actions/runs?status=failure&per_page=30`),
  ]);
  const a = digestRuns(recent.workflow_runs ?? [], since);
  const b = digestRuns(failed.workflow_runs ?? [], since);
  const missing = workflows.filter((w) => !a.latest.has(w));
  const singles = await Promise.all(
    missing.map(async (w) => [w, (await getJson<RunsAnswer>(`/repos/${REPO}/actions/workflows/${w}/runs?per_page=1`)).workflow_runs?.[0] ?? null] as const),
  );
  const latest: Record<string, RunInfo | null> = {};
  for (const w of workflows) latest[w] = a.latest.get(w) ?? null;
  for (const [w, r] of singles) latest[w] = r ? toRun(r) : null;
  // A live Ticker older than the 100 runs listed above.
  if (workflows.includes("ticker.yml") && latest["ticker.yml"]?.status === "completed") {
    const going = liveTicker((await getJson<RunsAnswer>(`/repos/${REPO}/actions/workflows/ticker.yml/runs?status=in_progress&per_page=10`)).workflow_runs ?? []);
    if (going) latest["ticker.yml"] = toRun(going);
  }
  const seen = new Set<number>();
  const failures = [...a.failures, ...b.failures]
    .filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)))
    .sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));
  return { latest, failures, fetchedAt: new Date(now).toISOString(), note: null };
}

/** The GitHub part of the health answer, kept 5 minutes; an older answer with a note when GitHub fails. */
export async function githubHealth(workflows: string[]): Promise<GithubHealth> {
  if (cache.memo && Date.now() - cache.memo.at < TTL_MS) return cache.memo.body;
  cache.inflight ??= load(workflows)
    .then((body) => {
      cache.memo = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      cache.inflight = null;
    });
  try {
    return await cache.inflight;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    let body: GithubHealth;
    if (cache.memo) {
      body = { ...cache.memo.body, note: `${why}; showing the answer from ${cache.memo.body.fetchedAt.slice(11, 16)} UTC` };
    } else {
      const latest: Record<string, RunInfo | null> = {};
      for (const w of workflows) latest[w] = null;
      body = { latest, failures: [], fetchedAt: new Date().toISOString(), note: `Could not read GitHub: ${why}` };
    }
    // Try again after the usual 5 minutes, not on every refresh (a rate limit would only get longer).
    cache.memo = { at: Date.now(), body };
    return body;
  }
}

// ---- history (daily bars) -------------------------------------------------

/** A workflow's runs since `since`; `complete` false when more runs exist than were read (the oldest day read is partial). */
export type WorkflowRuns = { runs: RunInfo[]; complete: boolean };
export type GithubHistory = { since: string; workflows: Record<string, WorkflowRuns>; fetchedAt: string; note: string | null };

const HISTORY_TTL_MS = 60 * 60_000;
type HistoryCache = { memo: { at: number; body: GithubHistory } | null; inflight: Promise<GithubHistory> | null };
const gh = globalThis as typeof globalThis & { __falconHealthGithubHistory?: HistoryCache };
const historyCache: HistoryCache = (gh.__falconHealthGithubHistory ??= { memo: null, inflight: null });

async function loadHistory(workflows: string[], since: string): Promise<GithubHistory> {
  const entries = await Promise.all(
    workflows.map(async (w) => {
      const answer = await getJson<RunsAnswer>(`/repos/${REPO}/actions/workflows/${w}/runs?per_page=100&created=%3E%3D${since}`);
      const runs = (answer.workflow_runs ?? []).map(toRun);
      return [w, { runs, complete: (answer.total_count ?? runs.length) <= runs.length }] as const;
    }),
  );
  return { since, workflows: Object.fromEntries(entries), fetchedAt: new Date().toISOString(), note: null };
}

/** Each workflow's runs since the date `since` (YYYY-MM-DD, UTC), kept an hour; an older answer with a note when GitHub fails. */
export async function githubHistory(workflows: string[], since: string): Promise<GithubHistory> {
  const memo = historyCache.memo;
  if (memo && memo.body.since === since && Date.now() - memo.at < HISTORY_TTL_MS) return memo.body;
  historyCache.inflight ??= loadHistory(workflows, since)
    .then((body) => {
      historyCache.memo = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      historyCache.inflight = null;
    });
  try {
    return await historyCache.inflight;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    const body: GithubHistory = memo
      ? { ...memo.body, note: `${why}; daily bars from ${memo.body.fetchedAt.slice(11, 16)} UTC` }
      : { since, workflows: {}, fetchedAt: new Date().toISOString(), note: `Could not read GitHub run history: ${why}` };
    // Without an older answer, try again in 5 minutes rather than an hour.
    historyCache.memo = { at: memo ? Date.now() : Date.now() - HISTORY_TTL_MS + 5 * 60_000, body };
    return body;
  }
}

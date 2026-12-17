// The schedule the Ticker workflow (.github/workflows/ticker.yml) keeps:
// each minute it starts (workflow_dispatch, with the job's GITHUB_TOKEN) the
// workflows whose times match, then near the end of its run it starts its
// own successor, passing the last minute it covered so the handoff loses no
// slot. Times are UTC, written like cron (minute hour day-of-month month
// day-of-week; *, */n, a-b, a-b/n and lists).
//
// Why: GitHub's own cron drops or delays most scheduled runs of this repo
// (2026-12: an hourly job got none in 18 hours, a two-hourly one about one a
// day, daily ones 1 to 21 hours late). A workflow_dispatch started with
// GITHUB_TOKEN does start a run (the one event besides repository_dispatch
// that GITHUB_TOKEN may trigger), so this needs no extra credential.
//
// Every job listed here is idempotent: a second run of a slot (the
// workflow's own cron, kept as a fallback, firing late) costs little or
// nothing. Sightings is not listed: each run pays for model calls. Falcon
// Fund is: a tick only spends on a slot or wake-up that is due and not yet
// done, and exits fast when FALCON_FUND_LIVE is not "1".
//
// Modes:
//   run   the clock (job "tick"). Each minute is wrapped on its own, so a
//         failed dispatch or API error is logged and the loop goes on. The
//         successor handoff is retried each minute until GitHub lists the new
//         run, for up to HANDOFF_MINUTES past the run length. A fresh start
//         (no handoff `since`) first catches up the missed slots of the
//         CATCH_UP workflows.
//   gate  decides whether a cron or manual start should run a ticker (job
//         "gate", which writes start=true|false to GITHUB_OUTPUT): no when
//         another run's tick job is running or waiting, unless that ticker is
//         stalled (its runner died: 2026-12-07 run #26 lost its runner at
//         ~10:55 and GitHub only failed the run at 11:46), which is cancelled.
//         A handoff (`since` set) always starts.

import { appendFileSync } from "node:fs";

export const TABLE = [
  { workflow: "news-classify.yml", cron: "7,22,37,52 * * * *" },
  { workflow: "chokepoint-ais.yml", cron: "23 * * * *" },
  { workflow: "news-watch.yml", cron: "17 */2 * * *" },
  { workflow: "power-passengers.yml", cron: "25 */3 * * *" },
  { workflow: "calendar-daily.yml", cron: "15 10 * * *" },
  { workflow: "short-interest.yml", cron: "30 11 9-13,24-28 * *" },
  { workflow: "options-daily.yml", cron: "3 22 * * 1-5" },
  { workflow: "options-daily.yml", cron: "30 1 * * 2-6" },
  { workflow: "options-daily.yml", cron: "30 5 * * 2-6" },
  { workflow: "options-daily.yml", cron: "30 12 * * 1-5" },
  { workflow: "news-score.yml", cron: "45 22 * * 1-5" },
  { workflow: "news-score.yml", cron: "20 2 * * 2-6" },
  // Falcon Fund: every 5 minutes from 07:00 to 16:50 New York on weekdays, so
  // the 08:00 to 09:30 and 16:00 slots, the Friday committee at 16:30 and the
  // news wake-ups run within 5 minutes. The UTC hours cover both EST and EDT;
  // `nyWindow` drops the minutes outside the New York window, so daylight
  // saving costs no extra dispatch. Holidays still dispatch and exit at once
  // (the fund's own calendar says nothing is due).
  { workflow: "falcon-fund.yml", cron: "1-56/5 11-21 * * 1-5", nyWindow: [7 * 60, 16 * 60 + 50] },
];

const NY_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Whether the UTC instant `at` (ms) is a weekday in New York between `from` and `to` (minutes after New York midnight, inclusive). Pure. */
export function inNyWindow(at, [from, to]) {
  const p = Object.fromEntries(NY_PARTS.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  if (p.weekday === "Sat" || p.weekday === "Sun") return false;
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  return minutes >= from && minutes <= to;
}

/** Whether a TABLE row is due at minute `at`: its cron matches and, if it has one, its New York window holds. Pure. */
export function rowDue(row, at) {
  return cronMatches(row.cron, at) && (!row.nyWindow || inNyWindow(at, row.nyWindow));
}

/**
 * Workflows a fresh ticker starts once when a slot of theirs in the last
 * CATCH_UP_HOURS has no run created after it. Safe because a late run does
 * the slot's work and a duplicate costs nothing: options-daily fills the
 * latest sessions Databento has and never buys a stored session twice;
 * news-classify labels whatever is not labeled yet under its spend caps;
 * chokepoint-ais fills the gap from ship tracks; calendar-daily rewrites the
 * stored calendar; news-score scores only closed windows and writes each
 * row once. Not here: news-watch, power-passengers and short-interest
 * (their next slot comes soon enough or their source is not worth an extra
 * pull).
 */
export const CATCH_UP = ["options-daily.yml", "news-classify.yml", "chokepoint-ais.yml", "calendar-daily.yml", "news-score.yml"];
export const CATCH_UP_HOURS = 12;

const MINUTE = 60_000;
/** A running ticker counts as stalled when none of the TABLE workflows was dispatched by it for this long (news-classify alone is due every 15 minutes). */
export const STALL_MINUTES = 35;
/** How long past the run length the handoff keeps trying (timeout-minutes in ticker.yml leaves room for it). */
const HANDOFF_MINUTES = 10;
const BOT = "github-actions[bot]";

function field(spec, value, min, max) {
  return spec.split(",").some((part) => {
    const [range, stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    let lo = min;
    let hi = max;
    if (range !== "*") {
      const [a, b] = range.split("-").map(Number);
      lo = a;
      hi = b ?? (stepText ? max : a);
    }
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}

/** Whether a five-field cron matches the UTC minute `at` (ms). Day of month and day of week must both match. Pure. */
export function cronMatches(cron, at) {
  const d = new Date(at);
  const [mi, h, dom, mon, dow] = cron.trim().split(/\s+/);
  return (
    field(mi, d.getUTCMinutes(), 0, 59) &&
    field(h, d.getUTCHours(), 0, 23) &&
    field(dom, d.getUTCDate(), 1, 31) &&
    field(mon, d.getUTCMonth() + 1, 1, 12) &&
    field(dow, d.getUTCDay(), 0, 6)
  );
}

/** The workflows due in the minutes after `from` up to and including `to` (minute starts, ms), each once. Pure. */
export function dueBetween(from, to, table = TABLE) {
  const due = new Set();
  for (let m = from + MINUTE; m <= to; m += MINUTE) {
    for (const row of table) if (rowDue(row, m)) due.add(row.workflow);
  }
  return [...due];
}

/** Each workflow's latest slot in the minutes after `from` up to and including `to` (ms by workflow; none: absent). Pure. */
export function lastSlots(from, to, table = TABLE) {
  const last = new Map();
  for (let m = to; m > from; m -= MINUTE) {
    for (const row of table) if (!last.has(row.workflow) && rowDue(row, m)) last.set(row.workflow, m);
  }
  return last;
}

/**
 * The CATCH_UP workflows to start now: those with a slot in the `hours`
 * before `to` and no run created at or after their latest slot
 * (`latestRun`: ms of each workflow's newest run, null or absent when none).
 * Idempotent: once a run exists after the slot, nothing is due. Pure.
 */
export function catchUpDue(to, latestRun, { table = TABLE, only = CATCH_UP, hours = CATCH_UP_HOURS } = {}) {
  const slots = lastSlots(to - hours * 60 * MINUTE, to, table.filter((r) => only.includes(r.workflow)));
  return [...slots].filter(([w, slot]) => !(latestRun.get(w) >= slot)).map(([w]) => w);
}

/**
 * The gate's verdict from the other runs' tick jobs: `live` (in progress,
 * with `startedMs`) and `waiting` (queued behind the concurrency group), and
 * `lastDispatchMs`, the newest TABLE run the bot dispatched (null if none).
 * Stalled live tickers are to be cancelled; start only when no healthy live
 * or waiting ticker remains. Pure.
 */
export function gateDecision({ live, waiting, lastDispatchMs }, nowMs, stallMinutes = STALL_MINUTES) {
  const cutoff = nowMs - stallMinutes * MINUTE;
  const stalled = live.filter((r) => r.startedMs < cutoff && !(lastDispatchMs >= Math.max(r.startedMs, cutoff)));
  const healthy = live.length - stalled.length;
  return { cancel: stalled.map((r) => r.id), start: healthy === 0 && waiting.length === 0 };
}

// ---------------------------------------------------------------- GitHub API

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const repo = () => process.env.GITHUB_REPOSITORY;
const apiBase = () => process.env.GITHUB_API_URL ?? "https://api.github.com";

/** One REST call, retried with backoff on network errors, 5xx, 408, 429 and rate-limit 403s. Returns { status, body }; throws after the last try. */
async function api(method, path, body, { attempts = 5 } = {}) {
  let last = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let wait = Math.min(30_000, 2_000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 1_000);
    try {
      const res = await fetch(`${apiBase()}${path}`, {
        method,
        headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const text = await res.text();
      const limited = res.status === 429 || (res.status === 403 && (res.headers.get("retry-after") || res.headers.get("x-ratelimit-remaining") === "0"));
      if (res.status < 500 && res.status !== 408 && !limited) return { status: res.status, body: text ? safeJson(text) : null, text };
      const after = Number(res.headers.get("retry-after"));
      if (Number.isFinite(after) && after > 0) wait = Math.min(60_000, after * 1_000);
      last = `HTTP ${res.status} ${text.slice(0, 200)}`;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    console.log(`${method} ${path}: ${last} (try ${attempt} of ${attempts})`);
    if (attempt < attempts) await sleep(wait);
  }
  throw new Error(`${method} ${path}: ${last}`);
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Starts a workflow_dispatch run; true on 204. Never throws. */
async function dispatch(workflow, inputs) {
  try {
    const res = await api("POST", `/repos/${repo()}/actions/workflows/${workflow}/dispatches`, { ref: process.env.TICKER_REF || "main", ...(inputs ? { inputs } : {}) });
    if (res.status === 204) return true;
    console.log(`${workflow}: HTTP ${res.status} ${res.text.slice(0, 200)}`);
  } catch (err) {
    console.log(`${workflow}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return false;
}

async function listRuns(path) {
  const res = await api("GET", path);
  if (res.status !== 200) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.body?.workflow_runs ?? [];
}

/** Whether a ticker.yml workflow_dispatch run other than this one was created at or after `sinceMs`. */
async function successorListed(sinceMs) {
  const created = new Date(sinceMs - 5_000).toISOString().slice(0, 19) + "Z";
  const runs = await listRuns(`/repos/${repo()}/actions/workflows/ticker.yml/runs?event=workflow_dispatch&created=%3E%3D${created}&per_page=20`);
  return runs.some((r) => String(r.id) !== process.env.GITHUB_RUN_ID && Date.parse(r.created_at) >= sinceMs - 5_000);
}

/** Starts the successor and waits (up to ~90 s) until GitHub lists it. Never throws. */
async function handoff(coveredMs) {
  const at = Date.now();
  if (!(await dispatch("ticker.yml", { since: new Date(coveredMs).toISOString() }))) return "failed";
  for (let i = 0; i < 9; i++) {
    await sleep(10_000);
    try {
      if (await successorListed(at)) return "verified";
    } catch (err) {
      console.log(`ticker: could not list runs: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return "unverified";
}

const floorMinute = (t) => Math.floor(t / MINUTE) * MINUTE;
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16);

/** A fresh start: starts the CATCH_UP workflows whose latest slot before `covered` has no run yet. Never throws. */
async function catchUp(coveredMs) {
  const latest = new Map();
  for (const w of CATCH_UP) {
    try {
      const [run] = await listRuns(`/repos/${repo()}/actions/workflows/${w}/runs?per_page=1`);
      latest.set(w, run ? Date.parse(run.created_at) : null);
    } catch (err) {
      // Unknown: leave it to its next slot rather than risk a needless run.
      latest.set(w, Infinity);
      console.log(`catch-up ${w}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const w of catchUpDue(coveredMs, latest)) {
    const ok = await dispatch(w);
    console.log(`${stamp(Date.now())} ${w}: ${ok ? "started (catch-up of a missed slot)" : "::warning::could not start the catch-up"}`);
  }
}

async function main() {
  const runMinutes = Number(process.env.TICKER_RUN_MINUTES) || 340;
  const started = Date.now();
  const now = floorMinute(started);
  // Carry on from the predecessor's last minute (at most 30 minutes back); a fresh start covers from now on and catches up.
  const since = Date.parse(process.env.TICKER_SINCE ?? "");
  const handedOver = Number.isFinite(since) && since < now && since >= now - 30 * MINUTE;
  let covered = handedOver ? floorMinute(since) : now - MINUTE;
  console.log(`ticker: from ${new Date(covered + MINUTE).toISOString()}, for ${runMinutes} minutes${handedOver ? "" : " (fresh start)"}`);
  if (!handedOver) await catchUp(covered);

  let handoffSent = false;
  for (;;) {
    const elapsed = Date.now() - started;
    if (elapsed >= (runMinutes + HANDOFF_MINUTES) * MINUTE) break;
    try {
      const current = floorMinute(Date.now());
      if (current > covered) {
        for (const workflow of dueBetween(covered, current)) {
          const ok = await dispatch(workflow);
          console.log(`${stamp(current)} ${workflow}: ${ok ? "started" : "::warning::could not start"}`);
        }
        covered = current;
      }
      if (elapsed >= runMinutes * MINUTE) {
        const result = await handoff(covered);
        handoffSent ||= result !== "failed";
        if (result === "verified") {
          console.log(`ticker: successor started (covered to ${new Date(covered).toISOString()})`);
          return;
        }
        console.log(`::warning::ticker: successor ${result === "failed" ? "dispatch failed" : "not listed yet"}; trying again next minute`);
      }
    } catch (err) {
      console.log(`::warning::ticker: tick failed: ${err instanceof Error ? err.stack || err.message : String(err)}`);
    }
    await sleep(Math.max(1_000, floorMinute(Date.now()) + MINUTE + 2_000 - Date.now()));
  }
  if (handoffSent) {
    console.log("::warning::ticker: the successor was dispatched but never listed; if it did not start, the Ticker cron restarts the chain");
    return;
  }
  console.log("::error::ticker: could not start the successor; the Ticker cron restarts it");
  process.exit(1);
}

/** The gate job: writes start=true|false. Any error starts a ticker (a redundant one only waits in the concurrency group). */
async function gate() {
  const out = (start, why) => {
    console.log(`gate: ${start ? "start" : "skip"} (${why})`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `start=${start}\n`);
  };
  if (process.env.TICKER_SINCE) return out(true, "handoff from the previous ticker");
  try {
    const self = process.env.GITHUB_RUN_ID;
    const runs = [];
    for (const status of ["in_progress", "queued", "waiting", "pending", "requested"]) {
      runs.push(...(await listRuns(`/repos/${repo()}/actions/workflows/ticker.yml/runs?status=${status}&per_page=20`)));
    }
    const live = [];
    const waiting = [];
    for (const r of runs) {
      if (String(r.id) === self) continue;
      const res = await api("GET", `/repos/${repo()}/actions/runs/${r.id}/jobs?per_page=20`);
      const tick = (res.body?.jobs ?? []).find((j) => j.name === "tick" && j.status !== "completed");
      if (!tick) continue;
      if (tick.status === "in_progress") live.push({ id: r.id, startedMs: Date.parse(tick.started_at ?? r.run_started_at ?? r.created_at) });
      else waiting.push({ id: r.id });
    }
    let lastDispatchMs = null;
    if (live.length) {
      const names = new Set(TABLE.map((t) => t.workflow));
      const after = new Date(Date.now() - (STALL_MINUTES + 5) * MINUTE).toISOString().slice(0, 19) + "Z";
      const recent = await listRuns(`/repos/${repo()}/actions/runs?event=workflow_dispatch&created=%3E%3D${after}&per_page=100`);
      for (const r of recent) {
        const file = (r.path ?? "").split("@")[0].split("/").pop();
        if (names.has(file) && (r.triggering_actor?.login ?? r.actor?.login) === BOT) lastDispatchMs = Math.max(lastDispatchMs ?? 0, Date.parse(r.created_at));
      }
    }
    const verdict = gateDecision({ live, waiting, lastDispatchMs }, Date.now());
    for (const id of verdict.cancel) {
      const res = await api("POST", `/repos/${repo()}/actions/runs/${id}/force-cancel`).catch((err) => ({ status: 0, text: String(err) }));
      console.log(`::warning::gate: ticker run ${id} dispatched nothing for ${STALL_MINUTES} minutes; force-cancel answered ${res.status}`);
    }
    out(verdict.start, `${live.length} running (${verdict.cancel.length} stalled), ${waiting.length} waiting`);
  } catch (err) {
    out(true, `could not check: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// No top-level await: the System Health tests import this file through a CommonJS transform.
const fail = (err) => {
  console.log(`::error::ticker: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
};
if (process.argv[2] === "run") main().catch(fail);
if (process.argv[2] === "gate") gate().catch(fail);

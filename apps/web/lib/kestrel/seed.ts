/**
 * Seeded data: a generated example of the experiment about six weeks in, so
 * the panel can be built and checked before the Kestrel tables exist. Not
 * real, labelled as seeded on every page, never used in production and
 * never sent as an alert. Deterministic for a given New York day. Every
 * number is made by this code (a fixed-seed generator); no model is called.
 *
 * It deliberately contains one of each problem the panel must show: a
 * failed weekly decision, a missed daily NAV, a partial run, a decision whose
 * output failed validation (fallback fired), a prompt hash that differs from
 * the pre-registration, a budget past 80% and a stale source.
 *
 * Pause, resume and notes made on the seeded panel are kept in a local JSON
 * file (KESTREL_SEED_STATE, default research/kestrel-ops/seed-state.json),
 * the status event and its deviation entry written together in one file
 * write (temp file, then rename).
 */

import fs from "node:fs";
import path from "node:path";
import { addDays, isNyseSession, nyInstantMs } from "./clock";
import { GRACE_MINUTES, MODEL_ARMS, SOURCES } from "./config";
import { configHash, repoRoot, sha256 } from "./freeze";
import { lastReadableSession } from "./health";
import { jobSlots, nyDay, weekStart } from "./schedule";
import type { KestrelSource } from "./source";
import type {
  ArmId,
  CostRecord,
  Decision,
  Deviation,
  Experiment,
  FreezeCheckRecord,
  FreezeValues,
  FreshnessReading,
  JobId,
  Portfolio,
  RunRecord,
  StatusEvent,
  Trade,
} from "./types";

const ARMS: ArmId[] = ["sp500", "single_llm", "falcon", "momentum20"];
const PER_ARM = 3;
const CAPITAL = 100_000;
const MODEL = "claude-sonnet-4-5";
/** USD per million tokens used to price the seeded usage. */
const PRICE_IN = 3;
const PRICE_OUT = 15;

const UNIVERSE: Record<string, number> = {
  AAPL: 248, MSFT: 472, NVDA: 182, AMZN: 231, GOOGL: 196, META: 664, JPM: 301, XOM: 118, UNH: 512, LLY: 806, AVGO: 341, COST: 958, HD: 402, PG: 171, V: 352,
};
const TICKERS = Object.keys(UNIVERSE);

const PROMPTS = ["prompts/kestrel/single-llm.md", "prompts/kestrel/falcon-analyst.md", "prompts/kestrel/falcon-pm.md"];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export type SeedData = {
  experiment: Experiment;
  portfolios: Portfolio[];
  runs: RunRecord[];
  costs: CostRecord[];
  decisions: Decision[];
  trades: Trade[];
  freezeChecks: FreezeCheckRecord[];
  committed: FreezeValues;
  running: FreezeValues;
  freshness: FreshnessReading[];
  deviations: Deviation[];
};

export function seedData(nowMs: number): SeedData {
  const today = nyDay(nowMs);
  const rand = mulberry32(Number(today.replace(/-/g, "")));
  let start = weekStart(addDays(today, -40));
  while (!isNyseSession(start)) start = addDays(start, 1);

  const portfolios: Portfolio[] = ARMS.flatMap((arm) => Array.from({ length: PER_ARM }, (_, i) => ({ id: `${arm}-${i + 1}`, arm, label: `${arm}-${i + 1}` })));
  const due = (job: JobId) => jobSlots(job, start, today).filter((s) => Date.parse(s.at) + GRACE_MINUTES * 60_000 <= nowMs);
  const weekly = due("weekly_decision");
  const daily = due("daily_nav");

  // ---- runs, with the planted problems
  const runs: RunRecord[] = [];
  const runId = (job: JobId, arm: ArmId, at: string) => `run-${job}-${arm}-${at.slice(0, 10)}`;
  const missedDaily = daily[daily.length - 3];
  const partialDaily = daily[daily.length - 5];
  const oldFailedDaily = daily[4];
  const failedWeekly = weekly[weekly.length - 1];
  for (const slot of [...weekly, ...daily]) {
    for (const arm of ARMS) {
      if (slot === missedDaily && arm === "momentum20") continue;
      const startMs = Date.parse(slot.at) + Math.round(30 + rand() * 120) * 1000;
      const llm = slot.job === "weekly_decision" && MODEL_ARMS.includes(arm);
      const secs = llm ? Math.round((arm === "falcon" ? 480 : 150) + rand() * 300) : Math.round(20 + rand() * 60);
      let status: RunRecord["status"] = "ok";
      let processed = PER_ARM;
      let retries = rand() < 0.08 ? 1 : 0;
      let error: string | null = null;
      if (slot === failedWeekly && arm === "falcon") {
        status = "failed";
        processed = 0;
        retries = 3;
        error = "Model API answered 529 (overloaded) on 3 attempts. Fallback kept the previous portfolios.";
      } else if (slot === partialDaily && arm === "single_llm") {
        status = "partial";
        processed = 2;
        error = "No close for BRK.B on this session; single_llm-2 was not marked.";
      } else if (slot === oldFailedDaily && arm === "falcon") {
        status = "failed";
        processed = 0;
        retries = 2;
        error = "Database connection timed out after 2 retries.";
      }
      runs.push({
        id: runId(slot.job, arm, slot.at),
        job: slot.job,
        arm,
        scheduledFor: slot.at,
        startedAt: new Date(startMs).toISOString(),
        finishedAt: new Date(startMs + secs * 1000).toISOString(),
        status,
        portfoliosExpected: PER_ARM,
        portfoliosProcessed: processed,
        retries,
        error,
      });
    }
  }

  // ---- decisions, trades and costs (weekly)
  const decisions: Decision[] = [];
  const trades: Trade[] = [];
  const costs: CostRecord[] = [];
  const held = new Map<string, Record<string, number>>(portfolios.map((p) => [p.id, {}]));
  weekly.forEach((slot, wi) => {
    const prices = Object.fromEntries(TICKERS.map((t) => [t, r2(UNIVERSE[t]! * (1 + (rand() - 0.5) * 0.08 + wi * 0.004))])) as Record<string, number>;
    prices.SPY = r2(598 * (1 + wi * 0.003 + (rand() - 0.5) * 0.01));
    const momentum = [...TICKERS].map((t) => ({ t, r: rand() - 0.45 })).sort((a, b) => b.r - a.r);
    for (const p of portfolios) {
      const prev = held.get(p.id)!;
      const run = runs.find((r) => r.job === "weekly_decision" && r.arm === p.arm && r.scheduledFor === slot.at)!;
      const id = `dec-${p.id}-${slot.day}`;
      let target: Record<string, number>;
      let raw: string | null = null;
      let validation = { ok: true, errors: [] as string[] };
      let fallbackReason: string | null = null;
      if (p.arm === "sp500") target = { SPY: 1 };
      else if (p.arm === "momentum20") target = Object.fromEntries(momentum.slice(0, 5).map((m) => [m.t, 0.2]));
      else {
        const n = 5 + Math.floor(rand() * 4);
        const picks = [...TICKERS].sort(() => rand() - 0.5).slice(0, n);
        const w = picks.map(() => 0.5 + rand());
        const sum = w.reduce((a, b) => a + b, 0);
        target = {};
        let left = 1;
        picks.forEach((t, i) => {
          const v = i === picks.length - 1 ? r2(left) : r2(w[i]! / sum);
          left = r2(left - v);
          target[t] = v;
        });
        if (p.id === "single_llm-2" && wi === 2) {
          const bad = Object.fromEntries(Object.entries(target).map(([t, v], i) => [t, i === 0 ? r2(v + 0.12) : v]));
          raw = JSON.stringify({ weights: bad, note: "Seeded example output. No model was called." }, null, 2);
          validation = { ok: false, errors: ["Weights sum to 1.12; they must sum to 1.00 within 0.01."] };
          fallbackReason = "Output failed validation; the previous portfolio was kept.";
          target = { ...prev };
        } else if (run.status === "failed") {
          validation = { ok: false, errors: ["No model output: the call failed after 3 retries."] };
          fallbackReason = "Model call failed; the previous portfolio was kept.";
          target = { ...prev };
        } else {
          raw = JSON.stringify({ weights: target, note: "Seeded example output. No model was called." }, null, 2);
        }
      }
      const llm = MODEL_ARMS.includes(p.arm);
      decisions.push({
        id,
        runId: run.id,
        arm: p.arm,
        portfolioId: p.id,
        weekStart: weekStart(slot.day),
        fallbackFired: fallbackReason !== null,
        asOf: slot.at,
        inputSnapshot: {
          asOf: slot.at,
          portfolio: { id: p.id, weights: prev },
          universe: p.arm === "sp500" ? ["SPY"] : TICKERS,
          prices: { through: lastReadableSession(Date.parse(slot.at)), close: Object.fromEntries(Object.entries(prices).filter(([t]) => p.arm !== "sp500" || t === "SPY")) },
          ...(llm ? { news: { stories: 40 + Math.floor(rand() * 60), newestPublishedAt: new Date(Date.parse(slot.at) - Math.round(rand() * 50) * 60_000).toISOString() }, filings: { count: 10 + Math.floor(rand() * 30) } } : { rule: p.arm === "sp500" ? "Hold SPY" : "Top 5 by 20-day return, equal weight" }),
        },
        inputSha256: null,
        rawOutput: raw,
        validation,
        targetWeights: target,
        fallbackReason,
        modelId: llm ? MODEL : null,
      });
      const last = decisions[decisions.length - 1]!;
      last.inputSha256 = sha256(JSON.stringify(last.inputSnapshot));
      // Trades: the change in weight times the capital, at the open.
      const at = new Date(nyInstantMs(slot.day, 9 * 60 + 30)).toISOString();
      for (const t of [...new Set([...Object.keys(prev), ...Object.keys(target)])].sort()) {
        const dw = (target[t] ?? 0) - (prev[t] ?? 0);
        if (Math.abs(dw) < 0.005) continue;
        const price = prices[t]!;
        const shares = r2(Math.abs(dw * CAPITAL) / price);
        trades.push({ id: `tr-${id}-${t}`, decisionId: id, portfolioId: p.id, at, ticker: t, side: dw > 0 ? "buy" : "sell", shares, price, notional: r2(shares * price), commission: 0 });
      }
      held.set(p.id, target);
      if (llm && run.status !== "failed") {
        const inT = p.arm === "falcon" ? 250_000 + Math.round(rand() * 150_000) : 30_000 + Math.round(rand() * 15_000);
        const outT = p.arm === "falcon" ? 15_000 + Math.round(rand() * 15_000) : 1_500 + Math.round(rand() * 1_500);
        costs.push({ id: `cost-${id}`, runId: run.id, decisionId: id, arm: p.arm, portfolioId: p.id, modelId: MODEL, at: run.finishedAt!, inputTokens: inT, outputTokens: outT, costUsd: (inT * PRICE_IN + outT * PRICE_OUT) / 1e6 });
      }
    }
  });

  // ---- frozen config and the freeze check (one prompt edited two sessions ago)
  const spent = costs.reduce((n, c) => n + c.costUsd, 0);
  const budgetUsd = Math.round(spent / 0.84);
  const config = { arms: ARMS, portfoliosPerArm: PER_ARM, capital: CAPITAL, budgetUsd, durationDays: 182, rebalance: "weekly", benchmark: "SPY" };
  const committed: FreezeValues = { modelId: MODEL, promptHashes: Object.fromEntries(PROMPTS.map((f) => [f, sha256(`${f} v1`)])), configHash: configHash(config) };
  const running: FreezeValues = { ...committed, promptHashes: { ...committed.promptHashes, "prompts/kestrel/falcon-pm.md": sha256("prompts/kestrel/falcon-pm.md v1, edited") } };
  const sessions = daily.map((s) => s.day);
  const freezeChecks: FreezeCheckRecord[] = sessions.map((day, i) => ({
    day,
    checkedAt: new Date(nyInstantMs(day, 17 * 60)).toISOString(),
    committed,
    running: i >= sessions.length - 2 ? running : committed,
  }));

  const experiment: Experiment = {
    id: "kestrel-v1 (seeded)",
    startDate: start,
    durationDays: 182,
    preregPath: "packages/engine/data/preregistration/kestrel-v1.json",
    preregCommit: sha256("kestrel-v1 seeded pre-registration").slice(0, 40),
    budgetUsd,
    modelId: MODEL,
    arms: ARMS,
    portfoliosPerArm: PER_ARM,
  };

  // ---- freshness: options stale for three sessions
  let optionsDay = lastReadableSession(nowMs);
  for (let k = 0; k < 3; ) {
    optionsDay = addDays(optionsDay, -1);
    if (isNyseSession(optionsDay)) k++;
  }
  const iso = (ms: number) => new Date(ms).toISOString();
  const reading = (id: FreshnessReading["source"], v: { lastAt?: string; lastDay?: string }): FreshnessReading => {
    const s = SOURCES.find((x) => x.id === id)!;
    return { source: id, label: s.label, reader: "seeded", lastAt: v.lastAt ?? null, lastDay: v.lastDay ?? null, cadence: s.cadence };
  };
  const freshness = [
    reading("prices", { lastDay: lastReadableSession(nowMs) }),
    reading("filings", { lastAt: iso(nowMs - 25 * 60_000) }),
    reading("news", { lastAt: iso(nowMs - 4 * 60_000) }),
    reading("options", { lastDay: optionsDay }),
    reading("insiders", { lastAt: iso(nowMs - 5 * 3_600_000) }),
    reading("short_interest", { lastAt: iso(nowMs - 9 * 86_400_000) }),
  ];

  const deviations: Deviation[] = [
    { id: "seed-1", at: iso(Date.parse(oldFailedDaily!.at) + 3_600_000), type: "job_failure", description: `Daily NAV for the Falcon workflow arm failed on ${oldFailedDaily!.day} (database timeout). Marked the next session; no NAV for that day.`, authorId: null, authorEmail: null },
    { id: "seed-2", at: iso(nyInstantMs(addDays(optionsDay, 1), 19 * 60)), type: "data_outage", description: `Options snapshots stopped after ${optionsDay}. Agents read the last snapshot through the asOf layer.`, authorId: null, authorEmail: null },
    { id: "seed-3", at: iso(Date.parse(failedWeekly!.at) + 20 * 60_000), type: "job_failure", description: "Weekly decision for the Falcon workflow arm failed after 3 retries; the fallback kept the previous portfolios.", authorId: null, authorEmail: null },
  ];

  return { experiment, portfolios, runs, costs, decisions, trades, freezeChecks, committed, running, freshness, deviations };
}

// ------------------------------------------------------------------ local state (pause, resume, notes)

type SeedState = { statusEvents: StatusEvent[]; deviations: Deviation[] };

export function seedStatePath(): string {
  return process.env.KESTREL_SEED_STATE?.trim() || path.join(repoRoot(), "research", "kestrel-ops", "seed-state.json");
}

function readState(file: string): SeedState {
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<SeedState>;
    return { statusEvents: Array.isArray(s.statusEvents) ? s.statusEvents : [], deviations: Array.isArray(s.deviations) ? s.deviations : [] };
  } catch {
    return { statusEvents: [], deviations: [] };
  }
}

/** Appends to the state in one write: the whole new file goes to a temp file, then replaces the old one. */
function appendState(file: string, add: (s: SeedState) => void): void {
  const state = readState(file);
  add(state);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => T): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

let cache: { day: string; data: SeedData } | null = null;
function data(): SeedData {
  const now = Date.now();
  const day = nyDay(now);
  if (!cache || cache.day !== day) cache = { day, data: seedData(now) };
  return cache.data;
}

const newId = () => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function seedSource(file = seedStatePath()): KestrelSource {
  return {
    mode: "seed",
    experiment: async () => data().experiment,
    portfolios: async () => data().portfolios,
    runs: async () => data().runs,
    costs: async () => data().costs,
    decisions: async () => data().decisions.map(({ id, runId, arm, portfolioId, weekStart: w, fallbackFired }) => ({ id, runId, arm, portfolioId, weekStart: w, fallbackFired })),
    decision: async (id) => {
      const d = data().decisions.find((x) => x.id === id);
      return d ? { decision: d, trades: data().trades.filter((t) => t.decisionId === id) } : null;
    },
    freezeChecks: async () => data().freezeChecks,
    committedFreeze: async () => data().committed,
    runningFreeze: async () => data().running,
    freshness: async () => data().freshness,
    deviations: async () => [...data().deviations, ...readState(file).deviations],
    statusEvents: async () => readState(file).statusEvents,
    setStatus: ({ status, reason, viewer }) =>
      serial(() =>
        appendState(file, (s) => {
          const current = [...s.statusEvents].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]?.status ?? "running";
          if (current === status) throw new Error(`The experiment is already ${status}.`);
          const at = new Date().toISOString();
          const dev: Deviation = { id: newId(), at, type: "pause", description: `${status === "paused" ? "Paused" : "Resumed"}: ${reason}`, authorId: viewer.userId, authorEmail: viewer.email };
          s.deviations.push(dev);
          s.statusEvents.push({ id: newId(), at, status, reason, authorEmail: viewer.email, deviationId: dev.id });
        }),
      ),
    addDeviation: ({ type, description, viewer }) =>
      serial(() =>
        appendState(file, (s) => {
          if (type === "pause") throw new Error("Pause entries are written by pause and resume only.");
          s.deviations.push({ id: newId(), at: new Date().toISOString(), type, description, authorId: viewer.userId, authorEmail: viewer.email });
        }),
      ),
    // Seeded alerts are never sent (alerts.ts refuses seeded data before this is reached).
    claimAlert: async () => false,
  };
}

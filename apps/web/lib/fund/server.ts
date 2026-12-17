/**
 * Falcon Fund's public view (getfalcon.co/hedgefund): everything the page
 * shows, read from stored state only. Never calls a model or a market data
 * API. The source is Postgres when the fund's tables exist (migration
 * 20261222_falcon_fund.sql), else the local folder the engine writes to when
 * they do not (FALCON_FUND_DIR or <repo>/.falcon-fund, development only),
 * else an empty fund.
 *
 * Public: no secrets, no member data. Agent runs, documents and messages are
 * published whole on purpose (the experiment is that everything is visible).
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { attribution, type Attribution } from "../../../../packages/engine/src/fund/attribution.ts";
import { ACTIVE_SECTORS, BENCHMARK, DEFAULT_CAPITAL, DEFAULT_DAILY_CAP_USD, DEFAULT_LIMITS, EXPERIMENT_RULES, FILL_MODEL, LIMIT_BOUNDS, PRICE_SOURCE, STRESS, capLabel, rulesApplied } from "../../../../packages/engine/src/fund/config.ts";
import { readCollection, readState } from "../../../../packages/engine/src/fund/file-store.ts";
import { AGENTS, DEPARTMENTS, isActiveAgent, type AgentSpec, type DepartmentId } from "../../../../packages/engine/src/fund/roster.ts";
import { marketStatus, nextSlot, nyClock, nyDay, SLOTS, slotInstantMs, inWakeHours } from "../../../../packages/engine/src/fund/schedule.ts";
import { COLLECTIONS, listSql, READY_SQL, STATE_SELECT_SQL, type Collection } from "../../../../packages/engine/src/fund/sql.ts";
import { EMPTY_STATE, type AgentRun, type FundDoc, type FundMessage, type FundState, type NavPoint, type SlotRecord, type Trade, type Wake } from "../../../../packages/engine/src/fund/types.ts";
import { WAKE_HOURS } from "../../../../packages/engine/src/fund/config.ts";

type Raw = {
  runs: AgentRun[];
  messages: FundMessage[];
  docs: FundDoc[];
  trades: Trade[];
  navs: (NavPoint & { id: string })[];
  wakes: Wake[];
  slots: SlotRecord[];
  state: FundState;
};

const LIMIT: Record<Collection, number> = { runs: 400, messages: 600, docs: 600, trades: 2000, navs: 2000, wakes: 100, slots: 300 };

// ------------------------------------------------------------------ sources

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
  }
  return pool;
}

let tablesReady: { at: number; ready: boolean } | null = null;

async function fromPostgres(): Promise<Raw | null> {
  const p = db();
  if (!p) return null;
  try {
    if (!tablesReady || Date.now() - tablesReady.at > 10 * 60_000) {
      const r = await p.query<{ ready: boolean }>(READY_SQL);
      tablesReady = { at: Date.now(), ready: Boolean(r.rows[0]?.ready) };
    }
    if (!tablesReady.ready) return null;
    const out: Partial<Raw> = {};
    await Promise.all(
      COLLECTIONS.map(async (c) => {
        const r = await p.query<{ body: unknown }>(listSql(c), [null, null, LIMIT[c]]);
        (out as Record<string, unknown>)[c] = r.rows.map((x) => x.body);
      }),
    );
    const st = await p.query<{ body: FundState }>(STATE_SELECT_SQL);
    out.state = { ...EMPTY_STATE, ...(st.rows[0]?.body ?? {}) };
    return out as Raw;
  } catch {
    return null;
  }
}

function localDir(): string {
  const fromEnv = process.env.FALCON_FUND_DIR?.trim();
  return fromEnv ? path.resolve(fromEnv) : path.resolve(process.cwd(), "..", "..", ".falcon-fund");
}

function fromFiles(): Raw | null {
  // The local folder is a development fallback; production reads Postgres only.
  if (process.env.NODE_ENV === "production" && !process.env.FALCON_FUND_DIR) return null;
  const dir = localDir();
  if (!fs.existsSync(path.join(dir, "state.json"))) return null;
  const out: Partial<Raw> = {};
  for (const c of COLLECTIONS) {
    const rows = readCollection<{ id: string }>(dir, c);
    (out as Record<string, unknown>)[c] = rows.slice(-LIMIT[c]);
  }
  out.state = readState(dir);
  return out as Raw;
}

// ------------------------------------------------------------------ view

export type AgentStatus = "working" | "waiting" | "idle" | "sleeping";

export type AgentView = Pick<AgentSpec, "id" | "name" | "department" | "title" | "model" | "effort" | "bio" | "coverage"> & {
  status: AgentStatus;
  statusNote: string;
  lastRunId: string | null;
  lastActionAt: string | null;
  lastAction: string | null;
  runsToday: number;
  costUsd: number;
  /** Sent a message in the last two minutes (the avatar "speaks"). */
  speaking: boolean;
  /** A sector analyst whose sector is not active yet (config.ts ACTIVE_SECTORS): listed, never runs. */
  startsLater: boolean;
};

/** A step the daily spend cap skipped: who, and the reason as recorded. */
export type CapSkip = { runId: string; agentId: string; note: string };

export type SlotView = {
  id: string;
  label: string;
  departments: string[];
  /** Scheduled time (New York), as epoch ms. */
  atMs: number | null;
  status: "done" | "running" | "failed" | "skipped" | "upcoming" | "due";
  record: SlotRecord | null;
  /** When the step really started and finished (from the slot record). */
  ranAt: string | null;
  finishedAt: string | null;
  /** Minutes after the scheduled time it really started (0 when on time). */
  lateMinutes: number;
  /** Started by hand, not by the schedule. */
  manual: boolean;
  /** What the step produced, from the records (fills are counted from the trade record). */
  outcome: string | null;
  /** Later runs of the same step today (Trading offering deferred orders again), with their times. */
  retries: { runId: string; at: string }[];
  /** Every run of the step today, the retries included. */
  runIds: string[];
  /** Runs of the step the daily spend cap skipped. */
  capSkipped: CapSkip[];
};

export type PositionView = { ticker: string; shares: number; avgCost: number; price: number | null; priceAt: string | null; priceSource: string | null; value: number; weight: number; unrealized: number; unrealizedPct: number | null; sector: string | null; openedAt: string };

export type FundView = {
  generatedAt: string;
  source: "postgres" | "local" | "empty";
  version: string;
  fund: {
    started: boolean;
    capital: number;
    inceptionDay: string | null;
    inceptionAt: string | null;
    inceptionSpy: number | null;
    inceptionSpyAt: string | null;
    limits: FundState["limits"];
    benchmark: typeof BENCHMARK;
  };
  performance: {
    /** NAV at the last valuation (the close, or inception). */
    nav: number;
    navAt: string | null;
    /** Cash plus positions at the latest price on record (fills and closes). */
    marked: number;
    fundReturn: number;
    spyReturn: number;
    difference: number;
    cash: number;
    gross: number;
    net: number;
    dayReturn: number | null;
    spyDayReturn: number | null;
    series: { day: string; at: string; fund: number; spy: number; kind: NavPoint["kind"] }[];
  };
  market: { state: ReturnType<typeof marketStatus>["state"]; nyDay: string; nyMinutes: number; nextOpenMs: number; closeMs: number | null; wakeHours: boolean };
  next: { slot: string; label: string; day: string; atMs: number };
  schedule: { day: string; slots: SlotView[] };
  departments: typeof DEPARTMENTS;
  agents: AgentView[];
  runs: AgentRun[];
  messages: FundMessage[];
  docs: FundDoc[];
  trades: Trade[];
  wakes: (Wake & { stories: { id: string; label: string }[]; capSkipped: CapSkip[] })[];
  positions: PositionView[];
  sectors: { sector: string; long: number; short: number }[];
  attribution: Attribution;
  costs: { totalUsd: number; todayUsd: number; byAgent: Record<string, number>; byModel: Record<string, { usd: number; calls: number; inputTokens: number; outputTokens: number; cacheReadTokens: number }>; calls: number; days: number };
  method: {
    priceSource: typeof PRICE_SOURCE;
    fill: typeof FILL_MODEL;
    stress: typeof STRESS;
    defaultCapital: number;
    dailyCapUsd: number;
    defaultLimits: typeof DEFAULT_LIMITS;
    limitBounds: typeof LIMIT_BOUNDS;
    experimentRules: typeof EXPERIMENT_RULES;
    activeSectors: readonly string[];
    /** The daily cap as records write it ("$15"). */
    capLabel: string;
  };
};

function emptyRaw(): Raw {
  return { runs: [], messages: [], docs: [], trades: [], navs: [], wakes: [], slots: [], state: { ...EMPTY_STATE } };
}

/** Positions rebuilt from trades (the book of record), marked at the latest price on record. */
function positionsOf(raw: Raw, capital: number): { positions: PositionView[]; cash: number } {
  type P = { shares: number; avgCost: number; openedAt: string };
  const book = new Map<string, P>();
  let cash = capital;
  for (const t of [...raw.trades].sort((a, b) => (a.at < b.at ? -1 : 1))) {
    const p = book.get(t.ticker) ?? { shares: 0, avgCost: 0, openedAt: t.at };
    if (p.shares === 0) p.openedAt = t.at;
    const signed = t.side === "buy" || t.side === "cover" ? t.shares : -t.shares;
    cash += (t.side === "sell" || t.side === "short" ? t.notional : -t.notional) - t.commission;
    const next = p.shares + signed;
    if (p.shares === 0 || Math.sign(signed) === Math.sign(p.shares)) p.avgCost = (Math.abs(p.shares) * p.avgCost + Math.abs(signed) * t.fillPrice) / Math.abs(next);
    p.shares = next;
    book.set(t.ticker, p);
  }
  const latest = new Map<string, { price: number; at: string; source: string }>();
  for (const n of raw.navs) for (const [k, v] of Object.entries(n.prices ?? {})) if (!latest.get(k) || latest.get(k)!.at <= v.at) latest.set(k, v);
  for (const t of raw.trades) if (!latest.get(t.ticker) || latest.get(t.ticker)!.at <= t.quoteAt) latest.set(t.ticker, { price: t.quotePrice, at: t.quoteAt, source: t.quoteSource });
  const sectorOf = new Map<string, string | null>();
  for (const d of raw.docs) if (d.kind === "proposal" && typeof d.body.ticker === "string") sectorOf.set(d.body.ticker, (d.body.sector as string | null) ?? null);
  // Ideas carry sector corrections (CTAS moved from Consumer Discretionary to Industrials on 2026-12-17), so the latest idea wins.
  for (const d of raw.docs) if (d.kind === "idea" && typeof d.body.ticker === "string" && typeof d.body.sector === "string") sectorOf.set(d.body.ticker, d.body.sector);
  const open = [...book.entries()].filter(([, p]) => p.shares !== 0);
  let longV = 0;
  let shortV = 0;
  const rows = open.map(([ticker, p]) => {
    const px = latest.get(ticker) ?? null;
    const price = px?.price ?? p.avgCost;
    const value = p.shares * price;
    if (value >= 0) longV += value;
    else shortV += -value;
    return { ticker, shares: p.shares, avgCost: p.avgCost, price: px?.price ?? null, priceAt: px?.at ?? null, priceSource: px?.source ?? null, value, weight: 0, unrealized: p.shares * (price - p.avgCost), unrealizedPct: p.avgCost > 0 ? (price / p.avgCost - 1) * Math.sign(p.shares) : null, sector: sectorOf.get(ticker) ?? null, openedAt: p.openedAt };
  });
  const nav = cash + longV - shortV;
  for (const r of rows) r.weight = nav > 0 ? r.value / nav : 0;
  rows.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  return { positions: rows, cash };
}

/** Whether a skipped run was skipped by the spend cap (records before 2026-12-17 evening carry only the note). */
const cappedRun = (r: AgentRun) => r.status === "skipped" && (r.skipReason === "daily_cap" || /model spend would pass|daily cap/i.test(r.notes[0] ?? ""));
const capSkipsOf = (runs: AgentRun[]): CapSkip[] => runs.filter(cappedRun).map((r) => ({ runId: r.id, agentId: r.agentId, note: r.notes[0] ?? "Daily cap reached" }));

function agentStatus(a: AgentSpec, raw: Raw, now: number, today: string): Pick<AgentView, "status" | "statusNote"> {
  if (!isActiveAgent(a)) return { status: "sleeping", statusNote: `Starts later: ${a.coverage?.join(", ")} is not covered yet, so this analyst does not run and gets no wake-ups` };
  const runs = raw.runs.filter((r) => r.agentId === a.id);
  const running = runs.find((r) => r.status === "running" && now - Date.parse(r.startedAt) < 15 * 60_000);
  if (running) return { status: "working", statusNote: running.trigger.kind === "wake" ? "Working on a news wake-up" : "Working on the scheduled step" };
  const proposals = raw.docs.filter((d) => d.kind === "proposal" && d.day === today);
  const st = (s: string) => proposals.filter((d) => d.body.status === s).length;
  if (a.department === "trading" && st("deferred") + st("cleared") > 0) return { status: "waiting", statusNote: `${st("deferred") + st("cleared")} order${st("deferred") + st("cleared") === 1 ? "" : "s"} waiting to be placed` };
  if (a.department === "risk" && st("proposed") > 0) return { status: "waiting", statusNote: "Proposals waiting for review" };
  if (a.department === "compliance" && st("approved") > 0) return { status: "waiting", statusNote: "Approved proposals waiting for checks" };
  const m = marketStatus(now);
  const { minutes } = nyClock(now);
  const onDuty = m.state !== "closed" && minutes >= 7 * 60 + 30 && minutes < 17 * 60;
  if (!onDuty) return { status: "sleeping", statusNote: m.state === "closed" ? "Market closed today" : "Off hours" };
  const ranToday = runs.some((r) => r.day === today);
  return { status: "idle", statusNote: ranToday ? "Done for now; wakes on high impact news" : "On duty, next step later today" };
}

function lastAction(run: AgentRun | undefined, docs: FundDoc[]): string | null {
  if (!run) return null;
  if (run.status === "skipped") return run.notes[0] ?? "Skipped";
  if (run.status === "failed") return `Failed: ${run.error ?? "unknown error"}`;
  const out = docs.find((d) => run.outputs.includes(d.id));
  if (out) return out.title;
  // No document (a PM pass on a wake-up, say): the run's own summary, whole sentences only.
  const a = (run.answer ?? {}) as Record<string, unknown>;
  const text = [a.summary, a.no_trade_reason, run.reasoning].find((x): x is string => typeof x === "string" && x.trim().length > 0);
  return text ? firstSentences(text, 200) : "Finished";
}

/** Leading whole sentences up to `max` characters (the first sentence alone if it is longer). Pure. */
function firstSentences(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  // A sentence ends at . ! or ? followed by a space, so "1.83" or "U.S." stay inside their sentence.
  const sentences = one.split(/(?<=[.!?])\s+/).map((x) => `${x} `);
  let out = "";
  for (const s of sentences) {
    if (out && (out + s).length > max) break;
    out += s;
  }
  return out.trim();
}

export async function loadFundView(): Promise<FundView> {
  const fromDb = await fromPostgres();
  const fromDisk = fromDb ? null : fromFiles();
  const raw = fromDb ?? fromDisk ?? emptyRaw();
  const source: FundView["source"] = fromDb ? "postgres" : fromDisk ? "local" : "empty";
  return buildView(raw, source, Date.now());
}

const nyHHMM = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });

export function buildView(raw: Raw, source: FundView["source"], now: number): FundView {
  const today = nyDay(now);
  const st = raw.state;
  const capital = st.capital ?? DEFAULT_CAPITAL;
  const { positions, cash } = positionsOf(raw, capital);
  const navs = [...raw.navs].sort((a, b) => (a.at < b.at ? -1 : 1));
  const last = navs[navs.length - 1] ?? null;
  const longV = positions.filter((p) => p.value > 0).reduce((s, p) => s + p.value, 0);
  const shortV = positions.filter((p) => p.value < 0).reduce((s, p) => s - p.value, 0);
  const marked = cash + longV - shortV;
  const lastClose = [...navs].reverse().find((n) => n.kind === "close") ?? null;
  const series = navs.map((n) => ({ day: n.day, at: n.at, fund: n.fundReturn, spy: n.spyReturn, kind: n.kind }));

  const sectorMap = new Map<string, { long: number; short: number }>();
  for (const p of positions) {
    const k = p.sector ?? "Unknown";
    const v = sectorMap.get(k) ?? { long: 0, short: 0 };
    if (p.value >= 0) v.long += p.value / (marked || 1);
    else v.short += -p.value / (marked || 1);
    sectorMap.set(k, v);
  }

  const m = marketStatus(now);
  const clock = nyClock(now);
  const ns = nextSlot(now);
  const slotRecs = raw.slots.filter((s) => s.day === today);
  const slots: SlotView[] = SLOTS.map((s) => {
    const rec = slotRecs.filter((r) => r.slot === s.id).pop() ?? null;
    const atMs = slotInstantMs(s.id, today);
    let status: SlotView["status"] = "upcoming";
    if (rec) status = rec.status === "running" ? "running" : rec.status;
    else if (atMs !== null && atMs <= now) status = "due";
    const ranAt = rec && rec.status !== "skipped" ? rec.startedAt : null;
    const lateMinutes = ranAt && atMs !== null ? Math.max(0, Math.round((Date.parse(ranAt) - atMs) / 60_000)) : 0;
    const manual = !!rec && (rec.manual ?? raw.runs.some((r) => rec.runIds.includes(r.id) && r.trigger.kind === "manual"));
    // Trading offers deferred orders again during the session: those runs belong to the 09:30 step.
    const retries =
      s.id === "0930" && rec
        ? raw.runs
            .filter((r) => r.day === today && r.department === "trading" && !rec.runIds.includes(r.id) && r.startedAt > rec.startedAt)
            .sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
            .map((r) => ({ runId: r.id, at: r.startedAt }))
        : [];
    let outcome = rec?.note || null;
    if (s.id === "0930" && rec) {
      const fills = raw.trades.filter((t) => t.day === today).sort((a, b) => (a.at < b.at ? -1 : 1));
      outcome = fills.length ? `${fills.length} fill${fills.length === 1 ? "" : "s"} in the trade record, the last at ${nyHHMM(fills[fills.length - 1]!.at)}` : "No fills in the trade record";
    }
    const runIds = [...(rec?.runIds ?? []), ...retries.map((r) => r.runId)];
    return { id: s.id, label: s.label, departments: s.departments, atMs, status, record: rec, ranAt, finishedAt: rec?.finishedAt ?? null, lateMinutes, manual, outcome, retries, runIds, capSkipped: capSkipsOf(raw.runs.filter((r) => runIds.includes(r.id))) };
  }).filter((s) => s.atMs !== null || s.record);

  const runsSorted = [...raw.runs].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
  const agents: AgentView[] = AGENTS.map((a) => {
    const mine = runsSorted.filter((r) => r.agentId === a.id);
    const lastRun = mine[mine.length - 1];
    return {
      id: a.id,
      name: a.name,
      department: a.department,
      title: a.title,
      model: a.model,
      effort: a.effort,
      bio: a.bio,
      coverage: a.coverage,
      ...agentStatus(a, raw, now, today),
      lastRunId: lastRun?.id ?? null,
      lastActionAt: lastRun?.finishedAt ?? lastRun?.startedAt ?? null,
      lastAction: lastAction(lastRun, raw.docs),
      runsToday: mine.filter((r) => r.day === today && r.model).length,
      costUsd: mine.reduce((s, r) => s + (r.usage?.costUsd ?? 0), 0),
      speaking: raw.messages.some((m) => m.from === a.id && now - Date.parse(m.at) >= 0 && now - Date.parse(m.at) < 2 * 60_000),
      startsLater: !isActiveAgent(a),
    };
  });

  const byModel: FundView["costs"]["byModel"] = {};
  const byAgent: Record<string, number> = {};
  let calls = 0;
  for (const r of raw.runs) {
    if (!r.model || r.dryRun) continue;
    const key = r.model.replace(/ \(mock\)$/, "");
    const v = byModel[key] ?? { usd: 0, calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    v.usd += r.usage.costUsd;
    v.calls += r.attempts || 1;
    v.inputTokens += r.usage.inputTokens + r.usage.cacheWriteTokens;
    v.outputTokens += r.usage.outputTokens;
    v.cacheReadTokens += r.usage.cacheReadTokens;
    byModel[key] = v;
    byAgent[r.agentId] = (byAgent[r.agentId] ?? 0) + r.usage.costUsd;
    calls += r.attempts || 1;
  }
  const totalUsd = Object.values(byModel).reduce((s, v) => s + v.usd, 0);
  const todayUsd = raw.runs.filter((r) => r.day === today && !r.dryRun).reduce((s, r) => s + (r.usage?.costUsd ?? 0), 0);

  const storyLabels = new Map<string, string>();
  for (const r of raw.runs) for (const i of r.inputs ?? []) if (i.kind === "story") storyLabels.set(i.id, i.label);
  for (const d of raw.docs) for (const s of d.sources ?? []) if (s.kind === "story") storyLabels.set(s.id, s.label);

  const stamps = [...raw.runs.map((r) => r.finishedAt ?? r.startedAt), ...raw.docs.map((d) => d.at), ...raw.messages.map((x) => x.at), ...raw.trades.map((t) => t.at), ...raw.slots.map((s) => s.finishedAt ?? s.startedAt)].filter(Boolean) as string[];
  const version = `${stamps.reduce((a, b) => (a > b ? a : b), "")}|${raw.runs.length}|${raw.docs.length}|${raw.trades.length}`;

  const days = new Set(raw.runs.filter((r) => r.model && !r.dryRun).map((r) => r.day)).size;

  return {
    generatedAt: new Date(now).toISOString(),
    source,
    version,
    fund: { started: Boolean(st.inceptionDay), capital, inceptionDay: st.inceptionDay, inceptionAt: st.inceptionAt, inceptionSpy: st.inceptionSpy, inceptionSpyAt: st.inceptionSpyAt, limits: st.limits ? rulesApplied(st.limits) : st.limits, benchmark: BENCHMARK },
    performance: {
      nav: last?.nav ?? capital,
      navAt: last?.at ?? null,
      marked,
      fundReturn: last?.fundReturn ?? 0,
      spyReturn: last?.spyReturn ?? 0,
      difference: (last?.fundReturn ?? 0) - (last?.spyReturn ?? 0),
      cash,
      gross: longV + shortV,
      net: longV - shortV,
      dayReturn: lastClose?.dayReturn ?? null,
      spyDayReturn: lastClose?.spyDayReturn ?? null,
      series,
    },
    market: { state: m.state, nyDay: clock.ymd, nyMinutes: clock.minutes, nextOpenMs: m.nextOpenMs, closeMs: m.closeMs, wakeHours: inWakeHours(now, WAKE_HOURS) },
    next: { slot: ns.slot, label: SLOTS.find((s) => s.id === ns.slot)!.label, day: ns.day, atMs: ns.atMs },
    schedule: { day: today, slots },
    departments: DEPARTMENTS,
    agents,
    runs: runsSorted,
    messages: [...raw.messages].sort((a, b) => (a.at < b.at ? -1 : 1)),
    docs: [...raw.docs].sort((a, b) => (a.at < b.at ? -1 : 1)),
    trades: [...raw.trades].sort((a, b) => (a.at < b.at ? -1 : 1)),
    wakes: [...raw.wakes].sort((a, b) => (a.at < b.at ? -1 : 1)).map((w) => ({ ...w, stories: w.storyIds.map((id) => ({ id, label: storyLabels.get(id) ?? id })), capSkipped: capSkipsOf(raw.runs.filter((r) => w.runIds.includes(r.id))) })),
    positions,
    sectors: [...sectorMap.entries()].map(([sector, v]) => ({ sector, ...v })).sort((a, b) => b.long + b.short - (a.long + a.short)),
    attribution: attribution(raw.docs, raw.trades),
    costs: { totalUsd, todayUsd, byAgent, byModel, calls, days },
    method: { priceSource: PRICE_SOURCE, fill: FILL_MODEL, stress: STRESS, defaultCapital: DEFAULT_CAPITAL, dailyCapUsd: DEFAULT_DAILY_CAP_USD, defaultLimits: DEFAULT_LIMITS, limitBounds: LIMIT_BOUNDS, experimentRules: EXPERIMENT_RULES, activeSectors: ACTIVE_SECTORS, capLabel: capLabel(DEFAULT_DAILY_CAP_USD) },
  };
}

export type { DepartmentId };

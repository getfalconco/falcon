/**
 * Falcon Duo's editable settings (duo-config.ts) and how the Twin reads
 * them: the defaults give exactly the old behaviour (the prompts below were
 * captured from the code before the settings existed), stored values are
 * checked, and every switch takes effect. Pure or in memory; no database, no
 * model call, no network.
 *
 *   cd packages/engine && node --import tsx --test test/office-duo-config.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelClient } from "../src/fund/llm.ts";
import type { Quote } from "../src/fund/paper.ts";
import { ZERO_USAGE } from "../src/fund/types.ts";
import { estimateJobUsd, estimateTwinBuildUsd, estimateTwinRoundUsd, officeConfig, twinPricing } from "../src/office/budget.ts";
import type { Db } from "../src/office/db.ts";
import { codeOnlyCompliance } from "../src/office/docs.ts";
import { DEFAULT_DUO_CONFIG, duoMasterOn, normalizeDuoConfig, type DuoConfig } from "../src/office/duo-config.ts";
import { enqueueTwinRounds, enqueueTwinSchedule, afterDocCleared, twinScheduleDue } from "../src/office/handlers/triggers.ts";
import { decideTwinRound, memoryTwinStore, runTwinRound, twinBuildSystemPrompt, twinCompliance, twinSystemPrompt, type MemoryTwinState, type TwinDeps } from "../src/office/handlers/twin.ts";
import { enqueueJob } from "../src/office/queue.ts";
import { tradesLeft } from "../src/office/twin.ts";
import { barMetrics, type TwinCandidate } from "../src/office/twin-build.ts";
import { twinSectorOf } from "../src/office/twin-plan.ts";
import type { OfficeDoc, TwinBook } from "../src/office/types.ts";

/** Copies of the defaults with some fields changed (deep enough for these tests). */
const withCfg = (patch: (c: DuoConfig) => void): DuoConfig => {
  const c = structuredClone(DEFAULT_DUO_CONFIG) as DuoConfig;
  patch(c);
  return c;
};

/* ------------------------------------------------------------------ the old prompts, captured before the settings */

const OLD_SYS3 = "You are the Twin, one of Falcon's analysts. Falcon Duo is a paper copy of a member's portfolio that Falcon improves in the member's own style: the same kinds of assets, a similar level of risk. You manage it: once a day at most, when new research touched a name it holds, or in the weekly review, you decide whether to change it. Call it Falcon Duo or my portfolio.\nThe portfolio is on paper only. No real money moves, and nothing you write is advice for the member or anyone. Never tell anyone to buy or sell.\n\nRules:\n- Work only from the figures and documents given. Change the portfolio only for a clear, specific reason. Holding everything is a good answer and the usual one.\n- Actions: trim (sell part of a held name), exit (sell all of it), add (buy more of a held name, or buy a name from the candidates), hold. No shorts, no borrowing, no names outside the holdings and the candidates.\n- Keep the member's style. Stay in the kinds of assets their portfolio holds (single stocks, stock funds); every candidate offered is one of them. Keep a similar level of risk: code measures the portfolio's volatility and holds it within a fifth of the copy's, and keeps the sector mix from swinging far. New names are fine when they fit that style.\n- Size is a word: small, medium or large. Code turns it into an amount and clips it to the limits: one name at most 25% of the portfolio, one sector at most 40%, and 3 trades left today. Do not compute amounts.\n- Reason: two or three short plain sentences in the first person, read right after code's opening line (\"I put money into KKR.\" or \"I sold part of MP.\"). Name what in the data or research drove it. A figure only as a fact id in braces copied from the lists, like {F12}; never write a digit yourself. No advice to anyone, no promises, no dashes, no emojis, at most 60 words.\n- view: one or two plain sentences about the round as a whole, no figures.\n- Only list names you want to change; leave the rest out (or mark them hold).";
const OLD_SYS1 = "You are the Twin, one of Falcon's analysts. Falcon Duo is a paper copy of a member's portfolio that Falcon improves in the member's own style: the same kinds of assets, a similar level of risk. You manage it: once a day at most, when new research touched a name it holds, or in the weekly review, you decide whether to change it. Call it Falcon Duo or my portfolio.\nThe portfolio is on paper only. No real money moves, and nothing you write is advice for the member or anyone. Never tell anyone to buy or sell.\n\nRules:\n- Work only from the figures and documents given. Change the portfolio only for a clear, specific reason. Holding everything is a good answer and the usual one.\n- Actions: trim (sell part of a held name), exit (sell all of it), add (buy more of a held name, or buy a name from the candidates), hold. No shorts, no borrowing, no names outside the holdings and the candidates.\n- Keep the member's style. Stay in the kinds of assets their portfolio holds (any); every candidate offered is one of them. Keep a similar level of risk: code measures the portfolio's volatility and holds it within a fifth of the copy's, and keeps the sector mix from swinging far. New names are fine when they fit that style.\n- Size is a word: small, medium or large. Code turns it into an amount and clips it to the limits: one name at most 25% of the portfolio, one sector at most 40%, and 1 trade left today. Do not compute amounts.\n- Reason: two or three short plain sentences in the first person, read right after code's opening line (\"I put money into KKR.\" or \"I sold part of MP.\"). Name what in the data or research drove it. A figure only as a fact id in braces copied from the lists, like {F12}; never write a digit yourself. No advice to anyone, no promises, no dashes, no emojis, at most 60 words.\n- view: one or two plain sentences about the round as a whole, no figures.\n- Only list names you want to change; leave the rest out (or mark them hold).";
const OLD_BUILD = "You are the Twin, one of Falcon's analysts. Falcon Duo starts as a paper copy of a member's portfolio, and you now improve it in the member's own style, to hold and manage for months, not days. Call it Falcon Duo or my portfolio.\nThe portfolio is on paper only. No real money moves, and nothing you write is advice for the member or anyone. Never tell anyone to buy or sell.\n\nRules:\n- Answer with the whole improved portfolio: 5 to 20 names from the copy's holdings and the candidates only. Keep a name of the copy by picking it; anything you do not pick is sold. No shorts, no borrowing, no options, no crypto.\n- Keep the member's style. Stay in the kinds of assets their portfolio holds (single stocks, bond funds, gold and commodity funds); every candidate offered is one of them. Keep a similar level of risk: code measures the portfolio's volatility and holds it within a fifth of the copy's, and keeps the sector mix from swinging far. New names are fine when they fit that style.\n- Improve it where the data or research gives a clear reason: a weak or crowded name, a gap in its spread, a better name of the same kind. A copy that is already sound needs few changes.\n- weight is a word: small, standard or core (core about three times a small name). cash is a word: low, medium or high; stay near the copy's cash. Code turns the words into amounts and caps one name at 25% and one sector at 40% of the portfolio. Do not compute amounts.\n- Reason: two or three short plain sentences in the first person, read right after code's opening line (\"I put money into KKR.\" or \"I sold part of MP.\"). Name what in the data or research drove it. A figure only as a fact id in braces copied from the lists, like {F12}; never write a digit yourself. No advice to anyone, no promises, no dashes, no emojis, at most 60 words.\n- view: two or three plain sentences on the portfolio as a whole, no figures.";
const OLD_BUILD0 = "You are the Twin, one of Falcon's analysts. Falcon Duo starts as a paper copy of a member's portfolio, and you now improve it in the member's own style, to hold and manage for months, not days. Call it Falcon Duo or my portfolio.\nThe portfolio is on paper only. No real money moves, and nothing you write is advice for the member or anyone. Never tell anyone to buy or sell.\n\nRules:\n- Answer with the whole improved portfolio: 5 to 20 names from the copy's holdings and the candidates only. Keep a name of the copy by picking it; anything you do not pick is sold. No shorts, no borrowing, no options, no crypto.\n- Keep the member's style. Stay in the kinds of assets their portfolio holds (any); every candidate offered is one of them. Keep a similar level of risk: code measures the portfolio's volatility and holds it within a fifth of the copy's, and keeps the sector mix from swinging far. New names are fine when they fit that style.\n- Improve it where the data or research gives a clear reason: a weak or crowded name, a gap in its spread, a better name of the same kind. A copy that is already sound needs few changes.\n- weight is a word: small, standard or core (core about three times a small name). cash is a word: low, medium or high; stay near the copy's cash. Code turns the words into amounts and caps one name at 25% and one sector at 40% of the portfolio. Do not compute amounts.\n- Reason: two or three short plain sentences in the first person, read right after code's opening line (\"I put money into KKR.\" or \"I sold part of MP.\"). Name what in the data or research drove it. A figure only as a fact id in braces copied from the lists, like {F12}; never write a digit yourself. No advice to anyone, no promises, no dashes, no emojis, at most 60 words.\n- view: two or three plain sentences on the portfolio as a whole, no figures.";

test("the defaults reproduce the old system prompts exactly", () => {
  assert.equal(twinSystemPrompt(3, ["stock", "stock_fund"]), OLD_SYS3);
  assert.equal(twinSystemPrompt(1), OLD_SYS1);
  assert.equal(twinBuildSystemPrompt(["stock", "bond_fund", "commodity_fund"]), OLD_BUILD);
  assert.equal(twinBuildSystemPrompt(), OLD_BUILD0);
  // Passing the defaults explicitly, or the stored defaults after a round trip, changes nothing.
  const stored = normalizeDuoConfig(JSON.parse(JSON.stringify(DEFAULT_DUO_CONFIG)));
  assert.deepEqual(stored.problems, []);
  assert.equal(twinSystemPrompt(3, ["stock", "stock_fund"], stored.config), OLD_SYS3);
  assert.equal(twinBuildSystemPrompt(["stock", "bond_fund", "commodity_fund"], stored.config), OLD_BUILD);
});

test("edited prompts render their placeholders from the settings", () => {
  const c = withCfg((x) => {
    x.copy.displayName = "Duo Two";
    x.limits.maxPositionPct = 0.155;
    x.prompts.styleRule = "- Style: {{asset_kinds}}, band {{risk_band_pct}}.";
    x.agents.decision.system = "{{duo}} | {{style_rule}} | {{trades_left}} | {{max_position_pct}} | {{mode}} | {{unknown}}";
  });
  assert.equal(twinSystemPrompt(1, ["stock"], c, "review"), "Duo Two | - Style: single stocks, band 20%. | 1 trade | 15.5% | review | {{unknown}}");
});

/* ------------------------------------------------------------------ checking stored values */

test("normalize: unknown keys dropped, numbers clamped, bad enums and times fall back, problems listed", () => {
  const n = normalizeDuoConfig({
    junk: 1,
    switches: { master: "maybe", newBuys: "no", extra: true },
    limits: { tradesPerDay: 99, maxPositionPct: 0.001, buildMinNames: 30, buildMaxNames: 10 },
    schedule: { buildStart: "25:00", reviewWeekdays: [1, 9, 1], eventTriggerKinds: ["test_report", "risk_brief"] },
    candidates: { coreFunds: ["spy", "bad ticker!", "SPY"] },
    agents: { decision: { model: "gpt-x", maxTokens: 10 } },
  });
  const c = n.config;
  assert.ok(!("junk" in c) && !("extra" in c.switches));
  assert.equal(c.switches.master, "env");
  assert.equal(c.switches.newBuys, true);
  assert.equal(c.limits.tradesPerDay, 20);
  assert.equal(c.limits.maxPositionPct, 0.02);
  assert.equal(c.limits.buildMaxNames, 10);
  assert.equal(c.limits.buildMinNames, 10, "never more than the most names");
  assert.equal(c.schedule.buildStart, "10:00");
  assert.deepEqual(c.schedule.reviewWeekdays, [1]);
  assert.deepEqual(c.schedule.eventTriggerKinds, ["test_report"]);
  assert.deepEqual(c.candidates.coreFunds, ["SPY"]);
  assert.equal(c.agents.decision.model, DEFAULT_DUO_CONFIG.agents.decision.model);
  assert.equal(c.agents.decision.maxTokens, 500);
  for (const path of ["switches.master", "switches.newBuys", "limits.tradesPerDay", "limits.maxPositionPct", "limits.buildMinNames", "schedule.buildStart", "schedule.reviewWeekdays", "schedule.eventTriggerKinds", "candidates.coreFunds", "agents.decision.model", "agents.decision.maxTokens"]) {
    assert.ok(n.problems.some((p) => p.path === path), `a problem for ${path}`);
  }
  assert.ok(normalizeDuoConfig({ limits: { tradesPerDay: 99 } }, { strict: true }).problems.some((p) => p.level === "error"));
  assert.deepEqual(normalizeDuoConfig(null).config, DEFAULT_DUO_CONFIG);
});

/* ------------------------------------------------------------------ limits, schedule, estimates */

test("a changed limit changes tradesLeft (tradesPerDay 1)", () => {
  const day = "2026-12-18";
  assert.equal(tradesLeft([], day), 3);
  assert.equal(tradesLeft([], day, withCfg((x) => (x.limits.tradesPerDay = 1)).limits), 1);
  assert.equal(tradesLeft([day], day, withCfg((x) => (x.limits.tradesPerDay = 1)).limits), 0);
  assert.equal(tradesLeft(["2026-12-15", "2026-12-16"], day, withCfg((x) => (x.limits.tradesPerWeek = 2)).limits), 0);
});

test("the schedule follows the settings: review on Mondays, builds from 13:00, review moved after a holiday", () => {
  const c = withCfg((x) => {
    x.schedule.reviewWeekdays = [1];
    x.schedule.buildStart = "13:00";
  }).schedule;
  const mon = Date.parse("2026-12-14T16:30:00Z"); // Monday 11:30 New York
  const wed = Date.parse("2026-12-16T16:30:00Z"); // Wednesday 11:30
  assert.deepEqual(twinScheduleDue(mon, c), { build: false, review: true });
  assert.deepEqual(twinScheduleDue(wed, c), { build: false, review: false });
  assert.deepEqual(twinScheduleDue(Date.parse("2026-12-16T18:30:00Z"), c), { build: true, review: false }); // Wednesday 13:30
  assert.deepEqual(twinScheduleDue(wed), { build: true, review: true }, "the defaults as before");
  // A Friday review day on Christmas (a holiday) moves to Monday's session; switched off, it is skipped.
  const fri = withCfg((x) => (x.schedule.reviewWeekdays = [5])).schedule;
  const monAfter = Date.parse("2026-12-28T16:30:00Z"); // Monday 11:30 after Christmas Friday
  assert.equal(twinScheduleDue(monAfter, fri).review, true);
  assert.equal(twinScheduleDue(monAfter, { ...fri, reviewNextDayOnHoliday: false }).review, false);
  // The end of the windows: 60 minutes before the close.
  assert.equal(twinScheduleDue(Date.parse("2026-12-16T20:15:00Z"), withCfg((x) => (x.schedule.endBeforeCloseMin = 60)).schedule).build, false); // 15:15
});

test("estimates price the settings' models; the defaults price as before", () => {
  assert.equal(estimateTwinRoundUsd(twinPricing(DEFAULT_DUO_CONFIG)), estimateJobUsd("twin"));
  assert.equal(estimateTwinBuildUsd(twinPricing(DEFAULT_DUO_CONFIG)), estimateTwinBuildUsd());
  const cheap = withCfg((x) => {
    x.agents.build.model = "claude-haiku-5-5";
    x.switches.compliance = "code";
  });
  assert.ok(estimateTwinBuildUsd(twinPricing(cheap)) < estimateTwinBuildUsd() / 3);
  assert.ok(estimateTwinRoundUsd(twinPricing(cheap)) < estimateJobUsd("twin"));
});

/* ------------------------------------------------------------------ the master switch and the triggers */

/** A database that records statements, answers enqueue with "queued", and holds one twin book on MP. */
function recorder(): Db & { sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    async query<R>(text: string, values?: unknown[]) {
      if (text.includes("public.office_config")) return { rows: [] as R[] };
      sql.push(text);
      if (text.includes("office_job_enqueue")) {
        const p = JSON.parse(String(values?.[0])) as Record<string, unknown>;
        return { rows: [{ r: { outcome: "queued", reason: null, used: null, spent_usd: null, job: { id: "00000000-0000-4000-8000-0000000000aa", ...p, state: "queued", step: 0, attempts: 0, payload: {}, steps: [], doc_ids: [], created_at: "2026-12-19T12:00:00Z", updated_at: "2026-12-19T12:00:00Z", run_after: "2026-12-19T12:00:00Z" } } }] as unknown as R[] };
      }
      if (text.includes("from public.twin_books")) return { rows: [{ user_id: "00000000-0000-4000-8000-000000000002", built: true }] as unknown as R[] };
      return { rows: [] as R[] };
    },
  };
}

const testReport = { id: "od_t", kind: "test_report", scope: "shared", status: "cleared", tickers: ["MP"] } as Pick<OfficeDoc, "id" | "kind" | "scope" | "status" | "tickers">;

test("master off stops enqueueTwinRounds even with OFFICE_TWIN on; master on runs them with it off", async () => {
  const envOn = officeConfig({ OFFICE_TWIN: "1" });
  const envOff = officeConfig({});
  const off = withCfg((x) => (x.switches.master = "off"));
  const on = withCfg((x) => (x.switches.master = "on"));
  assert.equal(duoMasterOn(DEFAULT_DUO_CONFIG, true), true);
  const a = recorder();
  assert.equal((await enqueueTwinRounds(a, testReport, envOn, Date.now(), off)).queued, 0);
  assert.equal(a.sql.length, 0, "no query at all");
  const b = recorder();
  assert.equal((await enqueueTwinRounds(b, testReport, envOff, Date.now(), on)).queued, 1);
  // The queue refuses a twin job while Duo is off, whatever OFFICE_TWIN says.
  const refused = await enqueueJob(recorder(), { queue: "twin", source: "user", layer: "user", userId: "u" }, { config: envOn, duo: off });
  assert.equal(refused.outcome, "refused");
  // Event rounds switched off: nothing.
  const c = recorder();
  assert.equal((await enqueueTwinRounds(c, testReport, envOn, Date.now(), withCfg((x) => (x.switches.eventRounds = false)))).queued, 0);
});

test("event trigger kinds: an event note can set rounds off; a test report then does not", async () => {
  const env = officeConfig({ OFFICE_TWIN: "1", OFFICE_SCHEDULES: "1" });
  const notes = withCfg((x) => (x.schedule.eventTriggerKinds = ["event_note"]));
  const note = { ...testReport, kind: "event_note" } as typeof testReport;
  assert.equal((await afterDocCleared(recorder(), note, null, env, notes)).twin.queued, 1);
  assert.equal((await afterDocCleared(recorder(), testReport, null, env, notes)).twin.queued, 0);
  assert.equal((await afterDocCleared(recorder(), note, null, env)).twin.queued, 0, "the defaults: test reports only");
});

test("the schedule waits for its switches: reviews off queues no review, builds off no build", async () => {
  const env = officeConfig({ OFFICE_TWIN: "1", OFFICE_SCHEDULES: "1" });
  const wed = Date.parse("2026-12-16T16:30:00Z"); // Wednesday 11:30 New York: both due
  assert.equal((await enqueueTwinSchedule(recorder(), env, wed, DEFAULT_DUO_CONFIG)).reviews, 1);
  assert.equal((await enqueueTwinSchedule(recorder(), env, wed, withCfg((x) => (x.switches.weeklyReview = false)))).reviews, 0);
  const none = recorder();
  await enqueueTwinSchedule(none, env, wed, withCfg((x) => ((x.switches.weeklyReview = false), (x.switches.builds = false))));
  assert.equal(none.sql.length, 0);
});

/* ------------------------------------------------------------------ compliance */

test("compliance \"code\": the code checks alone, no model call, the factory never asked", async () => {
  let asked = 0;
  const factory = () => {
    asked++;
    throw new Error("no model here");
  };
  const ctx = { db: recorder(), userId: "u", jobId: null, trigger: "system" as const, signal: new AbortController().signal };
  const code = twinCompliance(withCfg((x) => (x.switches.compliance = "code")), ctx, factory)!;
  const base = { id: "od_x", scope: "user", title: "Trimming MP", summary: "", body: {} } as unknown as OfficeDoc;
  const ok = await code.hook({ ...base, summary: "I sold part of MP on paper." }, []);
  assert.equal(ok.status, "cleared");
  assert.equal(ok.reviewer, "code");
  assert.equal((await code.hook({ ...base, summary: "You should sell MP now." }, [])).status, "blocked");
  assert.equal(code.costUsd(), 0);
  assert.equal(asked, 0);
  // "model": the factory is asked, with the settings.
  let seen: DuoConfig | null = null;
  twinCompliance(DEFAULT_DUO_CONFIG, ctx, (c) => ((seen = c.config), { hook: codeOnlyCompliance, costUsd: () => 0 }));
  assert.equal(seen, DEFAULT_DUO_CONFIG);
});

/* ------------------------------------------------------------------ rounds in memory */

const NOW = Date.parse("2026-12-18T16:00:00Z"); // Friday 11:00 New York
const DAY = "2026-12-18";
const USER = "00000000-0000-4000-8000-000000000001";
const prices = new Map([["AAPL", 200], ["MP", 50], ["XAR", 100], ["VOOG", 400], ["KKR", 100]]);
const positions = [
  { ticker: "AAPL", shares: 14.25, cost: 150 },
  { ticker: "MP", shares: 50, cost: 66 },
  { ticker: "XAR", shares: 20, cost: 90 },
  { ticker: "VOOG", shares: 6, cost: 300 },
];
const sectors: Record<string, string> = { AAPL: "Information Technology", MP: "Materials", KKR: "Financials" };
const quote = (symbol: string, price: number): Quote => ({ symbol, price, bid: null, ask: null, at: new Date(NOW - 60_000).toISOString(), source: "test quote", previousClose: price, currency: "USD" });
const bars = (closes: number[]) => closes.map((close, i) => ({ date: new Date(Date.parse("2025-12-01") + i * 86_400_000).toISOString().slice(0, 10), open: close, high: close, low: close, close, volume: 1 }));
const cand = (ticker: string, held = false): TwinCandidate => ({ ticker, name: `${ticker} Inc`, kind: "stock", sector: sectors[ticker] ?? null, capBn: 100, metrics: barMetrics(bars(Array.from({ length: 260 }, (_, i) => 50 + i / 10))), barsAsOf: new Date(NOW - 86_400_000).toISOString(), trailingPe: 20, forwardPe: 18, dividendYield: 0.01, change52w: null, quoteAsOf: new Date(NOW - 60_000).toISOString(), held });

const book = (over: Partial<TwinBook> = {}): TwinBook => ({ id: "book-1", userId: USER, status: "active", enabledAt: "2026-12-10T00:00:00Z", archivedAt: null, promptHiddenAt: null, currency: "USD", seededAt: "2026-12-10T00:00:00Z", startValue: 10_000, seed: positions, seedCash: 2000, cash: 2000, positions, lastRoundDay: null, builtAt: "2026-12-10T15:00:00Z", lastBuildDay: "2026-12-10", createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z", ...over });
const doc = (id: string, kind: OfficeDoc["kind"], tickers: string[]): OfficeDoc => ({ id, origin: "office", kind, scope: "shared", userId: null, tickers, inputs: [], facts: [], title: `${tickers.join(", ") || "Market"} note`, summary: "A plain summary.", body: { text: "The body." }, status: "cleared", statusAt: null, supersededBy: null, agent: "analyst", runId: null, jobId: null, costUsd: 0, day: DAY, knownAt: new Date(NOW - 3_600_000).toISOString(), createdAt: new Date(NOW - 3_600_000).toISOString() });
const fresh = (): MemoryTwinState => ({ books: [book()], trades: [], docs: [doc("od_mp", "event_note", ["MP"]), doc("od_macro", "macro_view", [])], runs: [], feed: [] });

function scripted(decisions: unknown[], seen: { calls: number; user?: string; system?: string; agent?: { model: string; effort: string; maxTokens: number } }): ModelClient {
  return {
    dryRun: true,
    async call(c) {
      seen.calls++;
      seen.user = c.user;
      seen.system = c.system;
      seen.agent = c.agent;
      return { json: { view: "One note matters today.", decisions }, thinking: "", usage: { ...ZERO_USAGE, costUsd: 0.004 }, stopReason: "end_turn", model: c.agent.model };
    },
  };
}

function deps(state: MemoryTwinState, model: ModelClient | null, config: DuoConfig, configVersion?: number): TwinDeps {
  return {
    store: memoryTwinStore(state, () => NOW, config.limits),
    model,
    compliance: codeOnlyCompliance,
    quotes: async (s) => new Map(s.flatMap((t) => (prices.has(t) ? [[t, quote(t, prices.get(t)!)] as const] : []))),
    sectorLookup: (t) => sectors[t] ?? null,
    candidates: async ({ held }) => [...held.map((t) => cand(t, true)), cand("KKR")],
    now: () => NOW,
    config,
    configVersion,
  };
}

const kkr = [{ ticker: "KKR", action: "add", size: "small", reason: "Fee earnings keep growing." }];

test("newBuys off: the round offers only held names, and a buy of a new name is dropped", async () => {
  const seen = { calls: 0 } as Parameters<typeof scripted>[1];
  const r = await runTwinRound(deps(fresh(), scripted(kkr, seen), withCfg((x) => (x.switches.newBuys = false))), { userId: USER, trigger: "system", mode: "review" });
  assert.equal(r.status, "decided");
  assert.ok(!seen.user!.includes("KKR (KKR Inc)"), "no candidate outside the holdings");
  assert.ok(seen.user!.includes("MP (MP Inc)"));
  assert.equal(r.orders.length, 0);
  assert.match(r.dropped[0]!.why, /not a name the book holds/);
  // On (the default) the same answer buys it.
  const seen2 = { calls: 0 } as Parameters<typeof scripted>[1];
  const r2 = await runTwinRound(deps(fresh(), scripted(kkr, seen2), DEFAULT_DUO_CONFIG), { userId: USER, trigger: "system", mode: "review" });
  assert.ok(seen2.user!.includes("KKR (KKR Inc)"));
  assert.deepEqual(r2.orders.map((o) => o.ticker), ["KKR"]);
});

test("the decision agent, extra instructions, sizing, feed posts and the run's config version come from the settings", async () => {
  const c = withCfg((x) => {
    x.agents.decision = { ...x.agents.decision, model: "claude-haiku-5-5", effort: "high", maxTokens: 2222, extraInstructions: "Prefer holding." };
    x.sizing.decision.small = 0.01;
    x.switches.feedPosts = false;
    x.inputs.decisionMacro = false;
  });
  const state = fresh();
  const seen = { calls: 0 } as Parameters<typeof scripted>[1];
  const r = await runTwinRound(deps(state, scripted(kkr, seen), c, 7), { userId: USER, trigger: "system" });
  assert.equal(r.status, "decided");
  assert.deepEqual(seen.agent && { model: seen.agent.model, effort: seen.agent.effort, maxTokens: seen.agent.maxTokens }, { model: "claude-haiku-5-5", effort: "high", maxTokens: 2222 });
  assert.ok(seen.user!.endsWith("ADDITIONAL INSTRUCTIONS:\nPrefer holding."));
  assert.ok(!seen.user!.includes("MACRO VIEW"), "the macro section is left out");
  assert.equal(r.orders[0]!.shares, 1.175, "a small buy is 1% of the 11,750 book at 100");
  assert.equal(r.trades.length, 1);
  assert.equal(state.feed.length, 0, "no feed post");
  assert.ok(state.runs[0]!.finish!.notes!.includes("config v7"));
});

test("switched off rounds stop before any spend: event rounds, weekly reviews, first rounds", async () => {
  for (const [patch, input, book0] of [
    [(x: DuoConfig) => (x.switches.eventRounds = false), {}, book()],
    [(x: DuoConfig) => (x.switches.weeklyReview = false), { mode: "review" as const }, book()],
    [(x: DuoConfig) => (x.switches.builds = false), {}, book({ builtAt: null, lastBuildDay: null })],
  ] as const) {
    const state = { ...fresh(), books: [book0] };
    const seen = { calls: 0 } as Parameters<typeof scripted>[1];
    const d = await decideTwinRound(deps(state, scripted([], seen), withCfg(patch)), { userId: USER, trigger: "system", ...input });
    assert.equal(d.result.status, "switched_off");
    assert.equal(seen.calls, 0);
    assert.equal(state.runs.length, 0);
  }
});

test("riskBandInRounds off lets an order past the band through; keepThesisNames off lets a kept name be sold in full", async () => {
  const exit = [{ ticker: "MP", action: "exit", size: "large", reason: "The note weakens the case for it." }];
  const kept = () => ({ ...fresh(), kept: [{ userId: USER, ticker: "MP" }] });
  const on = await runTwinRound(deps(kept(), scripted(exit, { calls: 0 }), DEFAULT_DUO_CONFIG), { userId: USER, trigger: "system" });
  assert.equal(on.orders.length, 0);
  const off = await runTwinRound(deps(kept(), scripted(exit, { calls: 0 }), withCfg((x) => ((x.switches.keepThesisNames = false), (x.switches.riskBandInRounds = false)))), { userId: USER, trigger: "system" });
  assert.deepEqual(off.orders.map((o) => o.ticker), ["MP"]);
});

test("the memory store holds the settings' daily trade limit", async () => {
  const c = withCfg((x) => (x.limits.tradesPerDay = 1));
  const two = [{ ticker: "MP", action: "trim", size: "small", reason: "The note weakens it." }, { ticker: "AAPL", action: "trim", size: "small", reason: "The note weakens it." }];
  const seen = { calls: 0 } as Parameters<typeof scripted>[1];
  const r = await runTwinRound(deps(fresh(), scripted(two, seen), c), { userId: USER, trigger: "system" });
  assert.equal(r.orders.length, 1);
  assert.ok(seen.system!.includes("1 trade left today"));
  assert.ok(twinSectorOf("MP", (t) => sectors[t] ?? null) === "Materials");
});

test("styleBlend off: the build is not scaled back toward the copy, still capped", async () => {
  const { styledTargets } = await import("../src/office/twin-build.ts");
  const x = { plan: [{ ticker: "C", weight: 0.9, word: "core" as const, reason: "r." }], copy: new Map([["A", 0.5], ["B", 0.5]]), kept: new Set<string>(), volOf: (t: string) => (t === "C" ? 0.6 : 0.2), sectorOf: () => null };
  assert.ok(styledTargets(x).blend.k < 1);
  const off = styledTargets({ ...x, blend: false });
  assert.equal(off.blend.k, 1);
  assert.equal(off.targets.find((t) => t.ticker === "C")!.weight, 0.245, "the position cap (25%, aimed half a point under) still holds");
});

/* ------------------------------------------------------------------ settings that were only partly wired */

const NEW = ["NA", "NB", "NC", "ND", "NE", "NF"];
/** A build round's deps: the book unbuilt, six new candidates at 100, the model picks AAPL and the six; the store records the kinds of research asked for. */
function buildDeps(config: DuoConfig, asked: string[][], envTwinOn?: boolean) {
  const state: MemoryTwinState = { ...fresh(), books: [book({ builtAt: null, lastBuildDay: null })], docs: [doc("od_mp", "event_note", ["MP"]), doc("od_dp", "data_pack", ["MP"])] };
  const px = new Map([...prices, ...NEW.map((t) => [t, 100] as const)]);
  const seen = { calls: 0 };
  const store = memoryTwinStore(state, () => NOW, config.limits);
  const d: TwinDeps = {
    ...deps(state, null, config),
    store: { ...store, sharedDocs: async (q) => (q.kinds.includes("macro_view") ? undefined : asked.push([...q.kinds]), store.sharedDocs(q)) },
    quotes: async (s) => new Map(s.flatMap((t) => (px.has(t) ? [[t, quote(t, px.get(t)!)] as const] : []))),
    candidates: async ({ held }) => [...held.map((t) => cand(t, true)), ...NEW.map((t) => cand(t))],
    model: {
      dryRun: true,
      async call(c) {
        seen.calls++;
        const picks = ["AAPL", ...NEW].map((ticker) => ({ ticker, weight: "standard", reason: "It fits the portfolio's style well." }));
        return { json: { view: "A wider spread of the same kinds of names.", cash: "low", picks }, thinking: "", usage: { ...ZERO_USAGE, costUsd: 0.5 }, stopReason: "end_turn", model: c.agent.model };
      },
    },
    envTwinOn,
  };
  return { state, d, seen };
}

test("limits.buildMaxFills: the build plans no more orders than the limit, sells first then the largest buys, the rest dropped", async () => {
  const all = await decideTwinRound(buildDeps(DEFAULT_DUO_CONFIG, []).d, { userId: USER, trigger: "system" });
  assert.equal(all.result.status, "decided");
  const sells = all.plan!.orders.filter((o) => o.side === "sell");
  const buys = all.plan!.orders.filter((o) => o.side === "buy");
  assert.ok(sells.length >= 2 && buys.length >= 4, `sells ${sells.length}, buys ${buys.length}`);
  assert.ok(!all.plan!.dropped.some((x) => /buildMaxFills/.test(x.why)), "the default limit (60) drops nothing");

  const max = sells.length + 2;
  const capped = await decideTwinRound(buildDeps(withCfg((x) => (x.limits.buildMaxFills = max)), []).d, { userId: USER, trigger: "system" });
  const orders = capped.plan!.orders;
  assert.equal(orders.length, max);
  assert.deepEqual(orders.slice(0, sells.length).map((o) => o.ticker), sells.map((o) => o.ticker), "every sell kept, first");
  const largest = [...buys].sort((a, b) => b.shares * b.refPrice - a.shares * a.refPrice).slice(0, 2).map((o) => o.ticker).sort();
  assert.deepEqual(orders.slice(sells.length).map((o) => o.ticker).sort(), largest, "the two largest buys kept");
  const over = capped.plan!.dropped.filter((x) => /buildMaxFills/.test(x.why));
  assert.equal(over.length, buys.length - 2);
  assert.match(over[0]!.why, new RegExp(`past the ${max} fills`));

  // Fewer fills than sells: the first sells only, no buy.
  const { buildOrders } = await import("../src/office/twin-build.ts");
  const px = new Map([["A", 10], ["B", 10], ["C", 10]]);
  const o = buildOrders({ positions: [{ ticker: "A", shares: 10, cost: 10 }, { ticker: "B", shares: 10, cost: 10 }], cash: 0, prices: px, targets: [{ ticker: "C", weight: 0.9, word: "core", reason: "r." }], maxFills: 1 });
  assert.deepEqual(o.orders.map((x) => `${x.side} ${x.ticker}`), ["sell A"]);
  assert.deepEqual(o.dropped.map((x) => x.ticker).sort(), ["B", "C"]);
});

test("schedule.researchKinds: the build reads the configured kinds of research", async () => {
  const asked: string[][] = [];
  const def = buildDeps(DEFAULT_DUO_CONFIG, asked);
  const a = await decideTwinRound(def.d, { userId: USER, trigger: "system" });
  assert.deepEqual(asked, [["event_note", "test_report"]], "the defaults read as before");
  assert.deepEqual(a.result.events, ["od_mp"]);

  asked.length = 0;
  const b = await decideTwinRound(buildDeps(withCfg((x) => (x.schedule.researchKinds = ["event_note", "data_pack"])), asked).d, { userId: USER, trigger: "system" });
  assert.deepEqual(asked, [["event_note", "data_pack"]]);
  assert.deepEqual([...b.result.events].sort(), ["od_dp", "od_mp"]);

  asked.length = 0;
  const c = await decideTwinRound(buildDeps(withCfg((x) => (x.schedule.researchKinds = [])), asked).d, { userId: USER, trigger: "system" });
  assert.deepEqual(asked, [], "no kinds: no research read");
  assert.deepEqual(c.result.events, []);
});

test("candidates.coreFunds: the style's broad group follows the configured funds", async () => {
  const { sectorGroupOf, styledTargets } = await import("../src/office/twin-build.ts");
  const none = () => null;
  assert.equal(sectorGroupOf("SMH", none), "broad", "a default core fund");
  assert.equal(sectorGroupOf("SMH", none, ["SPY"]), "unknown", "dropped from the configured list");
  assert.equal(sectorGroupOf("ZZZF", none, ["ZZZF"]), "broad", "added to the configured list");
  assert.equal(sectorGroupOf("SPY", none, []), "broad", "BROAD_FUNDS still count");
  // A move from one broad fund to another is no sector move with the fund in the list; without it, the whole move counts.
  const x = { plan: [{ ticker: "ZZZF", weight: 0.2, word: "core" as const, reason: "r." }], copy: new Map([["SPY", 0.2]]), kept: new Set<string>(), volOf: () => 0.2, sectorOf: none };
  assert.ok(Math.abs(styledTargets(x).blend.shiftPlan - 0.2) < 1e-12, "the whole 20% moved between groups");
  assert.equal(styledTargets({ ...x, coreFunds: ["ZZZF"] }).blend.shiftPlan, 0);
});

test("master switch: decideTwinRound stops with switched_off before any spend when Duo is off; absent env flag skips the check", async () => {
  for (const [master, env, off] of [
    ["env", false, true],
    ["env", true, false],
    ["off", true, true],
    ["on", false, false],
  ] as const) {
    const b = buildDeps(withCfg((x) => (x.switches.master = master)), [], env);
    const d = await decideTwinRound(b.d, { userId: USER, trigger: "system" });
    assert.equal(d.result.status === "switched_off", off, `${master} with OFFICE_TWIN ${env}`);
    if (off) {
      assert.equal(b.seen.calls, 0);
      assert.equal(b.state.runs.length, 0);
    } else assert.equal(b.seen.calls, 1);
  }
  const forced = buildDeps(withCfg((x) => (x.switches.master = "off")), []);
  assert.equal((await decideTwinRound(forced.d, { userId: USER, trigger: "system" })).result.status, "decided", "no envTwinOn (the CLI's --force): no master check");
  // A decision round too.
  const state = fresh();
  const seen = { calls: 0 } as Parameters<typeof scripted>[1];
  const r = await runTwinRound({ ...deps(state, scripted(kkr, seen), DEFAULT_DUO_CONFIG), envTwinOn: false }, { userId: USER, trigger: "system" });
  assert.equal(r.status, "switched_off");
  assert.equal(seen.calls, 0);
});

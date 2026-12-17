/**
 * The run machinery every department step shares: the context (store, data,
 * model, clock, spend cap), ids, and `askAgent`, which turns one agent's turn
 * into a stored run: spend check, model call, one send-back when the answer
 * breaks a rule, code checks (look-ahead, sources, figures, copy), facts
 * rendered, and the run record with its thinking and reasoning.
 */

import crypto from "node:crypto";
import { lookAheadIssues, textIssues, unknownSourceIssues } from "./compliance.ts";
import { cleanCopy, copyProblems, unsourcedNumbers } from "./copy.ts";
import { citedFacts, factLines, renderFacts } from "./facts.ts";
import { worstCaseCost, type ModelClient } from "./llm.ts";
import { PROMPT_VERSION, SCHEMAS, shapeProblems, systemFor, ROLE_PROMPTS, type Role } from "./prompts.ts";
import { capLabel } from "./config.ts";
import { leadOf, type AgentSpec } from "./roster.ts";
import { nyDay } from "./schedule.ts";
import type { FundStore } from "./store-types.ts";
import type { FundData } from "./data.ts";
import { ZERO_USAGE, addUsage, type AgentRun, type ComplianceIssue, type Fact, type FundDoc, type FundMessage, type InputRef, type MessageKind, type SlotId, type Trigger, type Usage } from "./types.ts";

export type Log = (line: string) => void;

export type FundCtx = {
  store: FundStore;
  data: FundData;
  model: ModelClient;
  /** The real clock. */
  now: () => Date;
  capUsd: number;
  log: Log;
  /** Capital for a new fund (ignored once the fund has started). */
  capital: number;
};

export function newId(prefix: string, at: Date = new Date()): string {
  return `${prefix}_${at.toISOString().slice(0, 10).replace(/-/g, "")}_${crypto.randomBytes(4).toString("hex")}`;
}

/** Dollars of model calls recorded on a New York day. */
export async function spentOn(store: FundStore, day: string): Promise<number> {
  const runs = await store.list("runs", { from: day, to: day });
  return runs.reduce((s, r) => s + (r.usage?.costUsd ?? 0), 0);
}

export async function sendMessage(ctx: FundCtx, m: { from: string; to: string; kind: MessageKind; subject: string; body: string; refs?: string[]; runId?: string | null }): Promise<FundMessage> {
  const at = ctx.now();
  const msg: FundMessage = { id: newId("msg", at), at: at.toISOString(), day: nyDay(at.getTime()), runId: m.runId ?? null, from: m.from, to: m.to, kind: m.kind, subject: cleanCopy(m.subject), body: cleanCopy(m.body), refs: m.refs ?? [] };
  await ctx.store.put("messages", msg);
  return msg;
}

export async function saveDoc(ctx: FundCtx, d: Omit<FundDoc, "id" | "at" | "day"> & { id?: string; at?: string }): Promise<FundDoc> {
  const at = d.at ?? ctx.now().toISOString();
  const doc: FundDoc = { ...d, id: d.id ?? newId("doc", new Date(at)), at, day: nyDay(Date.parse(at)) };
  await ctx.store.put("docs", doc);
  return doc;
}

/** Keys whose string values are ids, tickers or enums: never cleaned, rendered or scanned for figures. */
const ID_KEYS = new Set(["ticker", "trigger_story_id", "story_id", "idea_id", "proposal_id", "sources", "relies_on", "direction", "conviction", "verdict", "decision", "action", "severity", "stance", "tilt", "sector"]);

/** Every free-text string in an answer (ids and enums skipped). Pure. */
export function textsOf(v: unknown, key = ""): string[] {
  if (ID_KEYS.has(key)) return [];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap((x) => textsOf(x, key));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => textsOf(x, k));
  return [];
}

/** Applies `f` to every free-text string (ids and enums kept). Pure. */
export function mapTexts<T>(v: T, f: (s: string) => string, key = ""): T {
  if (ID_KEYS.has(key)) return v;
  if (typeof v === "string") return f(v) as T;
  if (Array.isArray(v)) return v.map((x) => mapTexts(x, f, key)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapTexts(x, f, k)])) as T;
  return v;
}

/** Rule breaks in an answer's text that warrant sending it back once. Pure. */
export function answerProblems(role: Role, json: unknown, facts: readonly Fact[], sourceTexts: readonly string[]): string[] {
  const shape = shapeProblems(role, json);
  if (shape.length) return shape;
  const all = textsOf(json).join("\n");
  const out: string[] = [];
  const copy = copyProblems(all);
  if (copy.length) out.push(`copy rules broken: ${copy.join(", ")}`);
  const loose = unsourcedNumbers(all, sourceTexts);
  if (loose.length) out.push(`figures written without a fact: ${loose.slice(0, 10).join(", ")} (cite the FACTS as {F1} or quote a source exactly)`);
  const ids = new Set(facts.map((f) => f.id));
  const unknown = citedFacts(all).filter((id) => !ids.has(id));
  if (unknown.length) out.push(`facts that do not exist: ${unknown.join(", ")}`);
  return out;
}

/** The reason a step is skipped by the spend cap, as every record writes it: "Daily cap $15 reached". Pure. */
export function capReason(capUsd: number): string {
  return `Daily cap ${capLabel(capUsd)} reached`;
}

const STEP_NAMES: Record<SlotId, string> = {
  "0800": "08:00 data pack and macro",
  "0830": "08:30 analysts",
  "0900": "09:00 quant tests",
  "0915": "09:15 PM, Risk and Compliance",
  "0930": "09:30 trading",
  "1600": "16:00 close",
  weekly: "weekly committee and letter",
};

/** The step a run belongs to, as the page names it. Pure. */
export function stepName(t: Trigger): string {
  if (t.kind === "schedule") return STEP_NAMES[t.slot];
  if (t.kind === "wake") return "news wake-up";
  const slot = /slot (\w+)/.exec(t.note)?.[1] as SlotId | undefined;
  return slot && STEP_NAMES[slot] ? `${STEP_NAMES[slot]} (by hand)` : t.note;
}

/**
 * The record of a step the cap skipped, so nothing is skipped silently:
 * Compliance files it (it shows in the activity feed and the library) and
 * tells Operations.
 */
async function recordCapSkip(ctx: FundCtx, run: AgentRun, agent: AgentSpec, spent: number, ceiling: number): Promise<void> {
  const compliance = leadOf("compliance");
  const step = stepName(run.trigger);
  const reason = capReason(ctx.capUsd);
  const summary = `${agent.name} (${agent.title}) did not run the ${step}: ${reason.toLowerCase()}. Spent $${spent.toFixed(2)} today; the call could have cost up to $${ceiling.toFixed(2)}. Nothing was decided in its place.`;
  await saveDoc(ctx, {
    kind: "compliance_record",
    agentId: compliance.id,
    runId: null,
    title: `${reason}: ${agent.name}, ${step} skipped`,
    summary,
    body: { capSkip: true, skippedRunId: run.id, skippedAgentId: agent.id, step, capUsd: ctx.capUsd, spentUsd: spent, ceilingUsd: ceiling },
    facts: [],
    sources: [],
    parents: [],
    status: "cap_skip",
  });
  await sendMessage(ctx, { from: compliance.id, to: "operations", kind: "alert", subject: `${reason}: ${agent.name} skipped`, body: summary, refs: [run.id] });
}

export type AskResult<T> = { run: AgentRun; answer: T | null; raw: T | null };

/**
 * One agent turn. `material` is the user message body (facts are appended by
 * this function). Returns the stored run and the answer with copy cleaned and
 * facts rendered (null when skipped or failed). `raw` keeps the fact tokens.
 */
export async function askAgent<T>(
  ctx: FundCtx,
  x: {
    agent: AgentSpec;
    role: Role;
    promptRole?: keyof typeof ROLE_PROMPTS;
    trigger: Trigger;
    startedAt: string;
    material: string;
    facts: Fact[];
    inputs: InputRef[];
    sourceTexts: string[];
    /** Source ids the answer may cite (inputs by default). */
    citable?: readonly string[];
    mock: () => T;
  },
): Promise<AskResult<T>> {
  const day = nyDay(Date.parse(x.startedAt));
  const run: AgentRun = {
    id: newId("run", new Date(x.startedAt)),
    agentId: x.agent.id,
    department: x.agent.department,
    day,
    trigger: x.trigger,
    startedAt: x.startedAt,
    finishedAt: null,
    status: "running",
    model: x.agent.model,
    effort: x.agent.effort,
    promptVersion: PROMPT_VERSION,
    usage: { ...ZERO_USAGE },
    thinking: "",
    reasoning: "",
    inputs: x.inputs,
    outputs: [],
    error: null,
    dryRun: ctx.model.dryRun,
    notes: [],
    issues: [],
    attempts: 0,
  };
  const system = systemFor(x.promptRole ?? x.role, x.agent);
  const user = `RUN TIME: ${x.startedAt} (New York day ${day}). You may use only what is below.\n\n${x.material}\n\nFACTS (cite as {F1}; never write a figure yourself):\n${x.facts.length ? factLines(x.facts) : "(none)"}`;

  const spent = await spentOn(ctx.store, day);
  const ceiling = worstCaseCost(x.agent.model, system.length + user.length, x.agent.maxTokens);
  if (!ctx.model.dryRun && spent + ceiling > ctx.capUsd) {
    run.status = "skipped";
    run.skipReason = "daily_cap";
    run.model = null;
    run.finishedAt = ctx.now().toISOString();
    run.notes.push(`${capReason(ctx.capUsd)}: ${stepName(x.trigger)} skipped (spent $${spent.toFixed(2)} today; this call could cost up to $${ceiling.toFixed(2)}).`);
    await ctx.store.put("runs", run);
    await recordCapSkip(ctx, run, x.agent, spent, ceiling);
    ctx.log(`${x.agent.name}: skipped (daily cap)`);
    return { run, answer: null, raw: null };
  }

  await ctx.store.put("runs", run);
  let usage: Usage = { ...ZERO_USAGE };
  let json: unknown;
  let thinking = "";
  let problems: string[] = [];
  try {
    let note = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      run.attempts = attempt;
      const a = await ctx.model.call({ agent: x.agent, system, user: note ? `${user}\n\n${note}` : user, schema: SCHEMAS[x.role] as unknown as Record<string, unknown>, mock: x.mock });
      usage = addUsage(usage, a.usage);
      run.model = a.model;
      if (a.stopReason === "refusal") throw new Error("the model declined this request");
      if (a.stopReason === "max_tokens") problems = ["the answer was cut off at the token limit"];
      json = a.json;
      thinking = [thinking, a.thinking].filter(Boolean).join("\n\n");
      if (json === undefined) problems = ["the answer was not valid JSON"];
      else problems = answerProblems(x.role, json, x.facts, x.sourceTexts);
      if (!problems.length || ctx.model.dryRun) break;
      if (attempt === 1) {
        const left = ctx.capUsd - (spent + usage.costUsd);
        if (left < ceiling) break;
        run.notes.push(`Sent back once: ${problems.join("; ")}.`);
        note = `Your previous answer was sent back: ${problems.join("; ")}. Answer again with the same decisions unless a rule forces a change, following every rule.`;
      }
    }
    if (json === undefined || shapeProblems(x.role, json).length) throw new Error(problems.join("; ") || "no usable answer");
  } catch (err) {
    run.status = "failed";
    run.error = err instanceof Error ? err.message : String(err);
    run.usage = usage;
    run.thinking = thinking;
    run.finishedAt = ctx.now().toISOString();
    await ctx.store.put("runs", run);
    ctx.log(`${x.agent.name}: failed: ${run.error}`);
    return { run, answer: null, raw: null };
  }

  const raw = json as T;
  // Copy fixes that have one safe form, then facts rendered.
  const cleaned = mapTexts(raw, cleanCopy);
  const issues: ComplianceIssue[] = [];
  issues.push(...lookAheadIssues(x.inputs, x.startedAt, `${x.agent.name}'s inputs`));
  const cited = collectIds(cleaned);
  const citable = new Set(x.citable ?? x.inputs.map((i) => i.id));
  issues.push(...unknownSourceIssues(cited.filter((c) => !citable.has(c)), [], `${x.agent.name}'s answer`));
  issues.push(...textIssues(textsOf(cleaned).join("\n"), x.facts, x.sourceTexts, `${x.agent.name}'s answer`));
  let unknownFacts: string[] = [];
  const rendered = mapTexts(cleaned, (s) => {
    const r = renderFacts(s, x.facts);
    unknownFacts = unknownFacts.concat(r.unknown);
    return r.text;
  });
  run.status = "ok";
  run.usage = usage;
  run.thinking = thinking;
  run.reasoning = String((rendered as { reasoning?: unknown }).reasoning ?? "");
  run.issues = issues;
  run.answer = rendered;
  if (problems.length) run.notes.push(`Kept with open problems after the send-back: ${problems.join("; ")}.`);
  run.finishedAt = ctx.now().toISOString();
  await ctx.store.put("runs", run);
  ctx.log(`${x.agent.name}: ok (${run.model}, $${usage.costUsd.toFixed(4)}${issues.length ? `, ${issues.length} check issue${issues.length === 1 ? "" : "s"}` : ""})`);
  return { run, answer: rendered, raw: cleaned };
}

/** Story and document ids cited in an answer's id fields. Pure. */
export function collectIds(v: unknown, key = ""): string[] {
  const keys = new Set(["sources", "relies_on", "trigger_story_id", "story_id"]);
  if (typeof v === "string") return keys.has(key) ? [v] : [];
  if (Array.isArray(v)) return v.flatMap((x) => collectIds(x, key));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => collectIds(x, k));
  return [];
}

/** Updates a stored run (outputs, notes) after the step has used its answer. */
export async function finishRun(ctx: FundCtx, run: AgentRun, patch: Partial<Pick<AgentRun, "outputs" | "notes" | "issues">>): Promise<AgentRun> {
  const next = { ...run, ...patch, outputs: [...new Set([...(run.outputs ?? []), ...(patch.outputs ?? [])])], notes: [...run.notes, ...(patch.notes ?? []).filter((n) => !run.notes.includes(n))] };
  await ctx.store.put("runs", next);
  return next;
}

/** A code-only run record (no model): for steps where code decided alone (no orders, market closed). */
export async function codeRun(ctx: FundCtx, x: { agent: AgentSpec; trigger: Trigger; startedAt: string; inputs: InputRef[]; reasoning: string; notes?: string[]; outputs?: string[] }): Promise<AgentRun> {
  const run: AgentRun = {
    id: newId("run", new Date(x.startedAt)),
    agentId: x.agent.id,
    department: x.agent.department,
    day: nyDay(Date.parse(x.startedAt)),
    trigger: x.trigger,
    startedAt: x.startedAt,
    finishedAt: ctx.now().toISOString(),
    status: "ok",
    model: null,
    effort: null,
    promptVersion: PROMPT_VERSION,
    usage: { ...ZERO_USAGE },
    thinking: "",
    reasoning: x.reasoning,
    inputs: x.inputs,
    outputs: x.outputs ?? [],
    error: null,
    dryRun: ctx.model.dryRun,
    notes: x.notes ?? [],
    issues: lookAheadIssues(x.inputs, x.startedAt, `${x.agent.name}'s inputs`),
    attempts: 0,
  };
  await ctx.store.put("runs", run);
  return run;
}

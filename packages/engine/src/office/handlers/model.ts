/**
 * The office's model calls. One call per step, abortable (a step has a
 * deadline inside the runner's lease), JSON schema output, adaptive thinking
 * with the summary kept, list-price usage per call (fund/llm.ts). Every call
 * is an office run: startRun before, finishRun after with tokens and
 * dollars, so office_runs holds the real costs (spec section 11).
 *
 * The rules every office agent works under come first in its system prompt
 * (same bytes for every agent, so the prefix caches), then its role.
 */

import Anthropic from "@anthropic-ai/sdk";
import { citedFacts } from "../../fund/facts.ts";
import { copyProblems, unsourcedNumbers } from "../../fund/copy.ts";
import { parseJson, thinkingOf, usageFrom, type ModelAnswer } from "../../fund/llm.ts";
import type { Effort } from "../../fund/roster.ts";
import { ZERO_USAGE, type Fact, type InputRef, type Usage } from "../../fund/types.ts";
import type { Db } from "../db.ts";
import { finishRun, startRun } from "../runs.ts";
import type { Layer, RunTrigger } from "../types.ts";

export type OfficeAgent = { id: string; name: string; title: string; model: string; effort: Effort; maxTokens: number };

export type OfficeCall = {
  agent: OfficeAgent;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  /** What the mock model answers. */
  mock: () => unknown;
  signal?: AbortSignal;
};

export interface OfficeModel {
  dryRun: boolean;
  call(c: OfficeCall): Promise<ModelAnswer>;
}

const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

export function anthropicOfficeModel(apiKey: string): OfficeModel {
  // No SDK retries: a step has a deadline, and the queue retries a failed attempt after a backoff.
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  return {
    dryRun: false,
    async call(c) {
      const params = {
        model: c.agent.model,
        max_tokens: c.agent.maxTokens,
        thinking: { type: "adaptive" as const, display: "summarized" as const },
        output_config: { effort: c.agent.effort, format: { type: "json_schema" as const, schema: c.schema } },
        cache_control: { type: "ephemeral" as const },
        system: c.system,
        messages: [{ role: "user" as const, content: c.user }],
      };
      const opts = { signal: c.signal };
      const msg = FALLBACK_MODELS.has(c.agent.model)
        ? await client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, opts).finalMessage()
        : await client.messages.stream(params, opts).finalMessage();
      const model = typeof msg.model === "string" ? msg.model : c.agent.model;
      const content = msg.content as unknown as ReadonlyArray<{ type: string; text?: string; thinking?: string }>;
      return { json: parseJson(content), thinking: thinkingOf(content), usage: usageFrom(model, msg.usage as Parameters<typeof usageFrom>[1]), stopReason: msg.stop_reason ?? null, model };
    },
  };
}

/** Answers with `answer(c)` (or the call's own mock), no API call, nothing spent. */
export function mockOfficeModel(answer?: (c: OfficeCall) => unknown): OfficeModel {
  return {
    dryRun: true,
    async call(c) {
      return { json: answer ? answer(c) : c.mock(), thinking: "", usage: { ...ZERO_USAGE }, stopReason: "end_turn", model: `${c.agent.model} (mock)` };
    },
  };
}

/* ------------------------------------------------------------------ rules */

export const OFFICE_PROMPT_VERSION = "office-v1";

const RULES_COMMON = `You work in Falcon's analyst office. Falcon is an investment research app; its members read the office's documents through Falcon, after Compliance clears them.

Rules for every answer:

1. Numbers. Never write a figure of your own: no prices, percentages, returns, counts, dollar amounts, ratios or computed dates. Every figure comes from the FACTS list in the request. Cite a fact as {F3}, exactly like that; the reader sees the computed value in its place. You may quote a source's own words in double quotes, figures included, only when the quote is copied exactly from a headline, summary or text you were given. Return facts show their own sign (+2.10% or -2.10%), so write "moved {F4}", not "fell {F4}".
2. Time. You only know what this request gives you, stamped with the run time. Do not use your memory of prices, results or events.
3. Sources. When you rely on a story, filing or document, give its id exactly as written (for example "news:123", "filing:456", "od_20261219_ab12cd34ef"). Never cite anything you were not given.
4. No advice. Never tell a reader to buy, sell, hold, add, trim, exit or size a position, and never say what anyone should do with their money. Describe what happened, what it could mean for the business and the stock, and what evidence would change the view. A positive or negative read is analysis of the evidence, not a recommendation.
5. Copy. Plain, specific English for a reader who is not a professional. No jargon without a short explanation. No em dashes or en dashes (use commas, colons, or the word "to"), no middle dots, no bullet characters inside text, no emojis, no hype and no "AI" labels. Short sentences.
6. Honesty. Say when evidence is thin, a test is insufficient or data is missing.
7. Output. Answer only with the JSON object the schema describes.`;

const SHARED_READERS = `8. Readers. This document is shared: every Falcon member who follows the stock may read it. Write it for all of them. Never mention any reader, anyone's holdings, costs or plans, or a question someone asked.`;
const ONE_READER = `8. Reader. This document is for one member only and is about their own portfolio, given as weights. Speak about the portfolio plainly ("your portfolio", "these holdings"). Never write a dollar amount of theirs.`;

/** The office rules, then the agent and its role. */
export function officeSystem(agent: Pick<OfficeAgent, "name" | "title">, role: string, audience: "shared" | "member"): string {
  return `${RULES_COMMON}\n${audience === "shared" ? SHARED_READERS : ONE_READER}\n\nYou are ${agent.name}, ${agent.title}. ${role}`;
}

/* ------------------------------------------------------------------ checks */

/** Keys whose values are ids or enums: never scanned as prose. */
const ID_KEYS = /^(id|ids|ticker|tickers|sources|source_ids|story_id|trigger_story_id|doc_id|idea_id|read|confidence|verdict|stance|tilt|sector|severity|kind|decision|level)$/;

/** Every free-text string of an answer (ids and enums skipped). Pure. */
export function proseOf(v: unknown, key = ""): string[] {
  if (ID_KEYS.test(key)) return [];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap((x) => proseOf(x, key));
  if (v && typeof v === "object") return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => proseOf(x, k));
  return [];
}

/** Office and fund document ids ("od_20261219_ab12cd34ef", "doc_20261218_9818763c"). */
export const DOC_ID_RE = /\b(?:od|doc)_\d{8}_[0-9a-z]+\b/g;

/** Prose with document ids named in words (ids belong in the sources fields; their digits would read as figures). Pure. */
export const withoutDocIds = (s: string) => s.replace(DOC_ID_RE, "an earlier Falcon note");

/** Rule breaks in an answer worth one send-back: missing fields, copy, figures without a fact, facts that do not exist. Pure. */
export function answerProblems(schema: Record<string, unknown>, json: unknown, facts: readonly Fact[], sourceTexts: readonly string[]): string[] {
  if (!json || typeof json !== "object" || Array.isArray(json)) return ["the answer is not an object"];
  const required = (schema.required as string[] | undefined) ?? [];
  const missing = required.filter((k) => !(k in (json as Record<string, unknown>)));
  if (missing.length) return missing.map((k) => `missing field ${k}`);
  const all = withoutDocIds(proseOf(json).join("\n"));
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

/* ------------------------------------------------------------------ one logged call */

export type AskInput = {
  agent: OfficeAgent;
  layer: Layer;
  trigger: RunTrigger;
  triggerRef?: string | null;
  userId?: string | null;
  jobId?: string | null;
  tickers?: string[];
  inputs: InputRef[];
  /** The material's time: the run's start for look-ahead. */
  startedAt: string;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  facts: Fact[];
  sourceTexts: string[];
  mock: () => unknown;
  signal?: AbortSignal;
  notes?: string[];
};

export type AskOutcome = { runId: string; json: unknown; usage: Usage; model: string; problems: string[]; thinking: string };

/**
 * One model call as an office run: opened before, closed after with usage
 * and dollars (failed on an error or no usable answer, which is rethrown).
 * The run's start is now; the material's own time goes in its inputs.
 */
export async function askOffice(db: Db, model: OfficeModel, x: AskInput): Promise<AskOutcome> {
  const run = await startRun(db, { agent: x.agent.id, layer: x.layer, trigger: x.trigger, triggerRef: x.triggerRef ?? null, userId: x.layer === "company" ? null : x.userId ?? null, jobId: x.jobId ?? null, tickers: x.tickers ?? [], inputs: x.inputs });
  let answer: ModelAnswer | null = null;
  try {
    answer = await model.call({ agent: x.agent, system: x.system, user: x.user, schema: x.schema, mock: x.mock, signal: x.signal });
    if (answer.stopReason === "refusal") throw new Error("the model declined this request");
    if (answer.json === undefined) throw new Error(answer.stopReason === "max_tokens" ? "the answer was cut off at the token limit" : "the answer was not valid JSON");
    const problems = answerProblems(x.schema, answer.json, x.facts, x.sourceTexts);
    await finishRun(db, run.id, { status: "ok", model: answer.model, usage: answer.usage, notes: [`prompt ${OFFICE_PROMPT_VERSION}`, ...(x.notes ?? []), ...(problems.length ? [`open problems: ${problems.join("; ")}`] : [])] });
    return { runId: run.id, json: answer.json, usage: answer.usage, model: answer.model, problems, thinking: answer.thinking };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await finishRun(db, run.id, { status: /credit balance|billing|payment required/i.test(message) ? "no_credit" : "failed", model: answer?.model ?? x.agent.model, usage: answer?.usage, error: message.slice(0, 300) }).catch(() => undefined);
    throw err;
  }
}

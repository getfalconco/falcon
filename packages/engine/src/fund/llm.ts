/**
 * The model behind the agents. One call per agent run: the shared rules and
 * the role as the system prompt (cached), the run's material as the user
 * message, adaptive thinking with the summary returned (stored as the
 * agent's thinking), and a JSON schema as the output format. Opus and Sonnet
 * calls opt into the API's server-side refusal fallback ("default" routing).
 * Usage and dollars are recorded per call at list price.
 *
 * `mockModel` answers from a function of the run's structured input, with
 * no API call (--dry-run and tests).
 */

import Anthropic from "@anthropic-ai/sdk";
import type { AgentSpec } from "./roster.ts";
import { ZERO_USAGE, type Usage } from "./types.ts";

/** List prices, US dollars per million tokens (cache writes 1.25x input for the 5 minute cache). */
export const MODEL_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // Server-side fallbacks may answer with these.
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

/** Dollars of a call's usage at a model's list price (Opus 5.5's price for an unknown model). Pure. */
export function costOf(model: string, u: Omit<Usage, "costUsd">): number {
  const p = MODEL_PRICES[model] ?? MODEL_PRICES["claude-opus-5-5"]!;
  return (u.inputTokens * p.input + u.outputTokens * p.output + u.cacheReadTokens * p.cacheRead + u.cacheWriteTokens * p.cacheWrite) / 1e6;
}

/** A rough ceiling for a call, for the spend cap: every input token uncached plus the whole output budget. Pure. */
export function worstCaseCost(model: string, inputChars: number, maxTokens: number): number {
  return costOf(model, { inputTokens: Math.ceil(inputChars / 3), outputTokens: maxTokens, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 });
}

export type ModelCall = {
  agent: AgentSpec;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  /** What --dry-run answers instead of the model. */
  mock: () => unknown;
};

export type ModelAnswer = { json: unknown; thinking: string; usage: Usage; stopReason: string | null; model: string };

export interface ModelClient {
  dryRun: boolean;
  call(c: ModelCall): Promise<ModelAnswer>;
}

/** The JSON text blocks of a response, parsed (undefined when not JSON). Pure. */
export function parseJson(content: ReadonlyArray<{ type: string; text?: string }>): unknown {
  const text = content.flatMap((b) => (b.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The thinking summaries of a response, joined. Pure. */
export function thinkingOf(content: ReadonlyArray<{ type: string; thinking?: string }>): string {
  return content
    .flatMap((b) => (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim() ? [b.thinking.trim()] : []))
    .join("\n\n");
}

type RawUsage = { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; output_tokens_details?: { thinking_tokens?: number | null } | null };

export function usageFrom(model: string, u: RawUsage): Usage {
  const x = {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    thinkingTokens: u.output_tokens_details?.thinking_tokens ?? 0,
  };
  return { ...x, costUsd: costOf(model, x) };
}

const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

export function anthropicModel(apiKey: string): ModelClient {
  const client = new Anthropic({ apiKey, maxRetries: 3 });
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
      const msg = FALLBACK_MODELS.has(c.agent.model)
        ? await client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }).finalMessage()
        : await client.messages.stream(params).finalMessage();
      const model = typeof msg.model === "string" ? msg.model : c.agent.model;
      const content = msg.content as unknown as ReadonlyArray<{ type: string; text?: string; thinking?: string }>;
      return { json: parseJson(content), thinking: thinkingOf(content), usage: usageFrom(model, msg.usage as RawUsage), stopReason: msg.stop_reason ?? null, model };
    },
  };
}

export function mockModel(): ModelClient {
  return {
    dryRun: true,
    async call(c) {
      return { json: c.mock(), thinking: "", usage: { ...ZERO_USAGE }, stopReason: "end_turn", model: `${c.agent.model} (mock)` };
    },
  };
}

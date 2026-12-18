/**
 * Server side of the office setup run (app/api/office/setup/route.ts): the
 * signed run token that carries the plan, the next step and the money spent
 * (so the $1 cap holds across requests without a table), and the model call
 * that streams an agent's thinking as it arrives.
 *
 * The model call mirrors Falcon Fund's (packages/engine/src/fund/llm.ts
 * anthropicModel): adaptive thinking with summaries, the effort and a JSON
 * schema as the output format; usage priced by the fund's price list. It
 * streams thinking deltas to the caller, sends no cache marker (each prompt
 * is used once) and does not opt into the server-side model fallback, whose
 * answer could be priced above the cap's estimate.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { AgentSpec } from "../../../../packages/engine/src/fund/roster.ts";
import { parseJson, thinkingOf, usageFrom, worstCaseCost } from "../../../../packages/engine/src/fund/llm.ts";
import type { Usage } from "../../../../packages/engine/src/fund/types.ts";

/* ------------------------------------------------------------------ token */

export type RunState = {
  /** Run id. */
  r: string;
  /** Plan keys in order. */
  p: string[];
  /** Index of the next step. */
  n: number;
  /** Dollars spent so far (actual, or the worst case for a call that failed). */
  s: number;
  /** Sample run: no model calls. */
  m: boolean;
};

const TOKEN_TTL_MS = 30 * 60_000;
const devSecret = randomBytes(32).toString("hex");

/** The HMAC key: from the Anthropic key when set; a per-process secret otherwise (a sample run on a server without one). */
export function tokenSecret(apiKey: string | undefined): string {
  return createHmac("sha256", apiKey || devSecret)
    .update("falcon-office-setup-v1")
    .digest("hex");
}

export function signRun(state: RunState, secret: string, userId: string | null, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...state, u: userId, exp: now + TOKEN_TTL_MS })).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verifyRun(token: unknown, secret: string, userId: string | null, now = Date.now()): RunState | null {
  if (typeof token !== "string" || token.length > 4000) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "base64url");
  const want = createHmac("sha256", secret).update(body).digest();
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) return null;
  try {
    const x = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as RunState & { u: string | null; exp: number };
    if (x.u !== userId || typeof x.exp !== "number" || x.exp < now) return null;
    if (typeof x.r !== "string" || !Array.isArray(x.p) || !x.p.every((k) => typeof k === "string") || !Number.isInteger(x.n) || typeof x.s !== "number") return null;
    return { r: x.r, p: x.p, n: x.n, s: x.s, m: x.m === true };
  } catch {
    return null;
  }
}

/**
 * Steps already run per run id on this instance: a replayed token (an older
 * one, to run a step again with less spent on it) is refused while the
 * instance is warm. Across instances the per-member rate limits bound it.
 */
const ran = new Map<string, number>();

export function claimStep(runId: string, n: number, now = Date.now()): boolean {
  if (ran.size > 2000) for (const [k, t] of ran) if (now - t > TOKEN_TTL_MS) ran.delete(k);
  const k = `${runId}:${n}`;
  if (ran.has(k)) return false;
  ran.set(k, now);
  return true;
}

/* ------------------------------------------------------------------ cap */

/**
 * The most a call can cost: every input character a third of a token, at
 * the cache-write price (a quarter over input, in case caching applies), plus
 * the whole output budget. Above the fund's worstCaseCost on purpose.
 */
export function ceilingOf(agent: Pick<AgentSpec, "model" | "maxTokens">, inputChars: number): number {
  return worstCaseCost(agent.model, Math.ceil(inputChars * 1.25), agent.maxTokens);
}

/* ------------------------------------------------------------------ model */

export type StreamCall = {
  agent: AgentSpec;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  onThinking: (delta: string) => void;
  signal: AbortSignal;
  timeoutMs: number;
};

export type StreamAnswer = { json: unknown; thinking: string; usage: Usage; stopReason: string | null; model: string };

export type StreamModel = (c: StreamCall) => Promise<StreamAnswer>;

export function anthropicStream(apiKey: string): StreamModel {
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  return async (c) => {
    const params = {
      model: c.agent.model,
      max_tokens: c.agent.maxTokens,
      thinking: { type: "adaptive" as const, display: "summarized" as const },
      output_config: { effort: c.agent.effort, format: { type: "json_schema" as const, schema: c.schema } },
      system: c.system,
      messages: [{ role: "user" as const, content: c.user }],
    };
    const stream = client.messages.stream(params, { signal: c.signal, timeout: c.timeoutMs });
    stream.on("thinking", (delta) => c.onThinking(delta));
    const msg = await stream.finalMessage();
    const model = typeof msg.model === "string" ? msg.model : c.agent.model;
    const content = msg.content as unknown as ReadonlyArray<{ type: string; text?: string; thinking?: string }>;
    return {
      json: parseJson(content),
      thinking: thinkingOf(content),
      usage: usageFrom(model, msg.usage as Parameters<typeof usageFrom>[1]),
      stopReason: msg.stop_reason ?? null,
      model,
    };
  };
}

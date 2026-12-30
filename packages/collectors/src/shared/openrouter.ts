/**
 * Free models on OpenRouter, for the time Claude cannot be reached
 * (fallback.ts decides when that is).
 *
 * They are not Claude. The same prompt and schema go out in OpenRouter's
 * chat format, the caller's own check decides whether an answer is used, and
 * the exact model that wrote it comes back with it.
 *
 * Free, three times over: a model id must end in ":free" (assertFreeModel,
 * run again right before each request), every request carries a maximum price
 * of 0, and an answer whose reported cost is not exactly 0 is thrown away and
 * ends the use of OpenRouter for the run.
 *
 * OpenRouter's limits for free models (docs, December 2026): 20 requests a
 * minute, and 50 a UTC day, or 1000 once the account has bought 10 credits.
 * Both are kept here; the day's count is read from OpenRouter at the first
 * request.
 *
 * A second key takes over for the rest of the run when OpenRouter refuses the
 * first (401: wrong, expired or taken back; 402: no credit). Never when the
 * day's free requests are used up: OpenRouter's terms (section 7) forbid
 * getting around its limits with another account.
 *
 * Free hosts may keep what they are sent and train on it, so only text that
 * is already public may go through here. No key, prompt or answer is ever
 * part of an error or a log line.
 */

import type Anthropic from "@anthropic-ai/sdk";
import { envValue, type Env } from "./env.ts";
import type { SpendGuard } from "./spend.ts";

/**
 * Tried in this order. Chosen on 2026-12-30 from the 14 free text models:
 * these three enforce a JSON schema, hold our requests many times over, and
 * their hosts' terms allow use in a product. The first is the only one that
 * could be measured (README): the other two were too busy to answer that day.
 * OPENROUTER_FREE_MODELS replaces the list. Left out: NVIDIA's (trial terms: no production use), Google's and
 * Recursive's (no enforced schema), 1.7B and tool-only models (too weak).
 */
export const FREE_MODELS: readonly string[] = ["particle-ai/particle-1:free", "z-ai/glm-5.3:free", "prime-intellect/intellect-4:free"];
const MAX_MODELS = 4;

const BASE_URL = "https://openrouter.ai/api/v1";
const PER_MINUTE = 20;
const MINUTE_MS = 60_000;
/** Reasoning counts towards max_tokens and is free: twice Claude's limit, and at least this. */
const MIN_MAX_TOKENS = 8_000;
/** Time for an answer: a label took up to 51 seconds, an analysis up to 212. */
const timeoutMs = (maxTokens: number) => (maxTokens > MIN_MAX_TOKENS ? 300_000 : 120_000);
/** Times the list is gone through for one item, and the longest wait in between. */
const ROUNDS = 2;
const MAX_WAIT_MS = 10_000;
/** The longest a model is left alone after failing. */
const MAX_REST_MS = 60_000;

/** Throws unless `id` names one model, free of charge: no router, no "latest" alias, no paid model. */
export function assertFreeModel(id: string): void {
  if (!/^[a-z0-9][\w.-]*\/[\w.-]+:free$/i.test(id) || /^openrouter\//i.test(id)) throw new Error(`"${id}" is not a free OpenRouter model: the id must be author/model:free`);
}

/** The models to try, in order: OPENROUTER_FREE_MODELS (comma separated), else FREE_MODELS. */
export function freeModels(env: Env): string[] {
  const ids = [...new Set(envValue(env, "OPENROUTER_FREE_MODELS")?.split(",").map((s) => s.trim()).filter(Boolean) ?? FREE_MODELS)];
  ids.forEach(assertFreeModel);
  if (!ids.length || ids.length > MAX_MODELS) throw new Error(`OPENROUTER_FREE_MODELS takes 1 to ${MAX_MODELS} models`);
  return ids;
}

/** The body for a free model from a Claude request: system text, user text, schema and effort carried over; cache marks and the model are not. Pure. */
export function chatBody(model: string, p: Anthropic.MessageCreateParamsNonStreaming) {
  assertFreeModel(model);
  const text = (c: string | readonly { type: string }[] | undefined): string => (typeof c === "string" ? c : (c ?? []).map((b) => (b as { text?: string }).text ?? "").join("\n\n"));
  return {
    model,
    max_tokens: Math.max(MIN_MAX_TOKENS, 2 * p.max_tokens),
    messages: [{ role: "system", content: text(p.system) }, ...p.messages.map((m) => ({ role: m.role, content: text(m.content) }))],
    response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: p.output_config?.format?.schema } },
    reasoning: { effort: p.output_config?.effort ?? "low" },
    // Only hosts that take the schema, and only at a price of 0.
    provider: { require_parameters: true, max_price: { prompt: 0, completion: 0 } },
  };
}

export type FreeAnswer = { text: string; stopReason: "end_turn" | "max_tokens" | "refusal"; model: string; host: string | null; inputTokens: number; outputTokens: number };

export type FreeStats = { requests: number; answers: number; rejected: number; costUsd: number; byModel: Record<string, number> };

/** No free model gave an answer that could be used. The message holds model names, statuses and short codes only. */
export class NoFreeAnswer extends Error {}

type Reply = {
  model?: string;
  provider?: string;
  choices?: { message?: { content?: string | null }; finish_reason?: string | null; error?: ReplyError }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; is_byok?: boolean };
  error?: ReplyError;
};
type ReplyError = { code?: number | string; metadata?: Record<string, unknown> };

/** What one request came to: an answer, or why not, with how long to leave the model alone (0: only for this item, Infinity: for the run). */
type Outcome = { answer: FreeAnswer } | { problem: string; restMs: number } | { nextKey: true };

export type FreeModelOptions = { fetch?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void };

export class FreeModelClient {
  readonly stats: FreeStats = { requests: 0, answers: 0, rejected: 0, costUsd: 0, byModel: {} };
  /** Why OpenRouter is not used any more in this run, or null. */
  stopped: string | null = null;

  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (line: string) => void;
  private readonly keys: readonly string[];
  /** Which of the keys is in use. */
  private at = 0;
  private readonly rest = new Map<string, { until: number; failures: number }>();
  private started: number[] = [];
  private left = Infinity;
  private dayRead: Promise<void> | null = null;

  constructor(
    keys: string | readonly string[],
    private readonly models: readonly string[],
    private readonly guard: SpendGuard,
    opts: FreeModelOptions = {},
  ) {
    models.forEach(assertFreeModel);
    this.keys = typeof keys === "string" ? [keys] : keys;
    this.log = opts.log ?? (() => undefined);
    this.fetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /**
   * Asks the models in order until `problems` finds none in an answer. Throws
   * NoFreeAnswer when none is left to ask, BudgetError when the run may not
   * spend at all.
   */
  async ask(params: Anthropic.MessageCreateParamsNonStreaming, problems: (a: FreeAnswer) => string[]): Promise<FreeAnswer> {
    const notes = new Map<string, string>();
    // Not asked again for this item: its answer failed, or it will not take the request.
    const done = new Set<string>();
    for (let round = 1; round <= ROUNDS; round++) {
      for (const model of this.models) {
        if (done.has(model) || this.restMs(model) > 0) continue;
        let got: Outcome;
        do {
          await this.turn();
          if (this.stopped) throw new NoFreeAnswer(this.stopped);
          got = await this.request(model, params);
        } while ("nextKey" in got);
        if ("problem" in got) {
          notes.set(model, got.problem);
          if (got.restMs) this.tire(model, got.restMs);
          else done.add(model);
          if (this.stopped) throw new NoFreeAnswer(this.stopped);
          continue;
        }
        this.rest.delete(model);
        if (!problems(got.answer).length) {
          this.stats.byModel[model] = (this.stats.byModel[model] ?? 0) + 1;
          return got.answer;
        }
        this.stats.rejected++;
        done.add(model);
        notes.set(model, "answer failed validation");
      }
      const waits = this.models.filter((m) => !done.has(m)).map((m) => this.restMs(m));
      const wait = Math.min(...waits);
      if (round === ROUNDS || !(wait <= MAX_WAIT_MS)) break;
      await this.sleep(wait);
    }
    if (this.models.every((m) => this.restMs(m) === Infinity)) this.stop("none of the free models can be used any more");
    throw new NoFreeAnswer(this.models.map((m) => `${m}: ${notes.get(m) ?? "failed before, not asked again yet"}`).join("; "));
  }

  private restMs(model: string): number {
    return Math.max(0, (this.rest.get(model)?.until ?? 0) - this.now());
  }

  /** Leaves a model alone for a while, longer after each failure in a row. */
  private tire(model: string, restMs: number): void {
    // Requests sent side by side fail together: that is one failure.
    if (restMs !== Infinity && this.restMs(model) > 0) return;
    const failures = (this.rest.get(model)?.failures ?? 0) + 1;
    const ms = restMs === Infinity ? Infinity : Math.min(MAX_REST_MS, restMs * 2 ** (failures - 1));
    this.rest.set(model, { until: this.now() + ms, failures });
  }

  /** Waits for a place within the limits of the minute and the day. */
  private async turn(): Promise<void> {
    // Read again when the key was refused and the next one took over.
    do await (this.dayRead ??= this.readDay(this.at));
    while (!this.dayRead && !this.stopped);
    for (;;) {
      if (this.left <= 0) this.stop("today's free requests at OpenRouter are used up (the count starts again at 00:00 UTC)");
      if (this.stopped) return;
      this.started = this.started.filter((t) => this.now() - t < MINUTE_MS);
      if (this.started.length < PER_MINUTE) break;
      await this.sleep(this.started[0]! + MINUTE_MS - this.now());
    }
    this.started.push(this.now());
    this.left--;
  }

  /** The free requests left today, as OpenRouter counts them. Unknown when it does not say: its 429 then ends the day. */
  private async readDay(at: number): Promise<void> {
    try {
      const res = await this.fetch(`${BASE_URL}/key`, { headers: { authorization: `Bearer ${this.keys[at]!}` }, signal: AbortSignal.timeout(20_000) });
      if (res.status === 401) return void this.keyRefused(at, "OpenRouter refused the key (HTTP 401)");
      const day = ((await res.json()) as { data?: { free_model_daily_requests?: { remaining?: unknown } } }).data?.free_model_daily_requests;
      if (typeof day?.remaining === "number" && at === this.at) this.left = day.remaining;
    } catch {
      // Not known; the requests themselves will tell.
    }
  }

  private stop(why: string): void {
    this.stopped ??= why;
  }

  /** Goes on with the next key, or ends the use of OpenRouter when there is none. True when another key is in use now. */
  private keyRefused(at: number, why: string): boolean {
    // Requests sent side by side are refused together: only the first of them changes the key.
    if (at !== this.at) return true;
    if (at + 1 >= this.keys.length) {
      this.stop(why);
      return false;
    }
    this.at++;
    this.left = Infinity;
    this.dayRead = null;
    this.log(`${why}; key ${this.at + 1} of ${this.keys.length} from here on`);
    return true;
  }

  private async request(model: string, params: Anthropic.MessageCreateParamsNonStreaming): Promise<Outcome> {
    const body = chatBody(model, params);
    const at = this.at;
    // Free, and still through the guard: a run that may not spend makes no request.
    this.guard.reserve(0, "a free model's answer");
    this.stats.requests++;
    let res: Response;
    let reply: Reply;
    try {
      res = await this.fetch(`${BASE_URL}/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${this.keys[at]!}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs(body.max_tokens)) });
    } catch (err) {
      this.left++;
      return { problem: (err as Error).name === "TimeoutError" ? "timed out" : "unreachable", restMs: 5_000 };
    }
    try {
      reply = (await res.json()) as Reply;
    } catch {
      // Cut off halfway, or not JSON: nothing of it is used.
      if (!res.ok) this.left++;
      return { problem: res.ok ? "the answer broke off" : `HTTP ${res.status}`, restMs: 5_000 };
    }
    const choice = reply.choices?.[0];
    const error = reply.error ?? choice?.error;
    if (!res.ok || error) return this.refused(res, error, at);

    const cost = reply.usage?.cost;
    if (cost !== 0 || reply.usage?.is_byok) {
      if (typeof cost === "number" && cost > 0) {
        this.guard.release(-cost);
        this.stats.costUsd += cost;
      }
      this.stop(`OpenRouter did not report a cost of 0 for ${model} (${typeof cost === "number" ? `$${cost}` : "no cost given"}${reply.usage?.is_byok ? ", billed to an own provider key" : ""})`);
      return { problem: "not free", restMs: Infinity };
    }
    this.stats.answers++;
    // OpenRouter names the model that answered; some replies add its release date.
    const answered = (reply.model ?? "").replace(/-\d{8}(?=:free$)/, "");
    if (answered !== model) return { problem: "another model answered", restMs: Infinity };
    const finish = choice?.finish_reason;
    const text = choice?.message?.content;
    if (typeof text !== "string" || !text || !["stop", "length", "content_filter"].includes(finish ?? "")) return { problem: "no complete answer", restMs: 0 };
    return {
      answer: {
        text,
        stopReason: finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : "end_turn",
        model,
        host: reply.provider ?? null,
        inputTokens: reply.usage?.prompt_tokens ?? 0,
        outputTokens: reply.usage?.completion_tokens ?? 0,
      },
    };
  }

  /** A refusal: the end for the run (key, credit, the day's limit), for this model, or only for now. */
  private refused(res: Response, error: ReplyError | undefined, at: number): Outcome {
    // Refused requests are not in OpenRouter's count of the day.
    if (at === this.at) this.left++;
    const status = res.ok ? Number(error?.code) || 0 : res.status;
    const code = [error?.metadata?.provider_error_code, error?.metadata?.error_type].find((c) => typeof c === "string" && /^[a-z_]{1,40}$/.test(c));
    const problem = `HTTP ${status}${code ? ` (${code as string})` : ""}`;
    if (status === 401 && this.keyRefused(at, "OpenRouter refused the key (HTTP 401)")) return { nextKey: true };
    if (status === 402 && this.keyRefused(at, "OpenRouter refused the account: no credit left (HTTP 402)")) return { nextKey: true };
    if (status === 404) return { problem: `${problem}, not offered`, restMs: Infinity };
    if (status === 429) {
      // Only OpenRouter's own limits say when they reset: within a minute, or at the end of the day.
      const reset = Number(res.headers.get("x-ratelimit-reset"));
      if (reset > this.now() + 2 * MINUTE_MS) this.stop("today's free requests at OpenRouter are used up (the count starts again at 00:00 UTC)");
      const after = Number(res.headers.get("retry-after")) * 1000;
      return { problem, restMs: Math.max(5_000, after || 0, reset ? reset - this.now() : 0) };
    }
    return { problem, restMs: status === 408 || status >= 500 ? 5_000 : 0 };
  }
}

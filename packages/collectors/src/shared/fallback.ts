/**
 * Claude first, a free OpenRouter model when Claude cannot be had.
 *
 * It falls back when Anthropic is unreachable or answers 5xx, or still 429
 * after withinBudget's retries, and when the account is refused (401, 402,
 * 403, or the 400 about the credit balance). It does not for a request that
 * is wrong in itself, for a refusal or an answer that fails validation (those
 * are answers), or when the run's budget is used up.
 *
 * After SWITCH_AFTER failures in a row the rest of the run goes straight to
 * the free models, and Claude gets one try every TRY_CLAUDE_MS; the first
 * that works switches back.
 */

import Anthropic from "@anthropic-ai/sdk";
import { envValue, type Env } from "./env.ts";
import { FreeModelClient, NoFreeAnswer, freeModels, type FreeModelOptions } from "./openrouter.ts";
import type { SpendGuard } from "./spend.ts";

export const SWITCH_AFTER = 3;
export const TRY_CLAUDE_MS = 120_000;

/** Neither service answered. `stop` says why no later item of the run can be answered either, or is null. */
export class NoServiceError extends Error {
  constructor(
    message: string,
    readonly stop: string | null,
  ) {
    super(message);
    this.name = "NoServiceError";
  }
}

/** Why Claude cannot be had, in words fit for a log; null when the error is not about that. Pure. */
export function claudeUnavailable(err: unknown): string | null {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === "number") {
    if (status === 400) return /credit balance|billing/i.test((err as Error).message) ? "HTTP 400, credit balance too low" : null;
    if (status === 429) return "HTTP 429, rate limited";
    if (status === 401 || status === 403) return `HTTP ${status}, key refused`;
    if (status === 402) return "HTTP 402, no credit";
    return status >= 500 ? `HTTP ${status}` : null;
  }
  if (err instanceof Anthropic.APIConnectionError) return "unreachable";
  // A connection that broke while the answer was read comes as fetch's own error.
  return err instanceof TypeError && /terminated|fetch failed/.test(err.message) ? "connection broke" : null;
}

export class ClaudeOrFree {
  private failures = 0;
  private why = "";
  private tryClaudeAt = 0;

  constructor(
    readonly free: FreeModelClient,
    private readonly log: (line: string) => void = () => undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** For a step only Claude may do: `claude`, or NoServiceError at once while Claude is away. */
  claudeOnly<T>(claude: (retries?: number) => Promise<T>): Promise<T> {
    return this.run(claude, () => Promise.reject(new NoFreeAnswer("not asked, this step is for Claude alone")));
  }

  /** `claude` gets how often it may retry (undefined: as usual). */
  async run<T>(claude: (retries?: number) => Promise<T>, free: () => Promise<T>): Promise<T> {
    const away = this.failures >= SWITCH_AFTER;
    if (!away || this.now() >= this.tryClaudeAt) {
      // Moved on first, so workers side by side do not all try.
      if (away) this.tryClaudeAt = this.now() + TRY_CLAUDE_MS;
      try {
        const value = await claude(away ? 0 : undefined);
        if (this.failures >= SWITCH_AFTER) this.log("Claude answers again; back to Claude");
        this.failures = 0;
        return value;
      } catch (err) {
        const why = claudeUnavailable(err);
        if (!why) {
          // An HTTP answer about the request itself: Anthropic is there.
          if (typeof (err as { status?: unknown } | null)?.status === "number") this.failures = 0;
          throw err;
        }
        this.why = why;
        if (++this.failures === SWITCH_AFTER) {
          this.tryClaudeAt = this.now() + TRY_CLAUDE_MS;
          this.log(`Claude failed ${SWITCH_AFTER} times in a row (Anthropic: ${why}); free models from here on, Claude tried again every ${TRY_CLAUDE_MS / 60_000} minutes`);
        }
      }
    }
    try {
      return await free();
    } catch (err) {
      if (!(err instanceof NoFreeAnswer)) throw err;
      const message = `no answer from either service (Anthropic: ${this.why}; OpenRouter: ${err.message})`;
      throw new NoServiceError(message, this.failures >= SWITCH_AFTER && this.free.stopped ? message : null);
    }
  }
}

/** The fallback of a run, or null without OPENROUTER_API_KEY (or _2, the key for when the first is refused). */
export function claudeOrFree(env: Env, guard: SpendGuard, log?: (line: string) => void, opts?: FreeModelOptions): ClaudeOrFree | null {
  const keys = [...new Set([envValue(env, "OPENROUTER_API_KEY"), envValue(env, "OPENROUTER_API_KEY_2")])].filter((k): k is string => Boolean(k));
  return keys.length ? new ClaudeOrFree(new FreeModelClient(keys, freeModels(env), guard, { log, ...opts }), log, opts?.now) : null;
}

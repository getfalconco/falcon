/**
 * Anthropic calls that cannot pass a run's budget.
 *
 * Every request reserves the most it can cost before it is sent: its input
 * (one token per two bytes, about twice what English text takes) at the
 * uncached price and max_tokens of output. When the answer comes back the
 * part it did not use is given back, so the guard ends up holding the real
 * price. A request the API refused (an HTTP error) costs nothing and is given
 * back whole; one whose connection dropped may have been billed, so its
 * reservation stays.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { SpendGuard } from "./spend.ts";

/** US dollars per million tokens. */
export type TokenPrice = { input: number; output: number; cacheWrite: number };

type Request = { system?: unknown; messages: unknown; max_tokens: number; output_config?: unknown };

/** The most one request can cost. Pure. */
export function worstCaseUsd(params: Request, price: TokenPrice): number {
  const bytes = Buffer.byteLength(JSON.stringify([params.system ?? "", params.messages, params.output_config ?? ""]));
  return ((bytes / 2) * Math.max(price.input, price.cacheWrite) + params.max_tokens * price.output) / 1e6;
}

/** A client that never retries by itself: a retry it hides would not be in the budget. */
export function anthropicClient(apiKey: string, timeoutMs = 300_000): Anthropic {
  return new Anthropic({ apiKey, maxRetries: 0, timeout: timeoutMs });
}

const RETRIES = 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One paid request inside the budget. Throws BudgetError before sending when
 * the worst case does not fit. Rate limits and server errors get `retries`
 * more tries, each reserved again.
 */
export async function withinBudget<T>(guard: SpendGuard, what: string, worstUsd: number, call: () => Promise<{ value: T; costUsd: number }>, waitMs = 1_000, retries = RETRIES): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    guard.reserve(worstUsd, what);
    try {
      const { value, costUsd } = await call();
      // A cost above the reservation (it should not happen) makes this negative, which charges the rest.
      guard.release(worstUsd - costUsd);
      return value;
    } catch (err) {
      const status = (err as { status?: unknown } | null)?.status;
      if (typeof status !== "number") throw err;
      guard.release(worstUsd);
      if ((status !== 429 && status < 500) || attempt >= retries) throw err;
      await sleep(waitMs * 2 ** attempt);
    }
  }
}

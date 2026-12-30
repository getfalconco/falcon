/**
 * The one paid call, and the only place that can make one.
 *
 * `openAi` is the only way to a client: it asks `whyNoCall` first, so a test, the website, a preview or a build can never
 * have one. Every attempt reserves the most it can cost, first in the run's budget and then in the month's, and is not
 * sent when either is too small. What it did not use is given back. One whose connection dropped may have been billed:
 * its reservation stays.
 */

import { anthropicClient, SpendGuard, worstCaseUsd } from "@falcon/collectors";
import { hashOfRequest, type Request } from "./request.ts";
import { whyNoCall, type Price } from "./settings.ts";

export type Tokens = { input: number; cacheWrite: number; cacheRead: number; output: number };
export type Reply = { text: string; stop: string; model: string; tokens: Tokens };
export type Ask = (r: Request) => Promise<Reply>;

export const costOf = (t: Tokens, p: Price): number => (t.input * p.input + t.cacheWrite * p.cacheWrite + t.cacheRead * p.cacheRead + t.output * p.output) / 1e6;
export const worstOf = (r: Request, p: Price): number => worstCaseUsd(r, p);

/** Bytes for one token of such a text, mostly numbers and English in JSON: a guess that the trial replaces by a count. */
const BYTES_A_TOKEN = 3;
/** Thinking and the answer together. As much a guess. */
const USUAL_OUTPUT = 3_000;
/** What one call will about cost. `cached`: its input is in the cache from a moment before; `writes`: it is put there. */
export function usualOf(r: Request, p: Price, kind: "plain" | "writes" | "cached" = "plain"): number {
  const input = Buffer.byteLength(JSON.stringify([r.system, r.messages, r.output_config])) / BYTES_A_TOKEN;
  return (input * { plain: p.input, writes: p.cacheWrite, cached: p.cacheRead }[kind] + USUAL_OUTPUT * p.output) / 1e6;
}

/** Throws, without a client, wherever the AI may not be called. */
export function openAi(env: Readonly<Record<string, string | undefined>>): Ask {
  // The process is asked as well: settings that are handed in cannot hide where this runs.
  const why = whyNoCall(process.env) ?? whyNoCall(env);
  if (why) throw new Error(why);
  const key = env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set");
  const client = anthropicClient(key, 600_000);
  return async (r) => {
    const m = await client.messages.stream(r as Parameters<typeof client.messages.stream>[0]).finalMessage();
    const u = m.usage;
    return {
      text: m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""),
      stop: m.stop_reason ?? "",
      model: m.model,
      tokens: { input: u.input_tokens, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens },
    };
  };
}

/** The month's money. `reserve` throws when the month cannot pay for it; `settle` says what it came to. */
export type Ledger = { reserve: (usd: number, what: string) => Promise<string>; settle: (id: string, usd: number) => Promise<void> };
export type Paid = { reply: Reply; costUsd: number } | { failed: string; /** What it may have cost at most. */ costUsd: number };

const TRIES = 3;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One question, asked of one model. Tries again only what the service itself could not answer, and never asks another model. */
export async function pay(ask: Ask, r: Request, price: Price, run: SpendGuard, month: Ledger, what: string, pauseMs = 2_000): Promise<Paid> {
  const worst = worstOf(r, price);
  let lost = 0;
  for (let attempt = 1; ; attempt++) {
    run.reserve(worst, what);
    let id: string;
    try {
      id = await month.reserve(worst, `${what} ${hashOfRequest(r).slice(0, 12)}`);
    } catch (err) {
      run.release(worst);
      throw err;
    }
    let reply: Reply;
    try {
      reply = await ask(r);
    } catch (err) {
      const status = (err as { status?: unknown } | null)?.status;
      if (typeof status !== "number") {
        lost += worst;
        return { failed: "the connection dropped", costUsd: lost };
      }
      // The service refused it, so nothing was billed.
      run.release(worst);
      await month.settle(id, 0);
      if (status !== 429 && status < 500) throw new Error(`the AI service refused the request (${status})`);
      if (attempt === TRIES) return { failed: `the AI service did not answer (${status})`, costUsd: lost };
      await wait(pauseMs * 2 ** attempt);
      continue;
    }
    const costUsd = costOf(reply.tokens, price);
    run.release(worst - costUsd);
    // An answer that is paid for is never lost over the bookkeeping: then the month keeps the whole reservation.
    await month.settle(id, costUsd).catch(() => undefined);
    return { reply, costUsd: costUsd + lost };
  }
}

/** Why an answer cannot be used, whatever it says. Null: it can be read. */
export const notWhole = (r: Reply, asked: string): string | null =>
  r.model !== asked && !r.model.startsWith(`${asked}-`) ? "another model answered" : r.stop === "end_turn" ? null : ({ refusal: "the AI declined", max_tokens: "the answer was cut off", schema_enforcement_failed: "not the asked shape" }[r.stop] ?? `stopped: ${r.stop}`);

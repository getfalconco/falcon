/**
 * The office's switches, limits and cost estimates. Every job is priced
 * before it starts (the fund's price list and estimate.ts), and the queue
 * refuses it, logged, when the member's daily count or the layer's daily cap
 * would be passed (office_job_enqueue does the check in one transaction).
 * Pure.
 *
 * Env (all optional; nothing paid runs on a schedule unless switched on):
 *   OFFICE_SCHEDULES=1           scheduled company and user layer work (morning, alerts, twin rounds)
 *   OFFICE_TWIN=1                Twin decision rounds
 *   OFFICE_REQUESTED_DISABLED=1  stop member-started jobs (office_run)
 *   OFFICE_CAP_COMPANY_USD       daily cap, shared work        (default 10)
 *   OFFICE_CAP_USER_USD          daily cap, per-member work    (default 10)
 *   OFFICE_CAP_REQUESTED_USD     daily cap, member-started     (default 20)
 *   OFFICE_LIMIT_EARLY           member-started jobs a day, early access (default 3)
 *   OFFICE_LIMIT_PAID            ... paid plan (default 20)
 *   OFFICE_LIMIT_ADMIN           ... admins (default 50)
 */

import { analystRunCost, type TokenFit } from "../fund/estimate.ts";
import { costOf } from "../fund/llm.ts";
import { MODEL_HAIKU, MODEL_OPUS, MODEL_SONNET } from "../fund/roster.ts";
import type { JobLayer, Queue } from "./types.ts";

/* ------------------------------------------------------------------ config */

export type MemberPlan = "early" | "paid" | "admin";

export type OfficeConfig = {
  schedulesOn: boolean;
  twinOn: boolean;
  requestedOn: boolean;
  /** Dollars per New York day, per budget layer. */
  capsUsd: Record<JobLayer, number>;
  /** Member-started jobs per New York day, per plan. */
  memberLimits: Record<MemberPlan, number>;
  /** Jobs of a queue being stepped at once. */
  concurrency: Record<Queue, number>;
};

export const DEFAULT_CAPS_USD: Record<JobLayer, number> = { company: 10, user: 10, requested: 20 };
export const DEFAULT_MEMBER_LIMITS: Record<MemberPlan, number> = { early: 3, paid: 20, admin: 50 };
export const DEFAULT_CONCURRENCY: Record<Queue, number> = { data: 1, research: 2, quant: 2, macro: 1, risk: 4, thesis: 4, twin: 2, morning: 4, alert: 2, compliance: 4 };

const flag = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";
const amount = (v: string | undefined, d: number) => {
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

/** The office's settings from the environment. Pure. */
export function officeConfig(env: Record<string, string | undefined> = process.env): OfficeConfig {
  return {
    schedulesOn: flag(env.OFFICE_SCHEDULES),
    twinOn: flag(env.OFFICE_TWIN),
    requestedOn: !flag(env.OFFICE_REQUESTED_DISABLED),
    capsUsd: {
      company: amount(env.OFFICE_CAP_COMPANY_USD, DEFAULT_CAPS_USD.company),
      user: amount(env.OFFICE_CAP_USER_USD, DEFAULT_CAPS_USD.user),
      requested: amount(env.OFFICE_CAP_REQUESTED_USD, DEFAULT_CAPS_USD.requested),
    },
    memberLimits: {
      early: Math.floor(amount(env.OFFICE_LIMIT_EARLY, DEFAULT_MEMBER_LIMITS.early)),
      paid: Math.floor(amount(env.OFFICE_LIMIT_PAID, DEFAULT_MEMBER_LIMITS.paid)),
      admin: Math.floor(amount(env.OFFICE_LIMIT_ADMIN, DEFAULT_MEMBER_LIMITS.admin)),
    },
    concurrency: { ...DEFAULT_CONCURRENCY },
  };
}

/** A member's plan: admins first; no billing exists yet, so everyone else is early access unless `paid`. Pure. */
export function memberPlan(m: { admin?: boolean; paid?: boolean }): MemberPlan {
  return m.admin ? "admin" : m.paid ? "paid" : "early";
}

/* ------------------------------------------------------------------ estimates */

/** Which model each queue's agent runs on (spec section 4). Morning notes are Falcon's voice, priced on Sonnet. */
export const QUEUE_MODEL: Record<Queue, string> = {
  data: MODEL_HAIKU,
  research: MODEL_OPUS,
  quant: MODEL_SONNET,
  macro: MODEL_SONNET,
  risk: MODEL_HAIKU,
  thesis: MODEL_HAIKU,
  twin: MODEL_SONNET,
  morning: MODEL_SONNET,
  alert: MODEL_HAIKU,
  compliance: MODEL_SONNET,
};

/** Tokens per call before office_runs measures them (input billed as cache writes, as estimate.ts does). Rough on purpose, above the fund's measured runs. */
export const QUEUE_TOKENS: Record<Exclude<Queue, "research">, { input: number; output: number }> = {
  data: { input: 20_000, output: 2_000 },
  quant: { input: 10_000, output: 3_000 },
  macro: { input: 12_000, output: 3_000 },
  risk: { input: 6_000, output: 1_000 },
  thesis: { input: 4_000, output: 800 },
  twin: { input: 12_000, output: 3_000 },
  morning: { input: 8_000, output: 1_500 },
  alert: { input: 4_000, output: 800 },
  compliance: { input: 6_000, output: 1_200 },
};

/** An analyst reading a stock's material, before measured runs: about the fund's sector analyst on a light day. */
export const RESEARCH_FIT: TokenFit = { base: 14_000, perStory: 700, out: 4_000, attempts: 1.3, samples: 0 };

/** Every estimate carries this margin (retries, longer filings). */
export const ESTIMATE_MARGIN = 1.25;

export type EstimateOptions = {
  /** Stories or documents the analyst reads (research). */
  stories?: number;
  /** Add what the job sets off: a research job's Quant test and both Compliance reviews. */
  withFollowUps?: boolean;
};

/** One call of a queue's agent, in dollars. Pure. */
export function queueCallUsd(queue: Queue, o: EstimateOptions = {}): number {
  if (queue === "research") return analystRunCost(RESEARCH_FIT, Math.min(25, Math.max(0, o.stories ?? 8)), QUEUE_MODEL.research);
  const t = QUEUE_TOKENS[queue];
  return costOf(QUEUE_MODEL[queue], { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: t.input, outputTokens: t.output, thinkingTokens: 0 });
}

/** Queues whose documents Compliance clears by code alone (handlers/compliance.ts officeCodeCompliance): no Sonnet review in their estimate. */
export const CODE_REVIEWED_QUEUES: readonly Queue[] = ["morning", "thesis", "alert"];

/**
 * A job's estimated cost, with margin. A research job with follow-ups adds
 * the Quant test and a Compliance review for each document (spec flow D:
 * research, then Quant, then Compliance). Pure.
 */
export function estimateJobUsd(queue: Queue, o: EstimateOptions = {}): number {
  let usd = queueCallUsd(queue, o);
  if (queue !== "compliance" && !CODE_REVIEWED_QUEUES.includes(queue)) usd += queueCallUsd("compliance");
  if (o.withFollowUps && queue === "research") usd += queueCallUsd("quant") + queueCallUsd("compliance");
  return Math.round(usd * ESTIMATE_MARGIN * 1e6) / 1e6;
}

/** The Twin's build round: one Opus call over the candidates (about 180 stocks and 30 funds with their figures) and up to 20 trade documents, each with a Sonnet review. */
export const TWIN_BUILD_TOKENS = { input: 30_000, output: 12_000, documents: 20 } as const;

/** The models Falcon Duo's settings pick (duo-config.ts agents, switches.compliance); the defaults price as before. */
export type TwinPricing = { buildModel?: string; buildMaxTokens?: number; decisionModel?: string; complianceModel?: string; complianceByModel?: boolean };

/** Falcon Duo's settings as the estimates read them. Pure. */
export function twinPricing(c: { agents: Record<"build" | "decision" | "compliance", { model: string; maxTokens: number }>; switches: { compliance: "model" | "code" } }): TwinPricing {
  return { buildModel: c.agents.build.model, buildMaxTokens: c.agents.build.maxTokens, decisionModel: c.agents.decision.model, complianceModel: c.agents.compliance.model, complianceByModel: c.switches.compliance === "model" };
}

const callUsd = (model: string, t: { input: number; output: number }) => costOf(model, { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: t.input, outputTokens: t.output, thinkingTokens: 0 });

/** One Compliance review of a Twin trade document, on the settings' model (none when its compliance is code only). Pure. */
function twinReviewUsd(p: TwinPricing): number {
  if (p.complianceByModel === false) return 0;
  return p.complianceModel ? callUsd(p.complianceModel, QUEUE_TOKENS.compliance) : queueCallUsd("compliance");
}

/** The build round's estimate, with margin; `p` prices the settings' models (the output at most the build's token ceiling). Pure. */
export function estimateTwinBuildUsd(p: TwinPricing = {}): number {
  const call = callUsd(p.buildModel ?? MODEL_OPUS, { input: TWIN_BUILD_TOKENS.input, output: Math.min(TWIN_BUILD_TOKENS.output, p.buildMaxTokens ?? TWIN_BUILD_TOKENS.output) });
  return Math.round((call + TWIN_BUILD_TOKENS.documents * twinReviewUsd(p)) * ESTIMATE_MARGIN * 1e6) / 1e6;
}

/** A decision round's estimate (the twin queue's job), with margin: estimateJobUsd("twin") with the settings' models. Pure. */
export function estimateTwinRoundUsd(p: TwinPricing = {}): number {
  const call = p.decisionModel ? callUsd(p.decisionModel, QUEUE_TOKENS.twin) : queueCallUsd("twin");
  return Math.round((call + twinReviewUsd(p)) * ESTIMATE_MARGIN * 1e6) / 1e6;
}

/* ------------------------------------------------------------------ retries */

/** Seconds before retry n (1 or 2): 30 s, then 2 min. Pure. */
export function retryDelaySeconds(attempt: number): number {
  return 30 * 4 ** Math.max(0, Math.min(4, attempt - 1));
}

/**
 * Whether an error means the model account has no credit (Anthropic 400
 * "credit balance is too low", 402, billing). Such a job is recorded as
 * failed_no_credit and never retried. Pure.
 */
export function isNoCreditError(err: unknown): boolean {
  const e = err as { status?: number; message?: string; error?: { error?: { message?: string; type?: string } } } | null;
  if (!e) return false;
  if (e.status === 402) return true;
  const text = `${e.message ?? ""} ${e.error?.error?.message ?? ""} ${e.error?.error?.type ?? ""}`.toLowerCase();
  return /credit balance|insufficient credit|billing|payment required|out of credits/.test(text);
}

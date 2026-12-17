/**
 * Falcon Fund records. Every record is stored as-is (JSON) by both stores
 * (store.ts: Postgres tables of migration 20261222_falcon_fund.sql, or the
 * local file store) and read by the website. Pure types, shared with
 * apps/web.
 */

import type { DepartmentId, Effort } from "./roster.ts";

export type SlotId = "0800" | "0830" | "0900" | "0915" | "0930" | "1600" | "weekly";

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Output tokens spent thinking (part of outputTokens), when the API reports it. */
  thinkingTokens: number;
  costUsd: number;
};

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0, costUsd: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    thinkingTokens: a.thinkingTokens + b.thinkingTokens,
    costUsd: a.costUsd + b.costUsd,
  };
}

export type Trigger =
  | { kind: "schedule"; slot: SlotId }
  | { kind: "wake"; wakeId: string; storyIds: string[] }
  | { kind: "manual"; note: string };

/** One piece of data an agent was given, with the time it became available. */
export type InputRef = {
  kind: "story" | "prices" | "quote" | "doc" | "calendar" | "macro" | "portfolio" | "limits" | "test";
  id: string;
  label: string;
  /** When this data existed (published, classified, bar date close, quote time, doc time). */
  asOf: string;
};

export type RunStatus = "running" | "ok" | "failed" | "skipped";

/** One agent run: a model call (or a code-only step when the model was skipped) with everything it saw and said. */
export type AgentRun = {
  id: string;
  agentId: string;
  department: DepartmentId;
  /** New York trading day. */
  day: string;
  trigger: Trigger;
  startedAt: string;
  finishedAt: string | null;
  status: RunStatus;
  model: string | null;
  effort: Effort | null;
  promptVersion: string;
  usage: Usage;
  /** The thinking summary the API returned (empty when none). */
  thinking: string;
  /** The agent's own notes on its reasoning (its `reasoning` field), facts rendered. */
  reasoning: string;
  inputs: InputRef[];
  outputs: string[];
  error: string | null;
  /** True when the model was mocked (--dry-run). */
  dryRun: boolean;
  /** Why the run was skipped or what code changed in its answer (clamps, drops). */
  notes: string[];
  /** What the code checks found in this run (compliance.ts), before the Compliance agent reads them. */
  issues: ComplianceIssue[];
  /** Model calls made (2 when the answer was sent back once to fix a rule break). */
  attempts: number;
  /** The agent's whole answer as the page shows it (copy cleaned, facts rendered). */
  answer?: unknown;
  /** Why a skipped run made no model call: "daily_cap" when the call would have passed the day's spend cap. Absent before 2026-12-17 evening. */
  skipReason?: "daily_cap";
};

export type ComplianceIssue = {
  rule: "look_ahead" | "unknown_source" | "unknown_fact" | "unsourced_number" | "copy" | "limit" | "data" | "shape";
  severity: "halt" | "flag";
  subject: string;
  detail: string;
};

export type MessageKind = "handoff" | "note" | "alert" | "decision" | "question";

export type FundMessage = {
  id: string;
  at: string;
  day: string;
  runId: string | null;
  from: string;
  /** An agent id, a department id, or "all". */
  to: string;
  kind: MessageKind;
  subject: string;
  body: string;
  refs: string[];
};

/** A number given to an agent by code, cited in its text as {F3}. */
export type Fact = {
  id: string;
  label: string;
  value: number | string;
  unit: "usd" | "pct" | "ret" | "pp" | "count" | "x" | "bps" | "shares" | "text" | "date" | "level";
  source: string;
  asOf: string;
};

export type SourceRef = {
  kind: "story" | "prices" | "quote" | "macro" | "calendar" | "doc" | "test";
  id: string;
  label: string;
  url?: string;
  asOf: string;
};

export type DocKind =
  | "data_pack"
  | "macro_view"
  | "idea"
  | "quant_report"
  | "proposal"
  | "risk_review"
  | "compliance_record"
  | "execution"
  | "daily_report"
  | "committee_minutes"
  | "letter"
  | "wake_triage";

export type FundDoc = {
  id: string;
  kind: DocKind;
  agentId: string;
  runId: string | null;
  at: string;
  day: string;
  title: string;
  /** Plain text, facts rendered. */
  summary: string;
  body: Record<string, unknown>;
  facts: Fact[];
  sources: SourceRef[];
  /** Lineage: the documents this one was built on. */
  parents: string[];
  status?: string;
};

export type Side = "buy" | "sell" | "short" | "cover";

export type Trade = {
  id: string;
  at: string;
  day: string;
  ticker: string;
  side: Side;
  shares: number;
  quotePrice: number;
  quoteAt: string;
  quoteSource: string;
  bid: number | null;
  ask: number | null;
  fillPrice: number;
  /** Fill price against the quote, in basis points (cost to the fund, >= 0). */
  slippageBps: number;
  commission: number;
  /** shares x fill price. */
  notional: number;
  orderType: "market";
  proposalId: string;
  executionDocId: string;
};

export type PricePoint = { price: number; at: string; source: string };

export type NavPoint = {
  day: string;
  at: string;
  nav: number;
  cash: number;
  longValue: number;
  shortValue: number;
  grossExposure: number;
  netExposure: number;
  /** S&P 500 (SPY) close or quote used. */
  spy: number;
  spyAt: string;
  fundReturn: number;
  spyReturn: number;
  dayReturn: number | null;
  spyDayReturn: number | null;
  prices: Record<string, PricePoint>;
  /** "close" for the 16:00 valuation, "inception" for the first point. */
  kind: "close" | "inception";
};

export type Wake = {
  id: string;
  at: string;
  day: string;
  storyIds: string[];
  heldStoryIds: string[];
  routedTo: string[];
  status: "done" | "queued" | "skipped";
  reason: string;
  runIds: string[];
  simulated: boolean;
  /** The sector analysts the stories were routed to (agent ids, by each story's sector). Absent before the Research split. */
  analysts?: string[];
  /** Stories in sectors whose analyst starts later: recorded, not read (by sector, tickers). */
  notCovered?: { sector: string; tickers: string[] }[];
};

export type SlotRecord = {
  id: string;
  day: string;
  slot: SlotId;
  status: "running" | "done" | "failed" | "skipped";
  startedAt: string;
  finishedAt: string | null;
  runIds: string[];
  note: string;
  /** Minutes after the slot's scheduled time it started (0 on time). */
  lateMinutes: number;
  /** Started by hand (CLI `day` or `run --slot`), not by the schedule. Absent on records before 2026-12-17 evening. */
  manual?: boolean;
  /** Sector analysts who did not run in this slot, and why ("no input today"). */
  skippedAgents?: { agentId: string; reason: string }[];
  /** Story tickers no analyst covers (no known sector). */
  uncovered?: string[];
  /** Stories and held names in sectors whose analyst starts later (by sector). */
  notCovered?: { sector: string; tickers: string[] }[];
};

export type Limits = {
  /** Largest position, share of NAV (absolute). */
  maxPositionPct: number;
  /** Long plus short market value, share of NAV. */
  maxGrossPct: number;
  /** Short market value, share of NAV. */
  maxShortPct: number;
  /** One sector's absolute exposure, share of NAV. */
  maxSectorPct: number;
  maxNames: number;
  minCashPct: number;
  /** Fund down this much since the prior close: no new risk today. */
  dailyLossLimitPct: number;
  /** No stock under this price. */
  minPrice: number;
  /** Position at most this share of the stock's 20-day average dollar volume. */
  maxAdvPct: number;
  /** Largest single loss under the stress test, share of NAV. */
  maxStressLossPct: number;
  setAt: string;
  setBy: string;
};

export type FundState = {
  /** Classified-at time of the newest High story a wake has read. */
  lastWakeCursor: string | null;
  inceptionDay: string | null;
  inceptionAt: string | null;
  /** Paper capital at inception, US dollars. */
  capital: number | null;
  /** SPY price at inception (the benchmark's starting point). */
  inceptionSpy: number | null;
  inceptionSpyAt: string | null;
  /** The limits in force (set by the Investment Committee; DEFAULT_LIMITS before its first meeting). */
  limits: Limits | null;
};

export const EMPTY_STATE: FundState = { lastWakeCursor: null, inceptionDay: null, inceptionAt: null, capital: null, inceptionSpy: null, inceptionSpyAt: null, limits: null };

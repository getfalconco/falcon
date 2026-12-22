/**
 * Kestrel operations panel: the records it reads. Pure types. The database
 * shapes behind them are in the migration
 * apps/web/supabase/migrations/20261231_kestrel_ops.sql.
 */

export type ArmId = "sp500" | "single_llm" | "falcon" | "momentum20";
export type JobId = "weekly_decision" | "daily_nav";
export type RunStatus = "running" | "ok" | "failed" | "partial";
export type ExperimentStatus = "running" | "paused";
export type DeviationType = "job_failure" | "data_outage" | "pause" | "manual_action" | "other";
export type SourceId = "prices" | "filings" | "news" | "options" | "insiders" | "short_interest";
export type Level = "ok" | "warn" | "red";

/** The experiment as frozen at the start (kestrel_experiment, one row). */
export type Experiment = {
  id: string;
  /** New York date of the first session. */
  startDate: string;
  durationDays: number;
  preregPath: string;
  preregCommit: string | null;
  budgetUsd: number;
  modelId: string;
  arms: ArmId[];
  portfoliosPerArm: number;
};

export type Portfolio = { id: string; arm: ArmId; label: string };

/** One job run as the job wrote it (kestrel_runs). */
export type RunRecord = {
  id: string;
  job: JobId;
  arm: ArmId;
  scheduledFor: string;
  startedAt: string;
  finishedAt: string | null;
  status: RunStatus;
  portfoliosExpected: number;
  portfoliosProcessed: number;
  retries: number;
  error: string | null;
};

/** A row of the Runs table: a run record, or a scheduled slot with no record (missed). */
export type RunRow = {
  key: string;
  runId: string | null;
  job: JobId;
  arm: ArmId;
  scheduledFor: string;
  startedAt: string | null;
  finishedAt: string | null;
  status: RunStatus | "missed";
  portfoliosExpected: number;
  portfoliosProcessed: number | null;
  retries: number | null;
  error: string | null;
};

export type CostRecord = {
  id: string;
  runId: string;
  decisionId: string | null;
  arm: ArmId;
  portfolioId: string | null;
  modelId: string;
  at: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type Validation = { ok: boolean; errors: string[] };

export type DecisionSummary = {
  id: string;
  runId: string;
  arm: ArmId;
  portfolioId: string;
  weekStart: string;
  fallbackFired: boolean;
};

export type Decision = DecisionSummary & {
  asOf: string;
  inputSnapshot: unknown;
  inputSha256: string | null;
  rawOutput: string | null;
  validation: Validation;
  targetWeights: Record<string, number>;
  fallbackReason: string | null;
  modelId: string | null;
};

export type Trade = {
  id: string;
  decisionId: string;
  portfolioId: string;
  at: string;
  ticker: string;
  side: "buy" | "sell";
  shares: number;
  price: number;
  notional: number;
  commission: number;
};

/** What the freeze check compares: the model, each prompt file's sha256 and the config's sha256. */
export type FreezeValues = {
  modelId: string;
  promptHashes: Record<string, string>;
  configHash: string;
};

export type FreezeCheckRecord = {
  day: string;
  checkedAt: string;
  committed: FreezeValues;
  running: FreezeValues;
};

export type Cadence =
  /** One record per NYSE session, readable after a set New York time. */
  | { kind: "session"; label: string }
  /** Continuous; lag counted in weekday hours (weekends do not count). */
  | { kind: "hours"; label: string; okHours: number; redHours: number }
  /** A slow periodic feed; lag in calendar days. */
  | { kind: "days"; label: string; okDays: number; redDays: number };

export type FreshnessReading = {
  source: SourceId;
  label: string;
  /** The asOf-layer reader this came from, or null when the layer has none for this source. */
  reader: string | null;
  /** Newest record readable at asOf (an instant, or a date for session data). */
  lastAt: string | null;
  lastDay: string | null;
  cadence: Cadence;
};

export type Deviation = {
  id: string;
  at: string;
  type: DeviationType;
  description: string;
  authorId: string | null;
  authorEmail: string | null;
};

export type StatusEvent = {
  id: string;
  at: string;
  status: ExperimentStatus;
  reason: string;
  authorEmail: string | null;
  deviationId: string;
};

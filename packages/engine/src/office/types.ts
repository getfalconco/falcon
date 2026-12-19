/**
 * The Analyst Office's records (spec: Falcon_Analist_Ofisi_Sema.pdf; tables
 * of apps/web/supabase/migrations/20261226_analyst_office.sql). Pure types
 * and constants, shared by the website (apps/web/lib/office) and the engine
 * worker. Rows are snake_case in Postgres; these types are camelCase and the
 * readers in this folder map them (rows.ts).
 */

import type { ComplianceIssue, Fact, InputRef, Usage } from "../fund/types.ts";

export type { ComplianceIssue, Fact, InputRef, Usage } from "../fund/types.ts";

/* ------------------------------------------------------------------ documents */

export const DOC_KINDS = ["data_pack", "event_note", "test_report", "macro_view", "risk_brief", "thesis_check", "twin_trade", "morning_note", "alert", "answer"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/** Company-layer kinds: written once per stock, shared with every member. */
export const SHARED_KINDS: readonly DocKind[] = ["data_pack", "event_note", "test_report", "macro_view"];
/** User-layer kinds: only their member sees them. An alert can be either (the story's note, or the member's match). */
export const USER_KINDS: readonly DocKind[] = ["risk_brief", "thesis_check", "twin_trade", "morning_note", "answer"];

export type Scope = "shared" | "user";

export const DOC_STATUSES = ["draft", "cleared", "blocked", "superseded"] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

/** Where a document comes from: the office's own table, or the Falcon Fund's fund_docs (read through office_doc_index). */
export type DocOrigin = "office" | "fund";

/**
 * One document. Text fields (title, summary, body.text and every other string
 * in body) cite figures as {F3}, an id in `facts`; a model never writes a
 * digit itself. renderDoc (docs.ts) puts the values in.
 */
export type OfficeDoc = {
  id: string;
  origin: DocOrigin;
  kind: DocKind;
  scope: Scope;
  /** Owner of a user document; null on a shared one. */
  userId: string | null;
  tickers: string[];
  /** Ids of the documents this one rests on ("How I found this"). */
  inputs: string[];
  /** Every figure in the text, each with its source and the time it was known (`asOf`). */
  facts: Fact[];
  title: string;
  summary: string;
  /** `text` plus structured parts (thesis, what would prove it wrong, test results). */
  body: Record<string, unknown>;
  status: DocStatus;
  statusAt: string | null;
  supersededBy: string | null;
  agent: string;
  runId: string | null;
  jobId: string | null;
  costUsd: number;
  /** New York date. */
  day: string;
  /** The newest data the document rests on. */
  knownAt: string;
  createdAt: string;
};

/** What a search returns: no facts or body. */
export type DocSummary = Pick<OfficeDoc, "id" | "origin" | "kind" | "scope" | "tickers" | "title" | "summary" | "status" | "agent" | "day" | "knownAt" | "createdAt"> & {
  /** True when the document belongs to the viewer (a user document). */
  own: boolean;
};

/** A new document, before it is stored as a draft. */
export type DocDraft = {
  kind: DocKind;
  scope: Scope;
  userId?: string | null;
  tickers?: string[];
  inputs?: string[];
  facts?: Fact[];
  title: string;
  summary?: string;
  body?: Record<string, unknown>;
  agent: string;
  runId?: string | null;
  jobId?: string | null;
  costUsd?: number;
  /** Defaults to the New York date of `createdAt` (now). */
  day?: string;
  /** The newest data the document rests on; at most the run's start. */
  knownAt: string;
  /** Set only by tests and imports; the database stamps now() otherwise. */
  id?: string;
};

/** Who is reading. `system` (the office itself, admin tools) sees drafts and every member's documents. */
export type Viewer = { userId: string | null; system?: boolean };

/* ------------------------------------------------------------------ runs */

export type Layer = "company" | "user" | "face";
export type RunTrigger = "schedule" | "event" | "user" | "falcon" | "alert" | "system";
export type OfficeRunStatus = "running" | "ok" | "failed" | "skipped" | "no_credit";

export type OfficeRun = {
  id: string;
  agent: string;
  layer: Layer;
  trigger: RunTrigger;
  triggerRef: string | null;
  /** Owner of a user-layer run; always null on a company-layer run. */
  userId: string | null;
  jobId: string | null;
  tickers: string[];
  day: string;
  startedAt: string;
  finishedAt: string | null;
  status: OfficeRunStatus;
  model: string | null;
  usage: Usage;
  inputs: InputRef[];
  notes: string[];
  error: string | null;
};

/* ------------------------------------------------------------------ jobs (the queue) */

export const QUEUES = ["data", "research", "quant", "macro", "risk", "thesis", "twin", "morning", "alert", "compliance"] as const;
export type Queue = (typeof QUEUES)[number];

/** Claim order: 1 a member started it, 2 an alert, 3 the schedule. */
export type JobSource = "user" | "alert" | "schedule";
export const PRIORITY: Record<JobSource, 1 | 2 | 3> = { user: 1, alert: 2, schedule: 3 };

/** Budget bucket: shared work, per-member work, member-started work. */
export type JobLayer = "company" | "user" | "requested";

export type JobState = "queued" | "running" | "done" | "failed" | "failed_no_credit" | "refused" | "cancelled";
export const TERMINAL_STATES: readonly JobState[] = ["done", "failed", "failed_no_credit", "refused", "cancelled"];

/** One line of the chat's job card: only steps that really run, in order. */
export type JobStep = {
  key: string;
  /** Plain words: "Reading MP's latest 10-Q". */
  label: string;
  state: "pending" | "running" | "done" | "failed" | "skipped";
  at: string | null;
};

export type Job = {
  id: string;
  queue: Queue;
  source: JobSource;
  priority: number;
  layer: JobLayer;
  userId: string | null;
  tickers: string[];
  question: string | null;
  eventRef: string | null;
  day: string;
  dedupeKey: string;
  state: JobState;
  steps: JobStep[];
  /** Index of the next step to run. */
  step: number;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  lockedBy: string | null;
  lockedUntil: string | null;
  estimateUsd: number;
  costUsd: number;
  docIds: string[];
  resultDocId: string | null;
  parentJobId: string | null;
  /** member_limit, system_cap, no credit, or the error. */
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
};

/** What a member's job card may show (no owner, payload or cost). */
export type JobView = {
  id: string;
  queue: Queue;
  tickers: string[];
  state: "queued" | "running" | "done" | "failed" | "no_credit" | "refused";
  steps: JobStep[];
  resultDocId: string | null;
  docIds: string[];
  /** A plain line for a failed or refused job. */
  note: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type EnqueueRequest = {
  queue: Queue;
  source: JobSource;
  layer: JobLayer;
  userId?: string | null;
  tickers?: string[];
  question?: string | null;
  /** The event the job answers (story id, filing id, earnings date); part of the dedupe key. */
  eventRef?: string | null;
  /** New York date; defaults to today. */
  day?: string;
  steps?: JobStep[];
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  parentJobId?: string | null;
  /** Overrides the computed dedupe key (tests, imports). */
  dedupeKey?: string;
};

export type EnqueueOutcome =
  /** A new job is waiting. */
  | { outcome: "queued"; job: Job }
  /** The same work is queued, running or done today: that job, at no charge. */
  | { outcome: "existing"; job: Job }
  /** Not started and logged as refused: the member's daily limit, or the layer's daily cap. */
  | { outcome: "refused"; reason: "member_limit" | "system_cap" | "disabled"; job: Job | null; used: number | null; spentUsd: number | null };

/* ------------------------------------------------------------------ theses and watch rules */

export type ThesisSource = "first_look" | "meet" | "chat" | "import";
export type ThesisCheckState = "holds" | "at_risk" | "broken" | "unknown";

export type Thesis = {
  id: string;
  userId: string;
  ticker: string;
  thesis: string;
  sellRule: string | null;
  source: ThesisSource;
  sourceRef: string | null;
  confirmedAt: string | null;
  status: "active" | "retired";
  retiredAt: string | null;
  lastCheckedAt: string | null;
  lastCheckState: ThesisCheckState | null;
  lastCheckDocId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type WatchRuleKind = "thesis_rule" | "price_move" | "event" | "setting";
export type AlertLevel = "all" | "important" | "critical";

export type WatchRule = {
  id: string;
  userId: string;
  thesisId: string | null;
  ticker: string | null;
  kind: WatchRuleKind;
  ruleText: string;
  /** The condition as code checks it; never written by a model. */
  spec: Record<string, unknown>;
  alertLevel: AlertLevel;
  active: boolean;
  state: "ok" | "triggered" | "unknown";
  lastCheckedAt: string | null;
  lastTriggeredAt: string | null;
  lastDocId: string | null;
  createdAt: string;
  updatedAt: string;
};

/* ------------------------------------------------------------------ the Twin */

export type TwinPosition = { ticker: string; shares: number; cost: number | null };

export type TwinBook = {
  id: string;
  userId: string;
  /** archived: a book a Reset retired (read only; its trades stay). */
  status: "active" | "paused" | "archived";
  /** When the member started Falcon Duo; null while it is off (no build, no rounds). */
  enabledAt: string | null;
  archivedAt: string | null;
  /** When the member chose Not now on the Activate popup. */
  promptHiddenAt: string | null;
  currency: string;
  seededAt: string;
  startValue: number;
  /** The member's holdings the copy started from. */
  seed: TwinPosition[];
  /** The US dollar cash the copy started with (null on books made before 2026-12-19). */
  seedCash: number | null;
  cash: number;
  /** Cached from the seed and the trades. */
  positions: TwinPosition[];
  lastRoundDay: string | null;
  /** When the first round filled (the copy improved in the member's style); null until then. */
  builtAt: string | null;
  /** The day of the last build round (one a day). */
  lastBuildDay: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TwinTrade = {
  id: string;
  bookId: string;
  userId: string;
  day: string;
  at: string;
  ticker: string;
  side: "buy" | "sell";
  shares: number;
  quotePrice: number;
  quoteAt: string;
  quoteSource: string;
  bid: number | null;
  ask: number | null;
  fillPrice: number;
  notional: number;
  slippageBps: number;
  roundId: string | null;
  /** The twin_trade document with the reasoning. */
  docId: string | null;
  knownAt: string;
  /** A fill of a build round (exempt from the daily and weekly counts). */
  build: boolean;
};

/* ------------------------------------------------------------------ the feed */

export type FeedKind = "first_message" | "message" | "morning_note" | "alert" | "twin_trade" | "job_result" | "thesis" | "reply";

export type FeedItem = {
  id: string;
  userId: string;
  kind: FeedKind;
  author: "falcon" | "member";
  title: string | null;
  /** Display text, figures already rendered from facts. */
  body: string;
  data: Record<string, unknown>;
  docId: string | null;
  jobId: string | null;
  replyTo: string | null;
  dedupeKey: string | null;
  showAt: string;
  createdAt: string;
  readAt: string | null;
  dismissedAt: string | null;
  notifiedAt: string | null;
};

/** The label every Twin trade carries, everywhere it is shown. */
export const PAPER_LABEL = "On paper, not advice";

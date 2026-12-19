/**
 * Rows to records. Every reader selects `to_jsonb(row)`, so timestamps
 * arrive as text, dates as YYYY-MM-DD and numerics as numbers whichever
 * driver ran the query (pg parses a bare date column in local time). Pure.
 */

import type { Fact, InputRef, Usage } from "../fund/types.ts";
import type { DocSummary, FeedItem, Job, JobStep, OfficeDoc, OfficeRun, Thesis, TwinBook, TwinPosition, TwinTrade, WatchRule } from "./types.ts";

export type Row = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));
const arr = <T = string>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A timestamp as ISO 8601 in UTC (null stays null). Pure. */
export function iso(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
const isoReq = (v: unknown): string => iso(v) ?? "";
const day = (v: unknown): string => str(v).slice(0, 10);

export function docFromRow(r: Row): OfficeDoc {
  return {
    id: str(r.id),
    origin: r.origin === "fund" ? "fund" : "office",
    kind: str(r.kind) as OfficeDoc["kind"],
    scope: r.scope === "user" ? "user" : "shared",
    userId: strOrNull(r.user_id),
    tickers: arr(r.tickers),
    inputs: arr(r.inputs),
    facts: arr<Fact>(r.facts),
    title: str(r.title),
    summary: str(r.summary),
    body: obj(r.body),
    status: str(r.status) as OfficeDoc["status"],
    statusAt: iso(r.status_at),
    supersededBy: strOrNull(r.superseded_by),
    agent: str(r.agent),
    runId: strOrNull(r.run_id),
    jobId: strOrNull(r.job_id),
    costUsd: num(r.cost_usd),
    day: day(r.day),
    knownAt: isoReq(r.known_at),
    createdAt: isoReq(r.created_at),
  };
}

export function summaryOf(d: OfficeDoc, viewerId: string | null): DocSummary {
  return {
    id: d.id,
    origin: d.origin,
    kind: d.kind,
    scope: d.scope,
    tickers: d.tickers,
    title: d.title,
    summary: d.summary,
    status: d.status,
    agent: d.agent,
    day: d.day,
    knownAt: d.knownAt,
    createdAt: d.createdAt,
    own: d.scope === "user" && d.userId !== null && d.userId === viewerId,
  };
}

export function runFromRow(r: Row): OfficeRun {
  const usage: Usage = {
    inputTokens: num(r.input_tokens),
    outputTokens: num(r.output_tokens),
    cacheReadTokens: num(r.cache_read_tokens),
    cacheWriteTokens: num(r.cache_write_tokens),
    thinkingTokens: 0,
    costUsd: num(r.cost_usd),
  };
  return {
    id: str(r.id),
    agent: str(r.agent),
    layer: str(r.layer) as OfficeRun["layer"],
    trigger: str(r.trigger) as OfficeRun["trigger"],
    triggerRef: strOrNull(r.trigger_ref),
    userId: strOrNull(r.user_id),
    jobId: strOrNull(r.job_id),
    tickers: arr(r.tickers),
    day: day(r.day),
    startedAt: isoReq(r.started_at),
    finishedAt: iso(r.finished_at),
    status: str(r.status) as OfficeRun["status"],
    model: strOrNull(r.model),
    usage,
    inputs: arr<InputRef>(r.inputs),
    notes: arr<string>(r.notes),
    error: strOrNull(r.error),
  };
}

export function jobFromRow(r: Row): Job {
  return {
    id: str(r.id),
    queue: str(r.queue) as Job["queue"],
    source: str(r.source) as Job["source"],
    priority: num(r.priority),
    layer: str(r.layer) as Job["layer"],
    userId: strOrNull(r.user_id),
    tickers: arr(r.tickers),
    question: strOrNull(r.question),
    eventRef: strOrNull(r.event_ref),
    day: day(r.day),
    dedupeKey: str(r.dedupe_key),
    state: str(r.state) as Job["state"],
    steps: arr<JobStep>(r.steps),
    step: num(r.step),
    payload: obj(r.payload),
    attempts: num(r.attempts),
    maxAttempts: num(r.max_attempts),
    runAfter: isoReq(r.run_after),
    lockedBy: strOrNull(r.locked_by),
    lockedUntil: iso(r.locked_until),
    estimateUsd: num(r.estimate_usd),
    costUsd: num(r.cost_usd),
    docIds: arr(r.doc_ids),
    resultDocId: strOrNull(r.result_doc_id),
    parentJobId: strOrNull(r.parent_job_id),
    error: strOrNull(r.error),
    createdAt: isoReq(r.created_at),
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
    updatedAt: isoReq(r.updated_at),
  };
}

export function thesisFromRow(r: Row): Thesis {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    ticker: str(r.ticker),
    thesis: str(r.thesis),
    sellRule: strOrNull(r.sell_rule),
    source: str(r.source) as Thesis["source"],
    sourceRef: strOrNull(r.source_ref),
    confirmedAt: iso(r.confirmed_at),
    status: r.status === "retired" ? "retired" : "active",
    retiredAt: iso(r.retired_at),
    lastCheckedAt: iso(r.last_checked_at),
    lastCheckState: (strOrNull(r.last_check_state) as Thesis["lastCheckState"]) ?? null,
    lastCheckDocId: strOrNull(r.last_check_doc_id),
    createdAt: isoReq(r.created_at),
    updatedAt: isoReq(r.updated_at),
  };
}

export function ruleFromRow(r: Row): WatchRule {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    thesisId: strOrNull(r.thesis_id),
    ticker: strOrNull(r.ticker),
    kind: str(r.kind) as WatchRule["kind"],
    ruleText: str(r.rule_text),
    spec: obj(r.spec),
    alertLevel: str(r.alert_level) as WatchRule["alertLevel"],
    active: r.active === true,
    state: str(r.state) as WatchRule["state"],
    lastCheckedAt: iso(r.last_checked_at),
    lastTriggeredAt: iso(r.last_triggered_at),
    lastDocId: strOrNull(r.last_doc_id),
    createdAt: isoReq(r.created_at),
    updatedAt: isoReq(r.updated_at),
  };
}

const positions = (v: unknown): TwinPosition[] =>
  arr<Row>(v).map((p) => ({ ticker: str(p.ticker).toUpperCase(), shares: num(p.shares), cost: numOrNull(p.cost) }));

export function bookFromRow(r: Row): TwinBook {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    status: r.status === "paused" ? "paused" : r.status === "archived" ? "archived" : "active",
    enabledAt: r.enabled_at ? isoReq(r.enabled_at) : null,
    archivedAt: r.archived_at ? isoReq(r.archived_at) : null,
    promptHiddenAt: r.prompt_hidden_at ? isoReq(r.prompt_hidden_at) : null,
    currency: str(r.currency) || "USD",
    seededAt: isoReq(r.seeded_at),
    startValue: num(r.start_value),
    seed: positions(r.seed),
    seedCash: r.seed_cash === null || r.seed_cash === undefined ? null : num(r.seed_cash),
    cash: num(r.cash),
    positions: positions(r.positions),
    lastRoundDay: r.last_round_day ? day(r.last_round_day) : null,
    builtAt: r.built_at ? isoReq(r.built_at) : null,
    lastBuildDay: r.last_build_day ? day(r.last_build_day) : null,
    createdAt: isoReq(r.created_at),
    updatedAt: isoReq(r.updated_at),
  };
}

export function tradeFromRow(r: Row): TwinTrade {
  return {
    id: str(r.id),
    bookId: str(r.book_id),
    userId: str(r.user_id),
    day: day(r.day),
    at: isoReq(r.at),
    ticker: str(r.ticker),
    side: r.side === "sell" ? "sell" : "buy",
    shares: num(r.shares),
    quotePrice: num(r.quote_price),
    quoteAt: isoReq(r.quote_at),
    quoteSource: str(r.quote_source),
    bid: numOrNull(r.bid),
    ask: numOrNull(r.ask),
    fillPrice: num(r.fill_price),
    notional: num(r.notional),
    slippageBps: num(r.slippage_bps),
    roundId: strOrNull(r.round_id),
    docId: strOrNull(r.doc_id),
    knownAt: isoReq(r.known_at),
    build: r.build === true,
  };
}

export function feedFromRow(r: Row): FeedItem {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    kind: str(r.kind) as FeedItem["kind"],
    author: r.author === "member" ? "member" : "falcon",
    title: strOrNull(r.title),
    body: str(r.body),
    data: obj(r.data),
    docId: strOrNull(r.doc_id),
    jobId: strOrNull(r.job_id),
    replyTo: strOrNull(r.reply_to),
    dedupeKey: strOrNull(r.dedupe_key),
    showAt: isoReq(r.show_at),
    createdAt: isoReq(r.created_at),
    readAt: iso(r.read_at),
    dismissedAt: iso(r.dismissed_at),
    notifiedAt: iso(r.notified_at),
  };
}

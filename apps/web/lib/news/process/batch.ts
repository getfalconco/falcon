/**
 * News processing through the Message Batches API: half price for work that
 * is not urgent. Two kinds of stories go this way:
 *   holdings   mid impact stories (never processed automatically, auto.ts)
 *              whose classification names a member's ticker, once they are
 *              BATCH_UNOPENED_HOURS old and nobody opened them (opening one
 *              processes it live, server.ts readProcessing, and leaves a
 *              news_processing row, so "no row" means "not opened")
 *   backfill   older stories queued by hand (the news-process-auto CLI's
 *              backfill command)
 *
 * It runs inside the news-classify job's news-process-auto step, every 15
 * minutes, in three steps that never wait: collect the batches that ended
 * (each answer becomes the story's news_processing attempt, trigger auto,
 * through the same processAttempt as a live run), queue the new holdings
 * stories, then prepare and submit everything queued as one batch.
 *
 * Preparing a story runs the pipeline up to the model call: the sources,
 * step zero (a follow-up is stored at once, no batch), and the same-event
 * check (dedupe.ts: a story of an event already analyzed reuses it at once).
 * The model call is captured, not made: its user message goes into the
 * batch, its SHA-256 and the step zero answers into the queue row. When the
 * answer comes back, the pipeline runs again with those step zero answers
 * replayed and the batch's answer in place of the call; if the story's
 * material changed in between (another hash) the answer is not used and the
 * row fails. A retry the answer's checks ask for is a live call.
 *
 * Batch requests carry the same parameters as the live call (run.ts
 * opusParams) except the server-side fallback, which batches do not take.
 *
 * Double pay: a story opened (processed live) after it was submitted is
 * paid twice. Live wins: the batch's answer is discarded at collect time,
 * and each such row is kept as superseded with the discarded answer's cost
 * (discarded_cost_usd, at batch prices), the winning attempt (processing_id)
 * and finished_at, so the monthly total can be read from the table
 * (research/news-process-cost/report.md has the query).
 *
 * Table: public.news_process_batches (migration 20261221, registered in
 * packages/engine/scripts/migrate.ts); every step does nothing while it is
 * missing.
 */

import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type pg from "pg";
import { sameEventFinder, type SameEventFinder } from "./dedupe.ts";
import { isMissing, resolveKeys } from "./keys.ts";
import { haikuOrigin, type OriginAsker } from "./origin.ts";
import { analyzeStory, answerOf, haikuPrimary, opusAnalyst, opusParams, processAttempt, type Analyst, type PrimaryPicker } from "./run.ts";
import { PgProcessStore, type ProcessStore } from "./store.ts";
import { PROCESS_MODEL, PROCESS_PROMPT_VERSION, type Usage } from "./types.ts";

/** A mid impact story touching a member's tickers waits this long for an open before it is batched. */
export const BATCH_UNOPENED_HOURS = 1;
/** Holdings stories older than this are not batched (a backfill takes them). */
export const BATCH_MAX_AGE_HOURS = 24;
/** Stories prepared and submitted per run. */
export const BATCH_PER_RUN = 60;

export type BatchReason = "holdings" | "backfill";
export type BatchStatus = "queued" | "submitted" | "done" | "superseded" | "failed";

/** The step zero answers made while preparing a story, replayed when its answer comes back. */
export type Replay = { pick: { ticker: string | null; usage: Usage } | null; origin: { json: unknown; usage: Usage }[] };

export type QueueRow = { id: string; storyId: string; sourceKey: string; reason: BatchReason; status: BatchStatus; batchId: string | null; customId: string | null; promptSha: string | null; replay: Replay | null };

/** The queue table (Pg below; an in-memory one in the tests). */
export interface BatchQueue {
  /** Adds stories; skips one already queued or submitted. Returns how many were added. */
  enqueue(items: readonly { storyId: string; sourceKey: string; reason: BatchReason }[]): Promise<number>;
  queued(limit: number): Promise<QueueRow[]>;
  submitted(): Promise<QueueRow[]>;
  markSubmitted(rows: readonly { id: string; customId: string; promptSha: string; replay: Replay }[], batchId: string): Promise<void>;
  /** discardedCostUsd: a paid answer dropped because the story was processed another way first (double pay). */
  settle(id: string, status: "done" | "superseded" | "failed", fields?: { processingId?: string | null; error?: string | null; discardedCostUsd?: number | null }): Promise<void>;
}

/** The part of the Message Batches API used here (client.messages.batches; a mock in the tests). */
export type BatchClient = {
  create(body: { requests: { custom_id: string; params: ReturnType<typeof opusParams> }[] }): Promise<{ id: string }>;
  retrieve(id: string): Promise<{ id: string; processing_status: string }>;
  results(id: string): Promise<AsyncIterable<BatchResultLine>>;
};
export type BatchResultLine = { custom_id: string; result: { type: string; message?: Parameters<typeof answerOf>[0]; error?: unknown } };

export function anthropicBatches(client: Anthropic): BatchClient {
  return {
    create: (body) => client.messages.batches.create(body),
    retrieve: (id) => client.messages.batches.retrieve(id),
    results: async (id) => (await client.messages.batches.results(id)) as AsyncIterable<BatchResultLine>,
  };
}

export const promptSha = (user: string) => createHash("sha256").update(user).digest("hex");

/** Thrown by the capturing analyst: the user message the batch will carry. */
class Deferred extends Error {
  constructor(readonly user: string) {
    super("deferred to a batch");
  }
}

const deferAnalyst: Analyst = async (user) => {
  throw new Deferred(user);
};

/** The live step zero calls, recorded so the collect step can replay them. */
export function recording(picker: PrimaryPicker | undefined, origin: OriginAsker | undefined): { replay: Replay; picker?: PrimaryPicker; origin?: OriginAsker } {
  const replay: Replay = { pick: null, origin: [] };
  return {
    replay,
    picker: picker && (async (input) => (replay.pick = await picker(input))),
    origin:
      origin &&
      (async (call) => {
        const a = await origin(call);
        replay.origin.push(a);
        return a;
      }),
  };
}

/** Step zero's answers as they were when the story was prepared. */
export function replaying(replay: Replay | null): { picker: PrimaryPicker; origin: OriginAsker } {
  const origin = [...(replay?.origin ?? [])];
  return {
    picker: async () => replay?.pick ?? { ticker: null, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 } },
    origin: async () => {
      const a = origin.shift();
      if (!a) throw new Error("no recorded origin answer to replay");
      return a;
    },
  };
}

/**
 * The batch's answer in place of the first model call (only for the same
 * user message: another one means the material changed); a retry the
 * answer's checks ask for goes to `live`.
 */
export function batchAnalyst(answer: Awaited<ReturnType<Analyst>>, sha: string, live: Analyst | null): Analyst {
  let used = false;
  return async (user, note) => {
    if (!note && !used) {
      used = true;
      if (promptSha(user) !== sha) throw new Error("the story's material changed after it was sent in a batch, so the batch's answer was not used");
      return answer;
    }
    if (!live) throw new Error("the batch's answer needs a retry and no live model is configured");
    return live(user, note);
  };
}

export type BatchDeps = {
  pool: pg.Pool;
  store: ProcessStore;
  queue: BatchQueue;
  batches: BatchClient;
  /** Live step zero calls (Haiku) used while preparing, and the live Opus call for a retry. */
  picker?: PrimaryPicker;
  origin?: OriginAsker;
  live: Analyst | null;
  sameEvent?: SameEventFinder | null;
  log?: (l: string) => void;
  /** The pipeline up to the model call (default analyzeStory with the capturing analyst); swappable in tests. */
  prepare?: (row: QueueRow, step0: { picker?: PrimaryPicker; origin?: OriginAsker }) => Promise<Prepared>;
  /** Runs a claimed attempt (default run.ts processAttempt); swappable in tests. */
  attempt?: typeof processAttempt;
};

/** A prepared story: the user message for the batch, or a result needing no model call (a follow-up). */
export type Prepared = { user: string } | { result: Awaited<ReturnType<typeof analyzeStory>>["result"] };

async function prepareStory(deps: BatchDeps, row: QueueRow, step0: { picker?: PrimaryPicker; origin?: OriginAsker }): Promise<Prepared> {
  try {
    const { result } = await analyzeStory(row.storyId, row.sourceKey, { pool: deps.pool, analyst: deferAnalyst, picker: step0.picker, origin: step0.origin, trigger: "auto", log: deps.log });
    return { result };
  } catch (err) {
    if (err instanceof Deferred) return { user: err.user };
    throw err;
  }
}

export type BatchSummary = {
  collected: number;
  stored: number;
  superseded: number;
  failed: number;
  waiting: number;
  queued: number;
  submitted: number;
  direct: number;
  batchId: string | null;
  /** Paid batch answers discarded because a live run won (double pay), and their cost. */
  doublePaid?: number;
  discardedUsd?: number;
};

export const batchSummaryLine = (s: BatchSummary) =>
  `[news-process-batch] collected=${s.collected} stored=${s.stored} superseded=${s.superseded} failed=${s.failed} waiting=${s.waiting} queued=${s.queued} submitted=${s.submitted} stored_without_batch=${s.direct}${s.doublePaid ? ` double_paid=${s.doublePaid} discarded=$${(s.discardedUsd ?? 0).toFixed(4)}` : ""}${s.batchId ? ` batch=${s.batchId}` : ""}`;

const claimAuto = (store: ProcessStore, row: { storyId: string; sourceKey: string }) =>
  store.claim({ storyId: row.storyId, sourceKey: row.sourceKey, userId: null, model: PROCESS_MODEL, promptVersion: PROCESS_PROMPT_VERSION, trigger: "auto" });

/** Collects the ended batches: each answer becomes the story's attempt unless the story was processed another way first. */
export async function collectBatches(deps: BatchDeps, s: BatchSummary): Promise<void> {
  const log = deps.log ?? (() => undefined);
  const rows = await deps.queue.submitted();
  const byBatch = new Map<string, QueueRow[]>();
  for (const r of rows) if (r.batchId) byBatch.set(r.batchId, [...(byBatch.get(r.batchId) ?? []), r]);
  for (const [batchId, list] of byBatch) {
    const b = await deps.batches.retrieve(batchId);
    if (b.processing_status !== "ended") {
      s.waiting += list.length;
      continue;
    }
    const results = new Map<string, BatchResultLine["result"]>();
    for await (const line of await deps.batches.results(batchId)) results.set(line.custom_id, line.result);
    for (const r of list) {
      s.collected++;
      const res = r.customId ? results.get(r.customId) : undefined;
      if (!res || res.type !== "succeeded" || !res.message) {
        s.failed++;
        await deps.queue.settle(r.id, "failed", { error: `batch request ${res?.type ?? "missing"}` });
        continue;
      }
      const answer = answerOf(res.message, { batch: true });
      // Live wins: the story was processed another way (an open, a click) after it was sent; the paid answer is dropped and logged.
      const discard = async (winner: { id: string; trigger: string }) => {
        s.superseded++;
        s.doublePaid = (s.doublePaid ?? 0) + 1;
        s.discardedUsd = (s.discardedUsd ?? 0) + answer.usage.costUsd;
        log(`[news-process-batch] double pay: story=${r.storyId} batch=${batchId} discarded=$${answer.usage.costUsd.toFixed(4)} live_attempt=${winner.id} live_trigger=${winner.trigger}`);
        await deps.queue.settle(r.id, "superseded", { processingId: winner.id, error: "processed another way first; the batch answer was discarded", discardedCostUsd: answer.usage.costUsd });
      };
      const held = await deps.store.find(r.storyId, r.sourceKey);
      if (held) {
        await discard(held);
        continue;
      }
      const { row, created } = await claimAuto(deps.store, r);
      if (!created) {
        await discard(row);
        continue;
      }
      const rep = replaying(r.replay);
      const out = await (deps.attempt ?? processAttempt)(deps.store, row.id, {
        pool: deps.pool,
        trigger: "auto",
        log,
        analyst: batchAnalyst(answer, r.promptSha ?? "", deps.live),
        picker: rep.picker,
        origin: rep.origin,
        ...(deps.sameEvent !== undefined ? { sameEvent: deps.sameEvent } : {}),
      });
      if (out === "done") s.stored++;
      else s.failed++;
      await deps.queue.settle(r.id, out === "done" ? "done" : "failed", { processingId: row.id, error: out === "done" ? null : "the stored attempt failed (see news_processing)" });
    }
  }
}

/**
 * Prepares the queued stories and submits them as one batch. A story already
 * processed is superseded; a story of an event already analyzed, or a
 * follow-up, is stored at once (no Opus call, nothing to batch).
 */
export async function submitQueued(deps: BatchDeps, s: BatchSummary, limit = BATCH_PER_RUN): Promise<void> {
  const log = deps.log ?? (() => undefined);
  const queued = await deps.queue.queued(limit);
  const finder = deps.sameEvent === undefined ? sameEventFinder(deps.pool) : deps.sameEvent;
  const prepared: { row: QueueRow; user: string; replay: Replay }[] = [];
  for (const r of queued) {
    try {
      if (await deps.store.find(r.storyId, r.sourceKey)) {
        s.superseded++;
        await deps.queue.settle(r.id, "superseded", { error: "processed another way first" });
        continue;
      }
      if (finder && (await finder(r.storyId))) {
        const { row, created } = await claimAuto(deps.store, r);
        if (created) await (deps.attempt ?? processAttempt)(deps.store, row.id, { pool: deps.pool, trigger: "auto", log, analyst: deferAnalyst, sameEvent: finder });
        s.direct++;
        await deps.queue.settle(r.id, "done", { processingId: row.id });
        continue;
      }
      const rec = recording(deps.picker, deps.origin);
      const p = await (deps.prepare ?? ((row, step0) => prepareStory(deps, row, step0)))(r, { picker: rec.picker, origin: rec.origin });
      if ("user" in p) {
        prepared.push({ row: r, user: p.user, replay: rec.replay });
        continue;
      }
      // No model call was needed (a follow-up): stored at once.
      const { row, created } = await claimAuto(deps.store, r);
      if (created && (await deps.store.start(row.id))) await deps.store.finish(row.id, { result: p.result, usage: p.result.usage, timings: p.result.timingsMs, claims: [] });
      s.direct++;
      await deps.queue.settle(r.id, "done", { processingId: row.id });
    } catch (err) {
      s.failed++;
      await deps.queue.settle(r.id, "failed", { error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (!prepared.length) return;
  const requests = prepared.map((p) => ({ custom_id: `nps-${p.row.id}`, params: opusParams(p.user) }));
  const batch = await deps.batches.create({ requests });
  await deps.queue.markSubmitted(
    prepared.map((p, i) => ({ id: p.row.id, customId: requests[i].custom_id, promptSha: promptSha(p.user), replay: p.replay })),
    batch.id,
  );
  s.submitted += prepared.length;
  s.batchId = batch.id;
  log(`[news-process-batch] submitted ${prepared.length} stories in ${batch.id}`);
}

/** The deps on the database and the API key (the news-process-auto CLI). */
export function liveBatchDeps(pool: pg.Pool, apiKey: string, log: (l: string) => void): BatchDeps {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 300_000 });
  return { pool, store: new PgProcessStore(pool), queue: new PgBatchQueue(pool), batches: anthropicBatches(client), picker: haikuPrimary(client), origin: haikuOrigin(client), live: opusAnalyst(client), log };
}

/** Queues a backfill (submitted by the next run's batch step). Returns how many stories were queued. */
export async function queueBackfill(pool: pg.Pool, opts: { from: string; to: string; impacts: readonly string[]; limit: number; dryRun?: boolean }): Promise<number> {
  const items = await readBackfillCandidates(pool, opts);
  return opts.dryRun ? items.length : new PgBatchQueue(pool).enqueue(items);
}

/** One run's batch steps: collect, queue the holdings stories, submit. Does nothing while the table is missing. */
export async function runBatchSteps(deps: BatchDeps, opts: { dryRun?: boolean; queueHoldings?: boolean } = {}): Promise<BatchSummary> {
  const s: BatchSummary = { collected: 0, stored: 0, superseded: 0, failed: 0, waiting: 0, queued: 0, submitted: 0, direct: 0, batchId: null };
  try {
    if (opts.dryRun) {
      s.queued = (await readHoldingsCandidates(deps.pool)).length;
      return s;
    }
    await collectBatches(deps, s);
    if (opts.queueHoldings !== false) s.queued = await deps.queue.enqueue(await readHoldingsCandidates(deps.pool));
    await submitQueued(deps, s);
  } catch (err) {
    if (!isMissing(err)) throw err;
    deps.log?.("[news-process-batch] news_process_batches is missing (migration 20261221 not applied); batch steps skipped");
  }
  return s;
}

/**
 * Mid impact stories whose newest classification names a member's ticker
 * (onboarding_responses.watchlist, which also holds imported positions'
 * tickers; the portfolio tables are not read), between
 * BATCH_UNOPENED_HOURS and BATCH_MAX_AGE_HOURS old, never processed (so
 * never opened) and not queued.
 */
export async function readHoldingsCandidates(pool: Pick<pg.Pool, "query">, opts: { unopenedHours?: number; maxAgeHours?: number; limit?: number } = {}): Promise<{ storyId: string; sourceKey: string; reason: BatchReason }[]> {
  const { rows } = await pool.query<{ id: string }>(
    `with m as (
       select distinct upper(t) as t from public.onboarding_responses o,
              jsonb_array_elements_text(case when jsonb_typeof(o.watchlist) = 'array' then o.watchlist else '[]'::jsonb end) t),
     c as (
       select distinct on (story_id) story_id, impact, status, affected from public.news_classifications
        where created_at > now() - make_interval(hours => $2 + 24) order by story_id, created_at desc)
     select s.id from c join public.news_stories s on s.id = c.story_id
      where c.status = 'ok' and c.impact = 'mid'
        and least(s.event_at, s.published_at) between now() - make_interval(hours => $2) and now() - make_interval(hours => $1)
        and exists (select 1 from jsonb_array_elements(c.affected) a join m on m.t = upper(a->>'ticker'))
        and not exists (select 1 from public.news_processing p where p.story_id = s.id)
        and not exists (select 1 from public.news_process_batches b where b.story_id = s.id and b.status in ('queued', 'submitted', 'done'))
      order by s.event_at desc limit $3`,
    [opts.unopenedHours ?? BATCH_UNOPENED_HOURS, opts.maxAgeHours ?? BATCH_MAX_AGE_HOURS, opts.limit ?? 400],
  );
  return withKeys(pool, rows.map((r) => r.id), "holdings");
}

/** Older stories of the given impacts in [from, to), never processed and not queued: the backfill's queue. */
export async function readBackfillCandidates(pool: Pick<pg.Pool, "query">, opts: { from: string; to: string; impacts: readonly string[]; limit: number }): Promise<{ storyId: string; sourceKey: string; reason: BatchReason }[]> {
  const { rows } = await pool.query<{ id: string }>(
    `with c as (select distinct on (story_id) story_id, impact, status from public.news_classifications order by story_id, created_at desc)
     select s.id from c join public.news_stories s on s.id = c.story_id
      where c.status = 'ok' and c.impact = any($3::text[]) and s.event_at >= $1::timestamptz and s.event_at < $2::timestamptz
        and not exists (select 1 from public.news_processing p where p.story_id = s.id)
        and not exists (select 1 from public.news_process_batches b where b.story_id = s.id and b.status in ('queued', 'submitted', 'done'))
      order by s.event_at desc limit $4`,
    [opts.from, opts.to, [...opts.impacts], opts.limit],
  );
  return withKeys(pool, rows.map((r) => r.id), "backfill");
}

async function withKeys(pool: Pick<pg.Pool, "query">, ids: string[], reason: BatchReason) {
  const out: { storyId: string; sourceKey: string; reason: BatchReason }[] = [];
  for (const id of ids) {
    const k = await resolveKeys(pool, { storyId: id });
    if (k) out.push({ storyId: k.storyId, sourceKey: k.sourceKey, reason });
  }
  return out;
}

type DbRow = { id: string; story_id: string; source_key: string; reason: BatchReason; status: BatchStatus; batch_id: string | null; custom_id: string | null; prompt_sha: string | null; replay: Replay | null };
const COLS = "id::text as id, story_id, source_key, reason, status, batch_id, custom_id, prompt_sha, replay";
const rowOf = (r: DbRow): QueueRow => ({ id: r.id, storyId: r.story_id, sourceKey: r.source_key, reason: r.reason, status: r.status, batchId: r.batch_id, customId: r.custom_id, promptSha: r.prompt_sha, replay: r.replay });

export class PgBatchQueue implements BatchQueue {
  constructor(private readonly pool: Pick<pg.Pool, "query">) {}

  async enqueue(items: readonly { storyId: string; sourceKey: string; reason: BatchReason }[]): Promise<number> {
    let n = 0;
    for (const x of items) {
      const { rowCount } = await this.pool.query(
        `insert into public.news_process_batches (story_id, source_key, reason) values ($1, $2, $3)
         on conflict (story_id) where status in ('queued', 'submitted') do nothing`,
        [x.storyId, x.sourceKey, x.reason],
      );
      n += rowCount ?? 0;
    }
    return n;
  }

  async queued(limit: number): Promise<QueueRow[]> {
    const { rows } = await this.pool.query<DbRow>(`select ${COLS} from public.news_process_batches where status = 'queued' order by (reason = 'holdings') desc, created_at limit $1`, [limit]);
    return rows.map(rowOf);
  }

  async submitted(): Promise<QueueRow[]> {
    const { rows } = await this.pool.query<DbRow>(`select ${COLS} from public.news_process_batches where status = 'submitted' order by id`);
    return rows.map(rowOf);
  }

  async markSubmitted(rows: readonly { id: string; customId: string; promptSha: string; replay: Replay }[], batchId: string): Promise<void> {
    for (const r of rows) {
      await this.pool.query(
        `update public.news_process_batches set status = 'submitted', batch_id = $2, custom_id = $3, prompt_sha = $4, replay = $5::jsonb, submitted_at = now() where id = $1 and status = 'queued'`,
        [r.id, batchId, r.customId, r.promptSha, JSON.stringify(r.replay)],
      );
    }
  }

  async settle(id: string, status: "done" | "superseded" | "failed", fields: { processingId?: string | null; error?: string | null; discardedCostUsd?: number | null } = {}): Promise<void> {
    await this.pool.query(
      `update public.news_process_batches set status = $2, processing_id = coalesce($3::bigint, processing_id), error = $4, discarded_cost_usd = $5, finished_at = now() where id = $1 and status in ('queued', 'submitted')`,
      [id, status, fields.processingId ?? null, fields.error ?? null, fields.discardedCostUsd ?? null],
    );
  }
}

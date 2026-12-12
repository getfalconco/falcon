/**
 * News classification v1: the steps wired together, for the CLI
 * (src/cli/news-classify.ts): stories from source rows, classification
 * (live calls or the Message Batches API), outcomes, cost estimates.
 */

import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ENGINE_ROOT } from "../http.ts";
// @ts-expect-error plain .mjs without types (the Graph's SIC to GICS sector map)
import { sectorFor } from "../../../../apps/web/scripts/sic-sectors.mjs";
import { buildStories, measureAt, prefilterRule, primaryTicker, type KnownStory, type SourceRow, type Story, type PrefilterCounts } from "./stories.ts";
import { indexNames, loadGraph, storyContext, type GraphIndex, type NameIndex, type StoryContext } from "./context.ts";
import {
  BATCH_DISCOUNT,
  CLASSIFIER_MODEL,
  HAIKU_PRICE,
  MAX_TOKENS,
  PROMPT_VERSION,
  ZERO_USAGE,
  accountProblem,
  answerProblems,
  classifyStory,
  finishLabel,
  messageParams,
  parseAnswer,
  prefilteredRecord,
  usageOf,
  userPrompt,
  type ClassificationRecord,
  type Classifier,
  type Usage,
} from "./classify.ts";
import { ALL_ETFS, fetchEtfBars, measureClassification, WINDOWS, type OutcomeRow } from "./measure.ts";
import { lastPriceDate, readSplitsAndListings, readStockBars, type DayBar, type LabelSink, type Universe } from "./store.ts";
import type pg from "pg";

export type Log = (line: string) => void;

/** Stories from source rows, each with its code-chosen primary ticker. */
export function prepareStories(rows: SourceRow[], known: KnownStory[], universe: Universe): { stories: Story[]; links: ReturnType<typeof buildStories>["links"]; counts: PrefilterCounts } {
  const built = buildStories(rows, known);
  for (const s of built.stories) s.primary = primaryTicker(s, universe.names);
  return built;
}

export type Contexts = { graph: GraphIndex; names: NameIndex };

export function contexts(universe: Universe): Contexts {
  return { graph: loadGraph(), names: indexNames(universe.names, universe.tickers) };
}

export function contextFor(story: Story, c: Contexts): StoryContext {
  return storyContext(story, c.graph, c.names);
}

/** The prefilter log line: rows in, duplicates linked, stories labeled by each rule, stories left for the model. Pure. */
export function prefilterLine(c: PrefilterCounts): string {
  const rules = Object.entries(c.byRule)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return `prefilter: ${c.rows} rows -> ${c.stories} stories (${c.exactDuplicates} exact and ${c.nearDuplicates} near duplicates linked); impact none by rule: ${rules || "none"}; ${c.toModel} stories for the model`;
}

/**
 * The live job's window. Rows fetched in the last `hours` and not yet in a
 * story are read (rows a run turned into stories are linked, so nothing is
 * labeled twice), never before `floor`. Every run looks back the full
 * `hours`, not just since the last run, so the rows of runs that were
 * missed or cut short (GitHub drops scheduled runs) are picked up by the
 * next one. Of the stories they make, those whose measure time is at or
 * after `keepFrom` are kept: `graceHours` before the window, for articles
 * Finnhub lists late, and never before `floor`. Older rows that a news
 * sweep fetches again (it refreshes fetched_at) stay out, so the live job
 * never backfills. Pure.
 */
export function liveWindow(o: { now: number; floor: string; hours: number; graceHours: number }): { fetchedSince: string; keepFrom: string } {
  const floor = Date.parse(o.floor);
  const since = Math.max(floor, o.now - o.hours * 3_600_000);
  return { fetchedSince: new Date(since).toISOString(), keepFrom: new Date(Math.max(floor, since - o.graceHours * 3_600_000)).toISOString() };
}

/**
 * A story with the clickbait rules as they are now: a stored story keeps the
 * pre-filter of the rules it was built under (news_stories is never
 * updated), so a rule added since (valuation_opinion) still labels it by
 * rule instead of a model call. Pure.
 */
export function withCurrentPrefilter(story: Story): Story {
  if (story.prefilter) return story;
  const rule = prefilterRule({ table: story.kind === "filing" ? "news_filings" : "news_items", headline: story.headline });
  return rule ? { ...story, prefilter: rule } : story;
}

/**
 * Classifies stories live, `concurrency` at a time, writing each label as it
 * comes. Stops sending once `budgetUsd` is spent (the rest wait for the next
 * run). Stored stories get the current clickbait rules (withCurrentPrefilter).
 * Stops at the first answer that says the Anthropic account itself is refused
 * (accountProblem: no credit, a bad key), since every other call would fail
 * the same way; `halted` then says why. Returns the spend.
 */
export async function classifyLive(
  stories: Story[],
  opts: {
    classifier: Classifier;
    universe: Universe;
    ctx: Contexts;
    sink: LabelSink;
    budgetUsd: number;
    concurrency?: number;
    log: Log;
    /** Epoch ms after which no new call starts. */
    deadline?: number;
    /** A last step before each label is written (the impact rule); run one label at a time, in the order the labels come back. */
    adjust?: (story: Story, rec: ClassificationRecord) => Promise<ClassificationRecord>;
  },
): Promise<{ usage: Usage; records: ClassificationRecord[]; halted: string | null }> {
  const done = await opts.sink.classified(opts.classifier.model, opts.classifier.promptVersion);
  const todo = stories.filter((s) => !done.has(s.id)).map(withCurrentPrefilter);
  let usage: Usage = { ...ZERO_USAGE };
  const records: ClassificationRecord[] = [];
  let next = 0;
  let unanswered = 0;
  let halted: string | null = null;
  // With `adjust`, adjusting and writing run one label at a time, so each adjustment sees the labels written before it.
  let queue: Promise<unknown> = Promise.resolve();
  const write = (s: Story, raw: ClassificationRecord): Promise<ClassificationRecord> => {
    const adjust = opts.adjust;
    const step = async () => {
      const rec = adjust && raw.status === "ok" ? await adjust(s, raw) : raw;
      await opts.sink.writeClassification(rec);
      return rec;
    };
    const run = queue.then(step);
    queue = run.catch(() => undefined);
    return run;
  };
  const worker = async () => {
    for (;;) {
      if (halted) return;
      if (usage.costUsd >= opts.budgetUsd) return;
      if (opts.deadline && Date.now() >= opts.deadline) return;
      const s = todo[next++];
      if (!s) return;
      const got = await classifyStory(s, { classifier: opts.classifier, universe: opts.universe.tickers, context: contextFor(s, opts.ctx) });
      let rec = got;
      usage = {
        inputTokens: usage.inputTokens + rec.usage.inputTokens,
        outputTokens: usage.outputTokens + rec.usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens + rec.usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens + rec.usage.cacheWriteTokens,
        costUsd: usage.costUsd + rec.usage.costUsd,
      };
      // No answer came back at all (rate limits, outages): not a label, so nothing is stored and a later run tries again.
      if (rec.status === "failed" && rec.usage.inputTokens === 0 && rec.usage.outputTokens === 0 && rec.usage.cacheReadTokens === 0) {
        unanswered++;
        const account = accountProblem(rec.error);
        if (account) {
          if (!halted) opts.log(`${s.id}: no answer; ${account}; stopping, the rest are left for a later run`);
          halted ??= account;
          return;
        }
        opts.log(`${s.id}: no answer (${rec.error}); left for a later run`);
        continue;
      }
      rec = await write(s, got);
      records.push(rec);
      if (rec.dropped.length) opts.log(`${s.id}: dropped tickers ${rec.dropped.map((d) => `${d.ticker} (${d.reason})`).join(", ")}`);
      if (rec.status === "failed") opts.log(`${s.id}: failed after ${rec.attempts} attempts: ${rec.error}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  opts.log(`classified ${records.length} of ${todo.length} stories (${records.filter((r) => r.status === "ok").length} ok, ${records.filter((r) => r.status === "prefiltered").length} prefiltered, ${records.filter((r) => r.status === "failed").length} failed${unanswered ? `, ${unanswered} without an answer` : ""}); $${usage.costUsd.toFixed(4)}`);
  return { usage, records, halted };
}

// ---------------------------------------------------------------- outcomes

const SIC: Record<string, number> = (JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "company-sic.json"), "utf8")) as { sic: Record<string, number> }).sic;

/** A ticker's GICS-like sector from its SIC code (company-sic.json, share classes with a dash). */
export function sectorOf(ticker: string): string | null {
  const dashed = ticker.replace(/\./g, "-");
  return (sectorFor as (t: string, sic: number | undefined) => string | null)(dashed, SIC[dashed]);
}

/**
 * Measures every ok label that lacks outcomes, from prices up to the last
 * session prices_daily holds. Writes the rows and returns how many.
 */
export async function measurePending(pool: pg.Pool, sink: LabelSink, opts: { log: Log; etfCacheDir?: string; promptVersion?: string }): Promise<number> {
  const last = await lastPriceDate(pool);
  if (!last) {
    opts.log("measure: prices_daily is empty");
    return 0;
  }
  const labels = (await sink.readClassifications(opts.promptVersion)).filter((c) => c.status === "ok" && c.label && c.label.affected.length);
  const have = new Set((await sink.readOutcomes()).map((o) => `${o.classificationId}|${o.ticker}|${o.window}`));
  const pending = labels.filter((c) => c.label!.affected.some((a) => WINDOWS.some((w) => !have.has(`${c.id}|${a.ticker}|${w}`))));
  if (!pending.length) {
    opts.log("measure: nothing pending");
    return 0;
  }
  const stories = new Map((await sink.readStories([...new Set(pending.map((c) => c.storyId))])).map((s) => [s.id, s]));
  const tickers = [...new Set(pending.flatMap((c) => c.label!.affected.map((a) => a.ticker)))];
  const starts = pending.flatMap((c) => {
    const s = stories.get(c.storyId);
    return s ? [measureAt(s).slice(0, 10)] : [];
  });
  const from = starts.sort()[0] ?? last;
  const toBars = (m: Map<string, DayBar[]>) => new Map([...m].map(([t, bars]) => [t, new Map(bars.map((b) => [b.date, b]))]));
  const stockBars = toBars(await readStockBars(pool, tickers, from, last));
  const { splits, listings } = await readSplitsAndListings(pool, tickers);
  const etfBars = await fetchEtfBars(ALL_ETFS, from, last, opts.etfCacheDir ?? path.join(ENGINE_ROOT, ".cache", "news-classify", "etf"), opts.log);
  const rows: OutcomeRow[] = [];
  for (const c of pending) {
    const s = stories.get(c.storyId);
    if (!s) continue;
    const out = measureClassification({
      classificationId: c.id,
      storyId: c.storyId,
      measureAt: measureAt(s),
      affected: c.label!.affected,
      lastDate: last,
      stockBars,
      etfBars,
      splits,
      listings,
      sectorOf,
    });
    rows.push(...out.filter((o) => !have.has(`${o.classificationId}|${o.ticker}|${o.window}`)));
  }
  const n = await sink.writeOutcomes(rows);
  const byStatus = rows.reduce<Record<string, number>>((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
  opts.log(`measure: ${n} outcome rows written (prices through ${last}): ${Object.entries(byStatus).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
  return n;
}

// ---------------------------------------------------------------- cost estimate

export type CostEstimate = {
  stories: number;
  toModel: number;
  /** Of toModel: articles and filings. */
  toModelNews: number;
  toModelFilings: number;
  sampled: number;
  /** System prompt and output schema: the same in every request, so cacheable. */
  systemTokens: number;
  meanUserTokens: number;
  assumedOutputTokens: number;
  /** Every request at list price, the system prompt read from the cache after the first write. */
  liveUsd: number;
  /** The same through the Message Batches API (half price; cache hits are best effort, so the estimate assumes none). */
  batchUsd: number;
  batchUsdNoCache: number;
};

/**
 * Token counts (count_tokens, free) for an evenly spread sample of the
 * stories the model would see, extrapolated to all of them.
 * `assumedOutputTokens` covers the JSON answer and low-effort thinking.
 */
export async function estimateCost(stories: Story[], c: Contexts, client: Anthropic, opts: { sample: number; assumedOutputTokens: number; log: Log }): Promise<CostEstimate> {
  const toModel = stories.filter((s) => !s.prefilter);
  const step = Math.max(1, Math.floor(toModel.length / opts.sample));
  const picked = toModel.filter((_, i) => i % step === 0).slice(0, opts.sample);
  // The fixed part of every request: system prompt and output schema (with a one-token user turn).
  const fixed = messageParams("x");
  const sysOnly = await client.messages.countTokens({ model: CLASSIFIER_MODEL, system: fixed.system, messages: fixed.messages, output_config: fixed.output_config });
  let userTotal = 0;
  for (const s of picked) {
    const p = messageParams(userPrompt(s, contextFor(s, c)));
    const r = await client.messages.countTokens({ model: CLASSIFIER_MODEL, system: p.system, messages: p.messages, output_config: p.output_config });
    userTotal += r.input_tokens - sysOnly.input_tokens;
  }
  const meanUser = picked.length ? userTotal / picked.length : 0;
  const sys = sysOnly.input_tokens;
  const n = toModel.length;
  const out = opts.assumedOutputTokens;
  const perUncached = ((sys + meanUser) * HAIKU_PRICE.input + out * HAIKU_PRICE.output) / 1e6;
  const perCached = (sys * HAIKU_PRICE.cacheRead + meanUser * HAIKU_PRICE.input + out * HAIKU_PRICE.output) / 1e6;
  const est: CostEstimate = {
    stories: stories.length,
    toModel: n,
    toModelNews: toModel.filter((s) => s.kind === "news").length,
    toModelFilings: toModel.filter((s) => s.kind === "filing").length,
    sampled: picked.length,
    systemTokens: sys,
    meanUserTokens: Math.round(meanUser),
    assumedOutputTokens: out,
    liveUsd: n ? perUncached + (n - 1) * perCached : 0,
    batchUsd: n * perCached * BATCH_DISCOUNT,
    batchUsdNoCache: n * perUncached * BATCH_DISCOUNT,
  };
  opts.log(
    `estimate: ${n} stories for the model; system prompt ${sys} tokens, story and context ${est.meanUserTokens} tokens on average (${picked.length} counted), output assumed ${out}; ` +
      `live $${est.liveUsd.toFixed(2)}, batch $${est.batchUsd.toFixed(2)} with cache hits, $${est.batchUsdNoCache.toFixed(2)} without`,
  );
  return est;
}

// ---------------------------------------------------------------- batch backfill

export type BatchState = { batches: Array<{ id: string; storyIds: string[]; submittedAt: string; ended: boolean }>; spentUsd: number };

export function readBatchState(file: string): BatchState {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as BatchState;
  } catch {
    return { batches: [], spentUsd: 0 };
  }
}

function saveBatchState(file: string, s: BatchState): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(s, null, 1)}\n`);
}

/** custom_id of a story's request: batch ids allow [a-zA-Z0-9_-]{1,64}. Pure. */
export function customId(storyId: string): string {
  return storyId.replace(":", "-");
}

const PER_BATCH = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Backfill through the Message Batches API (half price). Only runs with an
 * approved budget: refuses when the estimate passes it. Pre-filtered stories
 * are labeled without a request. An invalid batch answer gets its one retry
 * as a live call; a second invalid answer is stored as failed. Restartable:
 * the state file keeps the batches in flight.
 */
export async function runBackfillBatches(
  stories: Story[],
  opts: { client: Anthropic; classifier: Classifier; universe: Universe; ctx: Contexts; sink: LabelSink; approvedUsd: number; estimateUsd: number; stateFile: string; log: Log; pollMs?: number },
): Promise<{ spentUsd: number }> {
  if (opts.estimateUsd > opts.approvedUsd) throw new Error(`estimate $${opts.estimateUsd.toFixed(2)} is above the approved $${opts.approvedUsd}`);
  const done = await opts.sink.classified(CLASSIFIER_MODEL, PROMPT_VERSION);
  const state = readBatchState(opts.stateFile);
  const inFlight = new Set(state.batches.filter((b) => !b.ended).flatMap((b) => b.storyIds));
  const byId = new Map(stories.map((s) => [s.id, s]));
  for (const s of stories) if (s.prefilter && !done.has(s.id)) await opts.sink.writeClassification(prefilteredRecord(s, CLASSIFIER_MODEL, PROMPT_VERSION, new Date()));
  const todo = stories.filter((s) => !s.prefilter && !done.has(s.id) && !inFlight.has(s.id));
  for (let at = 0; at < todo.length; at += PER_BATCH) {
    const part = todo.slice(at, at + PER_BATCH);
    const b = await opts.client.messages.batches.create({ requests: part.map((s) => ({ custom_id: customId(s.id), params: messageParams(userPrompt(s, contextFor(s, opts.ctx))) })) });
    state.batches.push({ id: b.id, storyIds: part.map((s) => s.id), submittedAt: new Date().toISOString(), ended: false });
    saveBatchState(opts.stateFile, state);
    opts.log(`batch: submitted ${b.id} (${part.length} requests)`);
  }
  for (;;) {
    const open = state.batches.filter((b) => !b.ended);
    if (!open.length) break;
    for (const b of open) {
      const info = await opts.client.messages.batches.retrieve(b.id);
      if (info.processing_status !== "ended") {
        opts.log(`batch: ${b.id} ${info.processing_status}, ${info.request_counts.processing} processing, ${info.request_counts.succeeded} succeeded`);
        continue;
      }
      const storyOf = new Map(b.storyIds.map((id) => [customId(id), id]));
      for await (const r of await opts.client.messages.batches.results(b.id)) {
        const storyId = storyOf.get(r.custom_id);
        const s = storyId ? byId.get(storyId) : undefined;
        if (!s) continue;
        const ctx = contextFor(s, opts.ctx);
        let rec: ClassificationRecord | null = null;
        let prior: { errors: string[]; usage: Usage } = { errors: [`batch request ${r.result.type}`], usage: { ...ZERO_USAGE } };
        if (r.result.type === "succeeded") {
          const m = r.result.message;
          const usage = usageOf(m.usage, BATCH_DISCOUNT);
          state.spentUsd += usage.costUsd;
          const checked = answerProblems({ json: parseAnswer(m.content), stopReason: m.stop_reason }, [s.headline, s.body]);
          if (checked.ok) {
            const { label, dropped } = finishLabel(checked.value, opts.universe.tickers, ctx);
            rec = { storyId: s.id, model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, status: "ok", label, dropped, attempts: 1, usage, batchId: b.id, createdAt: new Date().toISOString() };
          } else prior = { errors: checked.errors, usage };
        }
        // Errored, expired or invalid: the one retry, live.
        if (!rec) {
          rec = { ...(await classifyStory(s, { classifier: opts.classifier, universe: opts.universe.tickers, context: ctx }, prior)), batchId: b.id };
          state.spentUsd += rec.usage.costUsd - prior.usage.costUsd;
        }
        await opts.sink.writeClassification(rec);
      }
      b.ended = true;
      saveBatchState(opts.stateFile, state);
      opts.log(`batch: ${b.id} ended; $${state.spentUsd.toFixed(2)} spent in all`);
    }
    if (state.batches.some((b) => !b.ended)) await sleep(opts.pollMs ?? 60_000);
  }
  return { spentUsd: state.spentUsd };
}

export { MAX_TOKENS };

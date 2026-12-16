// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/cost.test.ts
// The cost changes of process-v1.4: high impact only in the auto job, mid on demand, one analysis per event,
// the cached system prompt, Message Batches for work that is not urgent. Every model client here is a mock.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type pg from "pg";
import type Anthropic from "@anthropic-ai/sdk";
import { readAutoCandidates, runAuto, type AutoCandidate } from "./auto.ts";
import { collectBatches, batchAnalyst, promptSha, recording, replaying, submitQueued, type BatchClient, type BatchQueue, type BatchReason, type BatchResultLine, type BatchSummary, type QueueRow, type Replay } from "./batch.ts";
import { DEDUPE_RULE, eventKey, sameEvent, type SameEventFound } from "./dedupe.ts";
import { BATCH_DISCOUNT, SYSTEM_PROMPT, opusCost } from "./prompt.ts";
import { NO_CLAIMS, opusAnalyst, opusParams, processAttempt, statedDirections, type Analyst } from "./run.ts";
import { readProcessing } from "./server.ts";
import { FileProcessStore } from "./store.ts";
import type { AffectedCompany, ProcessResult, Usage } from "./types.ts";

const tmpStore = () => new FileProcessStore(fs.mkdtempSync(path.join(os.tmpdir(), "news-process-cost-")));
const ZERO: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
const noModel: Analyst = async () => {
  throw new Error("no model call expected");
};
/** A pool that answers by the SQL's text; everything else gets no rows. */
const fakePool = (answer: (sql: string, params: unknown[]) => unknown[] | undefined = () => undefined) => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const pool = {
    calls,
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return { rows: answer(sql, params) ?? [], rowCount: 0 };
    },
  };
  return pool as unknown as pg.Pool & { calls: typeof calls };
};

// ---------------------------------------------------------------- 1. high impact only

test("auto: only high impact stories are read and processed; a mid one never starts", async () => {
  const pool = fakePool();
  await readAutoCandidates(pool, "2026-12-07T09:00:00Z");
  assert.deepEqual(pool.calls[0]!.params[3], ["high"]);
  assert.doesNotMatch(pool.calls[0]!.sql, /'mid'/);

  const store = tmpStore();
  const c = (storyId: string, impact: "high" | "mid"): AutoCandidate => ({ storyId, headline: "h", impact, earliestAt: "2026-12-09T15:00:00Z", classifiedAt: "2026-12-09T15:05:00Z" });
  const ran: string[] = [];
  const summary = await runAuto(
    { pool: fakePool(), store, now: () => Date.parse("2026-12-09T16:00:00Z"), process: async (id) => (ran.push(id.slice(0, id.lastIndexOf("#"))), "skipped") },
    { from: "2026-12-07T09:00:00Z", cap: 40, concurrency: 1, candidates: [c("news:1", "high"), c("news:2", "mid"), c("news:3", "mid")] },
  );
  assert.deepEqual(ran, ["news:1"]);
  assert.equal(await store.find("news:2", "news_items:2"), null);
  assert.equal(summary.processed + summary.failed, 0);
});

test("auto: two stories of one event are not analyzed in the same run (the second waits and reuses the first)", async () => {
  const store = tmpStore();
  const c = (storyId: string, at: string): AutoCandidate => ({ storyId, headline: "h", impact: "high", earliestAt: at, classifiedAt: at, primary: "TOL", eventType: "earnings_result" });
  const ran: string[] = [];
  const summary = await runAuto(
    { pool: fakePool(), store, now: () => Date.parse("2026-12-09T16:00:00Z"), process: async (id) => (ran.push(id), "skipped") },
    { from: "2026-12-07T09:00:00Z", cap: 40, concurrency: 2, candidates: [c("news:1", "2026-12-09T15:00:00Z"), c("news:2", "2026-12-09T15:10:00Z")] },
  );
  assert.equal(ran.length, 1);
  assert.equal(summary.leftForNextRun, 1);
});

// ---------------------------------------------------------------- 2. mid on demand

test("on demand: opening a mid story never processed claims and dispatches it once; later opens read the same attempt", async () => {
  const store = tmpStore();
  const pool = fakePool((sql) => (/from public\.news_classifications/.test(sql) ? [{ impact: "mid" }] : undefined));
  const sent: string[] = [];
  const dispatch = async (id: string) => void sent.push(id);
  const ref = { storyId: "news:41" };
  assert.equal((await readProcessing(pool, store, ref, dispatch))?.status, "none"); // a plain read starts nothing
  const v1 = await readProcessing(pool, store, ref, dispatch, { open: true });
  assert.equal(v1?.status, "pending");
  const v2 = await readProcessing(pool, store, ref, dispatch, { open: true });
  assert.equal(v2?.status, "pending");
  assert.equal(sent.length, 1);
  assert.equal((await store.find("news:41", "news_items:41"))?.trigger, "manual");
});

test("on demand: opening a high or low story starts nothing (high runs in the auto job)", async () => {
  for (const impact of ["high", "low"]) {
    const store = tmpStore();
    const pool = fakePool((sql) => (/from public\.news_classifications/.test(sql) ? [{ impact }] : undefined));
    const sent: string[] = [];
    const v = await readProcessing(pool, store, { storyId: "news:42" }, async (id) => void sent.push(id), { open: true });
    assert.equal(v?.status, "none");
    assert.equal(sent.length, 0);
  }
});

// ---------------------------------------------------------------- 3. dedupe

test("dedupe: same primary and event type within 6 hours; analyst ratings and other are never merged", () => {
  const a = { storyId: "news:1", primary: "tol", eventType: "earnings_result", at: "2026-12-09T21:00:00Z" };
  assert.equal(eventKey(a), "TOL|earnings_result");
  assert.equal(eventKey({ primary: "BRK-B", eventType: "m_and_a" }), "BRK.B|m_and_a");
  assert.equal(sameEvent(a, { ...a, storyId: "news:2", primary: "TOL", at: "2026-12-10T02:59:00Z" }), true);
  assert.equal(sameEvent(a, { ...a, storyId: "news:2", at: "2026-12-10T03:01:00Z" }), false);
  assert.equal(sameEvent(a, { ...a, storyId: "news:2", eventType: "guidance_change" }), false);
  assert.equal(sameEvent(a, { ...a, storyId: "news:2", primary: "LEN" }), false);
  assert.equal(sameEvent(a, a), false);
  for (const t of ["analyst_rating", "other"]) assert.equal(sameEvent({ ...a, eventType: t }, { ...a, storyId: "news:2", eventType: t }), false);
  assert.equal(eventKey({ primary: null, eventType: "earnings_result" }), null);
});

test("dedupe: a duplicate reuses the analysis, makes no model call, no claims, and costs nothing", async () => {
  const store = tmpStore();
  const root = {
    v: 1,
    storyId: "news:1",
    summary: "Toll Brothers missed on earnings.",
    story: { kind: "news", headline: "Toll Brothers Q4 results", url: "https://example.com/a", publisher: "Wire", publishedAt: "2026-12-09T21:00:00Z", eventAt: "2026-12-09T21:00:00Z", primary: "TOL", symbols: ["TOL"] },
    claims: [{ ticker: "TOL" }],
    usage: { ...ZERO, costUsd: 0.07 },
    warnings: [],
  } as unknown as ProcessResult;
  const found: SameEventFound = {
    root: { processingId: "7", storyId: "news:1", at: "2026-12-09T21:00:00Z", result: root },
    story: { kind: "news", headline: "Toll Brothers stock sinks on EPS miss", url: "https://example.com/b", publisher: "Other", publishedAt: "2026-12-09T22:00:00Z", eventAt: "2026-12-09T22:00:00Z", primary: "TOL", symbols: ["TOL"] },
    info: { storyId: "news:2", primary: "TOL", eventType: "earnings_result", at: "2026-12-09T22:00:00Z" },
  };
  const { row } = await store.claim({ storyId: "news:2", sourceKey: "news_items:2", userId: null, model: "m", promptVersion: "v", trigger: "auto" });
  const asked: string[] = [];
  const out = await processAttempt(store, row.id, { pool: fakePool(), trigger: "auto", analyst: noModel, sameEvent: async (id) => (asked.push(id), found) });
  assert.equal(out, "done");
  assert.deepEqual(asked, ["news:2"]);
  const done = await store.find("news:2", "news_items:2");
  assert.equal(done?.status, "done");
  const r = done!.result!;
  assert.equal(r.storyId, "news:2");
  assert.equal(r.story.headline, "Toll Brothers stock sinks on EPS miss");
  assert.equal(r.summary, root.summary);
  assert.deepEqual(r.duplicateOf, { storyId: "news:1", processingId: "7", headline: "Toll Brothers Q4 results", at: "2026-12-09T21:00:00Z", url: "https://example.com/a", rule: DEDUPE_RULE });
  assert.deepEqual(r.claims, []);
  assert.equal(r.claimsBlocked, NO_CLAIMS);
  assert.equal(r.usage.costUsd, 0);
  assert.equal(done!.costUsd, 0);
});

// ---------------------------------------------------------------- 4. prompt caching

test("cache: one breakpoint, on the system prompt, with the 1-hour TTL; the story's material after it", async () => {
  let sent: Record<string, unknown> | null = null;
  const client = {
    beta: {
      messages: {
        stream: (params: Record<string, unknown>) => {
          sent = params;
          return { finalMessage: async () => ({ content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3290, cache_creation_input_tokens: 0 } }) };
        },
      },
    },
  } as unknown as Anthropic;
  const a = await opusAnalyst(client)("story material", "retry note");
  const p = sent as unknown as ReturnType<typeof opusParams> & { fallbacks: string; betas: string[] };
  assert.equal(p.model, "claude-opus-5-5");
  assert.equal(p.fallbacks, "default");
  assert.equal(p.system.length, 1);
  assert.equal(p.system[0]!.text, SYSTEM_PROMPT);
  assert.deepEqual(p.system[0]!.cache_control, { type: "ephemeral", ttl: "1h" });
  assert.equal(JSON.stringify(p).match(/cache_control/g)?.length, 1);
  assert.equal(p.messages[0]!.content, "story material\n\nretry note");
  assert.equal(a.usage.cacheReadTokens, 3290);
  // The batch request carries the same prefix, without the fallback batches do not take.
  const b = opusParams("story material") as Record<string, unknown>;
  assert.deepEqual(b.system, p.system);
  assert.equal("fallbacks" in b || "betas" in b, false);
});

test("cost: 1-hour cache writes at 2x input, batch results at half price", () => {
  assert.equal(opusCost({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1e6 }), 8);
  const u = { inputTokens: 5000, outputTokens: 2300, cacheReadTokens: 3290, cacheWriteTokens: 0 };
  assert.equal(opusCost(u, { batch: true }), opusCost(u) * BATCH_DISCOUNT);
});

// ---------------------------------------------------------------- 5. Message Batches

class MemQueue implements BatchQueue {
  rows: QueueRow[] = [];
  async enqueue(items: readonly { storyId: string; sourceKey: string; reason: BatchReason }[]) {
    let n = 0;
    for (const x of items) {
      if (this.rows.some((r) => r.storyId === x.storyId && (r.status === "queued" || r.status === "submitted"))) continue;
      this.rows.push({ id: String(this.rows.length + 1), ...x, status: "queued", batchId: null, customId: null, promptSha: null, replay: null });
      n++;
    }
    return n;
  }
  async queued(limit: number) {
    return this.rows.filter((r) => r.status === "queued").slice(0, limit);
  }
  async submitted() {
    return this.rows.filter((r) => r.status === "submitted");
  }
  async markSubmitted(list: readonly { id: string; customId: string; promptSha: string; replay: Replay }[], batchId: string) {
    for (const x of list) Object.assign(this.rows.find((r) => r.id === x.id)!, { status: "submitted", batchId, customId: x.customId, promptSha: x.promptSha, replay: x.replay });
  }
  async settle(id: string, status: "done" | "superseded" | "failed", fields: { processingId?: string | null; error?: string | null } = {}) {
    Object.assign(this.rows.find((r) => r.id === id)!, { status, error: fields.error ?? null });
  }
}

const summary = (): BatchSummary => ({ collected: 0, stored: 0, superseded: 0, failed: 0, waiting: 0, queued: 0, submitted: 0, direct: 0, batchId: null });

test("batch: queued stories are prepared without a model call and sent as one batch; the answer is stored at half price", async () => {
  const store = tmpStore();
  const queue = new MemQueue();
  await queue.enqueue([
    { storyId: "news:1", sourceKey: "news_items:1", reason: "holdings" },
    { storyId: "news:2", sourceKey: "news_items:2", reason: "backfill" },
    { storyId: "news:3", sourceKey: "news_items:3", reason: "holdings" },
  ]);
  assert.equal(await queue.enqueue([{ storyId: "news:1", sourceKey: "news_items:1", reason: "holdings" }]), 0); // never twice
  // news:3 was opened (processed live) after it was queued.
  await store.claim({ storyId: "news:3", sourceKey: "news_items:3", userId: null, model: "m", promptVersion: "v" });
  const created: Parameters<BatchClient["create"]>[0][] = [];
  let status = "in_progress";
  const answer = { content: [{ type: "text", text: '{"ok":true}' }], stop_reason: "end_turn", usage: { input_tokens: 5000, output_tokens: 2300, cache_read_input_tokens: 3290, cache_creation_input_tokens: 0 } };
  const batches: BatchClient = {
    create: async (body) => (created.push(body), { id: "msgbatch_1" }),
    retrieve: async (id) => ({ id, processing_status: status }),
    results: async () =>
      (async function* (): AsyncGenerator<BatchResultLine> {
        yield { custom_id: "nps-1", result: { type: "succeeded", message: answer } };
        yield { custom_id: "nps-2", result: { type: "expired" } };
      })(),
  };
  const pick = { ticker: "TOL", usage: { ...ZERO, costUsd: 0.0001 } };
  const liveCalls: string[] = [];
  const deps = {
    pool: fakePool(),
    store,
    queue,
    batches,
    live: (async (u: string) => (liveCalls.push(u), { json: {}, stopReason: "end_turn", usage: ZERO })) as Analyst,
    picker: async () => pick,
    sameEvent: null,
    prepare: async (row: QueueRow, step0: { picker?: (x: { headline: string; body: string; tagged: string[] }) => Promise<unknown> }) => {
      await step0.picker?.({ headline: "h", body: "b", tagged: [] });
      return { user: `material of ${row.storyId}` };
    },
    attempt: (async (st, id, d) => {
      // The pipeline's model call, as analyzeStory makes it: the batch's answer for the same user message.
      const row = (await st.start(id))!;
      const user = `material of ${row.storyId}`;
      const got = await d.analyst!(user);
      const picked = await d.picker!({ headline: "h", body: "b", tagged: [] });
      assert.equal(picked.ticker, "TOL"); // step zero replayed, not asked again
      await st.finish(id, { result: { storyId: row.storyId, usage: got.usage, claims: [] } as unknown as ProcessResult, usage: got.usage, timings: {}, claims: [] });
      return "done";
    }) as typeof processAttempt,
  };
  const s = summary();
  await submitQueued(deps, s);
  assert.equal(created.length, 1);
  assert.deepEqual(created[0]!.requests.map((r) => r.custom_id), ["nps-1", "nps-2"]);
  assert.equal(created[0]!.requests[0]!.params.messages[0]!.content, "material of news:1");
  assert.deepEqual(created[0]!.requests[0]!.params.system[0]!.cache_control, { type: "ephemeral", ttl: "1h" });
  assert.equal("fallbacks" in created[0]!.requests[0]!.params, false);
  assert.deepEqual(queue.rows.map((r) => r.status), ["submitted", "submitted", "superseded"]);
  assert.equal(queue.rows[0]!.promptSha, promptSha("material of news:1"));
  assert.deepEqual(queue.rows[0]!.replay?.pick, pick);
  assert.equal(await store.find("news:1", "news_items:1"), null); // nothing claimed while the batch runs

  // Still running: nothing happens, no sleep.
  const s2 = summary();
  await collectBatches(deps, s2);
  assert.equal(s2.waiting, 2);
  status = "ended";
  const s3 = summary();
  await collectBatches(deps, s3);
  assert.deepEqual([s3.stored, s3.failed], [1, 1]);
  assert.deepEqual(queue.rows.map((r) => r.status), ["done", "failed", "superseded"]);
  const done = await store.find("news:1", "news_items:1");
  assert.equal(done?.status, "done");
  assert.equal(done?.trigger, "auto");
  const full = opusCost({ inputTokens: 5000, outputTokens: 2300, cacheReadTokens: 3290, cacheWriteTokens: 0 });
  assert.ok(Math.abs(done!.costUsd - full / 2) < 1e-9);
  assert.deepEqual(liveCalls, []);
});

test("batch: an answer is used only for the same material; a retry goes live; step zero replays in order", async () => {
  const answer = { json: { a: 1 }, stopReason: "end_turn", usage: ZERO };
  const live: string[] = [];
  const an = batchAnalyst(answer, promptSha("m1"), async (u, n) => (live.push(`${u}|${n}`), answer));
  assert.equal(await an("m1"), answer);
  await an("m1", "fix it");
  assert.deepEqual(live, ["m1|fix it"]);
  await assert.rejects(batchAnalyst(answer, promptSha("m1"), null)("m2"), /material changed/);

  const rec = recording(async () => ({ ticker: "A", usage: ZERO }), async () => ({ json: { label: "new" }, usage: ZERO }));
  await rec.picker!({ headline: "", body: "", tagged: [] });
  await rec.origin!({ system: "", schema: {}, user: "" });
  const rep = replaying(JSON.parse(JSON.stringify(rec.replay)) as Replay);
  assert.equal((await rep.picker({ headline: "", body: "", tagged: [] })).ticker, "A");
  assert.deepEqual((await rep.origin({ system: "", schema: {}, user: "" })).json, { label: "new" });
  await assert.rejects(rep.origin({ system: "", schema: {}, user: "" }), /no recorded origin/);
});

// ---------------------------------------------------------------- 6. no directional hypotheses

test("directions: a linked company's learned sign is dropped; a stated effect and the primary's direction stay", () => {
  const base = { name: null, channel: "other", reason: "r", graph: null, evidence: null } as const;
  const record = { n: 40, sameSign: 0.8, meanResponse: 0.01, label: "x" };
  const out = statedDirections([
    { ...base, ticker: "TOL", link: "primary", role: "primary", direction: "down", history: null },
    { ...base, ticker: "LEN", link: "graph", role: "peer", direction: "down", history: record },
    { ...base, ticker: "DHI", link: "graph", role: "customer", direction: "down", history: null, effectStated: true, evidence: { quote: "D.R. Horton lost the contract", source: "s1" } },
  ] as unknown as AffectedCompany[]);
  assert.equal(out[0]!.direction, "down");
  assert.equal(out[1]!.direction, "unclear");
  assert.notEqual(out[1]!.directionBasis, "record");
  assert.equal(out.some((x) => x.directionBasis === "record"), false);
});

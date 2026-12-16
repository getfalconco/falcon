// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/member.test.ts
// Members opening a story's analysis (POST /api/news/process/open, server.ts openForMember): each story runs
// once and is read by everyone, 10 runs a member a day, the members' own $5 cap apart from the admin's $10;
// discarded batch answers logged (double pay); linked companies carry no direction label. No model is called.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type pg from "pg";
import { collectBatches, type BatchClient, type BatchQueue, type BatchReason, type BatchSummary, type QueueRow, type Replay } from "./batch.ts";
import { opusCost } from "./prompt.ts";
import type { processAttempt } from "./run.ts";
import { DAILY_CAP_USD, USER_CAP_TEXT, USER_DAILY_CAP_USD, USER_DAILY_OPENS, USER_LIMIT_TEXT, dailyCap, openForMember, readProcessing, startProcessing, userDailyCap } from "./server.ts";
import { FileProcessStore, MEMBER_USAGE_SQL, PgProcessStore, memberRefusal, type ProcessStore } from "./store.ts";
import { affectedText, pricedIn } from "./summary.ts";
import type { ProcessResult, Usage } from "./types.ts";
import { storyLabels } from "../../stock/news.ts";

const tmpStore = () => new FileProcessStore(fs.mkdtempSync(path.join(os.tmpdir(), "news-process-member-")));
const ZERO: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };

/** A pool that answers by the SQL's text: every story is mid impact unless `impact` says otherwise, and every row is stored. */
const fakePool = (impact: (storyId: string) => string = () => "mid") =>
  ({
    query: async (sql: string, params: unknown[] = []) => {
      if (/from public\.news_classifications/.test(sql)) return { rows: [{ impact: impact(String(params[0])) }], rowCount: 1 };
      if (/^select 1 from public\.news_(items|filings)/.test(sql)) return { rows: [{}], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  }) as unknown as pg.Pool;

const dispatcher = () => {
  const sent: string[] = [];
  return { sent, dispatch: async (id: string) => void sent.push(id) };
};

/** Finishes an attempt at `cost` dollars, as the worker would. */
async function finishAt(store: ProcessStore, id: string, cost: number) {
  await store.start(id);
  await store.finish(id, { result: { usage: { ...ZERO, costUsd: cost }, claims: [] } as unknown as ProcessResult, usage: { ...ZERO, costUsd: cost }, timings: {}, claims: [] });
}

// ---------------------------------------------------------------- caps and limits

test("caps: the admin's $10 and the members' $5 are separate defaults, each with its own variable", () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = [env.NEWS_PROCESS_DAILY_CAP_USD, env.NEWS_PROCESS_USER_DAILY_CAP_USD];
  try {
    delete env.NEWS_PROCESS_DAILY_CAP_USD;
    delete env.NEWS_PROCESS_USER_DAILY_CAP_USD;
    assert.equal(DAILY_CAP_USD, 10);
    assert.equal(USER_DAILY_CAP_USD, 5);
    assert.equal(USER_DAILY_OPENS, 10);
    assert.equal(dailyCap(), 10);
    assert.equal(userDailyCap(), 5);
    env.NEWS_PROCESS_USER_DAILY_CAP_USD = "7";
    assert.equal(userDailyCap(), 7);
    assert.equal(dailyCap(), 10, "the member variable never moves the admin cap");
  } finally {
    env.NEWS_PROCESS_DAILY_CAP_USD = saved[0];
    env.NEWS_PROCESS_USER_DAILY_CAP_USD = saved[1];
    if (saved[0] === undefined) delete env.NEWS_PROCESS_DAILY_CAP_USD;
    if (saved[1] === undefined) delete env.NEWS_PROCESS_USER_DAILY_CAP_USD;
  }
});

test("limits: 10 runs a member, then the members' $5 with $0.10 set aside per run in flight", () => {
  const l = { perUser: 10, capUsd: 5, reserveUsd: 0.1 };
  assert.equal(memberRefusal({ opens: 9, spentUsd: 0, inFlight: 0 }, l), null);
  assert.equal(memberRefusal({ opens: 10, spentUsd: 0, inFlight: 0 }, l), "user_limit");
  assert.equal(memberRefusal({ opens: 0, spentUsd: 4.95, inFlight: 0 }, l), null);
  assert.equal(memberRefusal({ opens: 0, spentUsd: 4.95, inFlight: 1 }, l), "cap");
  assert.equal(memberRefusal({ opens: 0, spentUsd: 5, inFlight: 0 }, l), "cap");
});

// ---------------------------------------------------------------- one run, read by everyone

test("open: a mid story never processed starts once for the member; everyone after reads the same attempt for free", async () => {
  const store = tmpStore();
  const pool = fakePool();
  const { sent, dispatch } = dispatcher();
  const a = await openForMember(pool, store, { storyId: "news:1" }, "u1", dispatch);
  assert.ok(a.ok && a.started && a.view.status === "pending");
  const b = await openForMember(pool, store, { storyId: "news:1" }, "u2", dispatch);
  assert.ok(b.ok && !b.started && b.view.status === "pending");
  assert.equal(sent.length, 1);
  const row = (await store.find("news:1", "news_items:1"))!;
  await finishAt(store, row.id, 0.06);
  const c = await openForMember(pool, store, { storyId: "news:1" }, "u3", dispatch);
  assert.ok(c.ok && !c.started && c.view.status === "done");
  assert.equal(sent.length, 1);
  // Only the open that started the run counts: u2 and u3 opened for free.
  for (let i = 0; i < USER_DAILY_OPENS; i++) assert.ok((await openForMember(pool, store, { storyId: `news:${100 + i}` }, "u2", dispatch)).ok);
});

test("open: peek only reads; high and low stories never start; a failed attempt is not retried from here", async () => {
  const store = tmpStore();
  const { sent, dispatch } = dispatcher();
  const peek = await openForMember(fakePool(), store, { storyId: "news:2" }, "u1", dispatch, { peek: true });
  assert.ok(peek.ok && peek.view.status === "none");
  for (const impact of ["high", "low", "none"]) {
    const out = await openForMember(fakePool(() => impact), store, { storyId: `news:${({ high: 51, low: 52, none: 53 } as Record<string, number>)[impact]}` }, "u1", dispatch);
    assert.ok(out.ok && !out.started && out.view.status === "none");
  }
  const { row } = await store.claim({ storyId: "news:3", sourceKey: "news_items:3", userId: null, model: "m", promptVersion: "v" });
  await store.fail(row.id, "boom", null, {});
  const failed = await openForMember(fakePool(), store, { storyId: "news:3" }, "u1", dispatch);
  assert.ok(failed.ok && !failed.started && failed.view.status === "failed");
  assert.equal(sent.length, 0);
});

test("open: the 11th new run of a member in 24 hours is refused with a clear message; another member still opens", async () => {
  const store = tmpStore();
  const pool = fakePool();
  const { sent, dispatch } = dispatcher();
  for (let i = 0; i < USER_DAILY_OPENS; i++) {
    const out = await openForMember(pool, store, { storyId: `news:${i + 1}` }, "u1", dispatch);
    assert.ok(out.ok && out.started);
    await finishAt(store, (await store.find(`news:${i + 1}`, `news_items:${i + 1}`))!.id, 0.01);
  }
  const refused = await openForMember(pool, store, { storyId: "news:99" }, "u1", dispatch);
  assert.deepEqual(refused, { ok: false, status: 429, error: USER_LIMIT_TEXT, refused: "user_limit" });
  assert.match(USER_LIMIT_TEXT, /10 new analyses/);
  assert.doesNotMatch(USER_LIMIT_TEXT + USER_CAP_TEXT, /—|·/);
  assert.equal(await store.find("news:99", "news_items:99"), null);
  // A story already analyzed still opens for the member at the limit.
  assert.ok((await openForMember(pool, store, { storyId: "news:1" }, "u1", dispatch)).ok);
  const other = await openForMember(pool, store, { storyId: "news:99" }, "u2", dispatch);
  assert.ok(other.ok && other.started);
  assert.equal(sent.length, USER_DAILY_OPENS + 1);
});

test("caps: members' $5 is apart from the admin's $10; neither one's spend stops the other", async () => {
  const store = tmpStore();
  const pool = fakePool();
  const { dispatch } = dispatcher();
  // Members spend $5.00 (three members, so no one hits the 10 a day).
  for (const [i, user] of ["u1", "u2", "u3"].entries()) {
    const out = await openForMember(pool, store, { storyId: `news:${i + 1}` }, user, dispatch);
    assert.ok(out.ok && out.started);
    await finishAt(store, (await store.find(`news:${i + 1}`, `news_items:${i + 1}`))!.id, 5 / 3);
  }
  assert.ok(Math.abs((await store.spentLast24h("manual", "member")) - 5) < 1e-9);
  assert.equal(await store.spentLast24h("manual", "admin"), 0);
  const capped = await openForMember(pool, store, { storyId: "news:10" }, "u4", dispatch);
  assert.deepEqual(capped, { ok: false, status: 429, error: USER_CAP_TEXT, refused: "cap" });
  // The admin's click and card open still run: members' spend is not on the admin's cap.
  const click = await startProcessing(pool, store, { kind: "news", id: 20 }, null, dispatch);
  assert.ok(click.ok && click.started);
  const card = await readProcessing(pool, store, { storyId: "news:21" }, dispatch, { open: true });
  assert.equal(card?.status, "pending");
  await finishAt(store, (await store.find("news:20", "news_items:20"))!.id, 10);
  // The admin at $10 is stopped; that spend does not count against members (a fresh store at members' $0).
  const stopped = await startProcessing(pool, store, { kind: "news", id: 22 }, null, dispatch);
  assert.ok(!stopped.ok && stopped.status === 429);
  const fresh = tmpStore();
  const { row } = await fresh.claim({ storyId: "news:30", sourceKey: "news_items:30", userId: null, model: "m", promptVersion: "v" });
  await finishAt(fresh, row.id, 10);
  const member = await openForMember(pool, fresh, { storyId: "news:31" }, "u1", dispatch);
  assert.ok(member.ok && member.started);
});

test("store: the Postgres member claim locks, counts from news_processing.requested_by, and refuses without inserting", async () => {
  const sqls: string[] = [];
  let released = false;
  const client = {
    query: async (sql: string) => {
      sqls.push(sql);
      if (sql === MEMBER_USAGE_SQL) return { rows: [{ opens: 10, spent: 0.5, in_flight: 0 }] };
      return { rows: [] };
    },
    release: () => void (released = true),
  };
  const store = new PgProcessStore({ connect: async () => client } as unknown as pg.Pool);
  const out = await store.claimForMember({ storyId: "news:1", sourceKey: "news_items:1", userId: "00000000-0000-0000-0000-000000000001", model: "m", promptVersion: "v" }, { perUser: 10, capUsd: 5, reserveUsd: 0.1 });
  assert.deepEqual(out, { refused: "user_limit", usage: { opens: 10, spentUsd: 0.5, inFlight: 0 } });
  assert.equal(sqls[0], "begin");
  assert.match(sqls[1]!, /pg_advisory_xact_lock/);
  assert.match(MEMBER_USAGE_SQL, /requested_by = \$1::uuid/);
  assert.match(MEMBER_USAGE_SQL, /requested_by is not null/);
  assert.equal(sqls.some((s) => /insert into public\.news_processing/.test(s)), false);
  assert.equal(sqls.at(-1), "commit");
  assert.ok(released);
});

test("store: a missing table or column makes the member claim throw (the route refuses with 503, nothing runs uncapped)", async () => {
  const client = {
    query: async (sql: string) => {
      if (sql === MEMBER_USAGE_SQL) throw Object.assign(new Error('column "requested_by" does not exist'), { code: "42703" });
      return { rows: [] };
    },
    release: () => undefined,
  };
  const pool = Object.assign(fakePool(), { connect: async () => client }) as unknown as pg.Pool;
  const { sent, dispatch } = dispatcher();
  await assert.rejects(openForMember(pool, new PgProcessStore(pool), { storyId: "news:1" }, "u1", dispatch), /requested_by/);
  assert.equal(sent.length, 0);
});

// ---------------------------------------------------------------- double pay

class MemQueue implements BatchQueue {
  rows: (QueueRow & { error?: string | null; processingId?: string | null; discardedCostUsd?: number | null })[] = [];
  async enqueue(items: readonly { storyId: string; sourceKey: string; reason: BatchReason }[]) {
    for (const x of items) this.rows.push({ id: String(this.rows.length + 1), ...x, status: "queued", batchId: null, customId: null, promptSha: null, replay: null });
    return items.length;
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
  async settle(id: string, status: "done" | "superseded" | "failed", fields: { processingId?: string | null; error?: string | null; discardedCostUsd?: number | null } = {}) {
    Object.assign(this.rows.find((r) => r.id === id)!, { status, ...fields });
  }
}

test("double pay: a story opened while its batch ran keeps the live result; the paid batch answer is discarded and logged with its cost", async () => {
  const store = tmpStore();
  const queue = new MemQueue();
  await queue.enqueue([{ storyId: "news:7", sourceKey: "news_items:7", reason: "holdings" }]);
  await queue.markSubmitted([{ id: "1", customId: "nps-1", promptSha: "x", replay: { pick: null, origin: [] } }], "msgbatch_9");
  // A member opened it live meanwhile.
  const { dispatch } = dispatcher();
  const live = await openForMember(fakePool(), store, { storyId: "news:7" }, "u1", dispatch);
  assert.ok(live.ok && live.started);
  const usage = { input_tokens: 5000, output_tokens: 2300, cache_read_input_tokens: 3290, cache_creation_input_tokens: 0 };
  const batches: BatchClient = {
    create: async () => ({ id: "unused" }),
    retrieve: async (id) => ({ id, processing_status: "ended" }),
    results: async () =>
      (async function* () {
        yield { custom_id: "nps-1", result: { type: "succeeded", message: { content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", usage } } };
      })(),
  };
  const logs: string[] = [];
  const s: BatchSummary = { collected: 0, stored: 0, superseded: 0, failed: 0, waiting: 0, queued: 0, submitted: 0, direct: 0, batchId: null };
  const attempt = (async () => {
    throw new Error("the batch answer must not be stored");
  }) as unknown as typeof processAttempt;
  await collectBatches({ pool: fakePool(), store, queue, batches, live: null, sameEvent: null, log: (l) => logs.push(l), attempt }, s);
  const cost = opusCost({ inputTokens: 5000, outputTokens: 2300, cacheReadTokens: 3290, cacheWriteTokens: 0 }, { batch: true });
  const row = queue.rows[0]!;
  assert.equal(row.status, "superseded");
  assert.ok(Math.abs(row.discardedCostUsd! - cost) < 1e-12);
  assert.equal(row.processingId, (await store.find("news:7", "news_items:7"))!.id);
  assert.equal(s.doublePaid, 1);
  assert.ok(Math.abs(s.discardedUsd! - cost) < 1e-12);
  assert.match(logs.join("\n"), new RegExp(`double pay: story=news:7 batch=msgbatch_9 discarded=\\$${cost.toFixed(4).replace(".", "\\.")} live_attempt=`));
  // The live attempt is the one kept.
  assert.equal((await store.find("news:7", "news_items:7"))!.trigger, "manual");
});

// ---------------------------------------------------------------- direction labels

test("directions: only the story's own company keeps a direction, worded as what the news says", () => {
  const cls = { impact: "mid", affected: [{ ticker: "OPENAI", role: "primary", direction: "positive" }, { ticker: "ANT", role: "competitor", direction: "negative" }] };
  // A linked company learned from the record no longer shows a direction.
  assert.equal(storyLabels("ANT", cls, { affected: [{ ticker: "ANT", link: "graph", direction: "negative", directionBasis: "record" }] }).direction, null);
  assert.equal(storyLabels("ANT", cls, { affected: [{ ticker: "ANT", link: "graph", direction: "negative", directionBasis: "stated" }] }).direction, null);
  // The primary keeps it, from the processing or the classification.
  assert.equal(storyLabels("OPENAI", cls, { affected: [{ ticker: "OPENAI", link: "primary", direction: "negative", directionBasis: "primary" }] }).direction, "negative");
  assert.equal(storyLabels("OPENAI", cls, null).direction, "positive");

  const primary = { ticker: "NTAP", link: "primary", role: "primary", direction: "positive" };
  const linked = { ticker: "LITE", link: "graph", role: "supplier", direction: "negative" };
  assert.equal(affectedText({ affected: [primary, linked] } as unknown as ProcessResult), "NTAP (news reads positive), LITE (supplier)");
  const story = { primary: "NTAP" } as ProcessResult["story"];
  const move = (a: number) => ({ ticker: "NTAP", etf: "XLK", refDate: "2026-12-01", status: "ok", abnormalReturn: a });
  const up = pricedIn({ story, affected: [primary], market: { sessionsSinceNews: 2, moves: [move(0.05)] } } as unknown as ProcessResult);
  const against = pricedIn({ story, affected: [primary], market: { sessionsSinceNews: 2, moves: [move(-0.05)] } } as unknown as ProcessResult);
  assert.match(up, /the way the news reads/);
  assert.match(against, /against what the news says/);
  assert.doesNotMatch(up + against, /expected/);
});

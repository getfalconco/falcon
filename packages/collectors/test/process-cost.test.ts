// One analysis per event, the cached system prompt, the budget. Every model here is a mock.
import assert from "node:assert/strict";
import test from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { SpendGuard } from "../src/shared/spend.ts";
import { withinBudget } from "../src/shared/anthropic.ts";
import type { Story } from "../src/analysis/classify/stories.ts";
import { DEDUPE_RULE, duplicateResult, eventKey, findSameEvent, sameEvent, type SameEventFound } from "../src/analysis/process/dedupe.ts";
import { SYSTEM_PROMPT, opusCost } from "../src/analysis/process/prompt.ts";
import { NO_CLAIMS, opusAnalyst, opusParams, processStories, statedDirections, type Analyst } from "../src/analysis/process/run.ts";
import type { AffectedCompany, ProcessResult, Usage } from "../src/analysis/process/types.ts";

const ZERO: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };

// ---------------------------------------------------------------- dedupe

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

test("dedupe: a duplicate reuses the analysis, no claims, and costs nothing", () => {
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
    root: { storyId: "news:1", at: "2026-12-09T21:00:00Z", result: root },
    story: { kind: "news", headline: "Toll Brothers stock sinks on EPS miss", url: "https://example.com/b", publisher: "Other", publishedAt: "2026-12-09T22:00:00Z", eventAt: "2026-12-09T22:00:00Z", primary: "TOL", symbols: ["TOL"] },
    info: { storyId: "news:2", primary: "TOL", eventType: "earnings_result", at: "2026-12-09T22:00:00Z" },
  };
  const r = duplicateResult(found, { trigger: "manual", processedAt: "2026-12-09T23:00:00Z", claimsNote: NO_CLAIMS });
  assert.equal(r.storyId, "news:2");
  assert.equal(r.story.headline, "Toll Brothers stock sinks on EPS miss");
  assert.equal(r.summary, root.summary);
  assert.deepEqual(r.duplicateOf, { storyId: "news:1", headline: "Toll Brothers Q4 results", at: "2026-12-09T21:00:00Z", url: "https://example.com/a", rule: DEDUPE_RULE });
  assert.deepEqual(r.claims, []);
  assert.equal(r.claimsBlocked, NO_CLAIMS);
  assert.equal(r.usage.costUsd, 0);
  const first = { info: { storyId: "news:1", primary: "TOL", eventType: "earnings_result", at: "2026-12-09T21:00:00Z" }, result: { ...root, processedAt: "2026-12-09T21:30:00Z" } };
  assert.equal(findSameEvent(found.info, found.story, [first])?.root.storyId, "news:1");
  assert.equal(findSameEvent(found.info, found.story, [{ ...first, result: { ...first.result, duplicateOf: r.duplicateOf } }]), null, "a duplicate is never a root");
});

// ---------------------------------------------------------------- prompt caching

test("cache: one breakpoint, on the system prompt, with the 1-hour TTL; the story's material after it", async () => {
  let sent: Record<string, unknown> | null = null;
  const client = {
    messages: {
      stream: (params: Record<string, unknown>) => {
        sent = params;
        return { finalMessage: async () => ({ content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3290, cache_creation_input_tokens: 0 } }) };
      },
    },
  } as unknown as Anthropic;
  const guard = new SpendGuard(1);
  const a = await opusAnalyst(client, guard)("story material", "retry note");
  const p = sent as unknown as ReturnType<typeof opusParams>;
  assert.equal(p.model, "claude-opus-5-5");
  assert.equal(p.system.length, 1);
  assert.equal(p.system[0]!.text, SYSTEM_PROMPT);
  assert.deepEqual(p.system[0]!.cache_control, { type: "ephemeral", ttl: "1h" });
  assert.equal(JSON.stringify(p).match(/cache_control/g)?.length, 1);
  assert.equal(p.messages[0]!.content, "story material\n\nretry note");
  assert.equal(a.usage.cacheReadTokens, 3290);
  // The guard keeps the real price, not the reservation.
  assert.ok(Math.abs(guard.spentUsd - a.usage.costUsd) < 1e-9);
  // Without room for the worst case (16,000 output tokens) nothing is sent.
  sent = null;
  await assert.rejects(opusAnalyst(client, new SpendGuard(0.1))("story material"), /refused/);
  assert.equal(sent, null);
});

test("cost: 1-hour cache writes at 2x input", () => {
  assert.equal(opusCost({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1e6 }), 8);
});

// ---------------------------------------------------------------- a run

const EVENT = "2026-12-04T13:00:00.000Z";
const TEXT = "On December 4, 2026, the Company entered into a License Agreement with Northwind Pharma AG. Under the agreement the Company will receive an upfront payment of $25.0 million.";
const story = (id: number, over: Partial<Story> = {}): Story => ({
  id: `filing:${id}`,
  kind: "filing",
  headline: "CAPN 8-K: Entry into a Material Agreement",
  body: "",
  source: "SEC EDGAR",
  url: `https://www.sec.gov/Archives/edgar/data/1133869/00011338692600001${id}/0001133869-26-00001${id}-index.htm`,
  form: "8-K",
  items: ["1.01"],
  symbols: ["CAPN"],
  eventAt: EVENT,
  eventAtBasis: "sec_acceptance",
  publishedAt: EVENT,
  prefilter: null,
  sources: [],
  primary: "CAPN",
  ...over,
});
const doc = (id: number) => [{ type: "8-K", description: "", url: `https://www.sec.gov/Archives/edgar/data/1133869/00011338692600001${id}/a8k.htm` }];
const label = { event_type: "m_and_a" as const, affected: [{ ticker: "CAPN", role: "primary" as const, direction: "positive" as const, channel: "capital" as const }] };
const ANSWER = {
  event_type: "m_and_a",
  summary: "The company licensed a drug to Northwind Pharma.",
  what_is_new: "A license deal with an upfront payment.",
  surprise_line: "No expectation to compare with.",
  facts: [{ kind: "number", label: "Upfront payment", value: "$25.0 million", source: "s1", quote: "the Company will receive an upfront payment of $25.0 million" }],
  surprise: { verdict: "no_expectation", versus_consensus: "No consensus available.", versus_guidance: "No prior guidance available." },
  affected: [{ ticker: "CAPN", link_type: "primary", role: "primary", direction: "positive", channel: "capital", reason: "An upfront payment funds the program.", evidence_source: "", evidence_quote: "" }],
  watch_notes: [],
};
const data = { universe: { tickers: new Set(["CAPN"]), names: new Map([["CAPN", "Capricor Therapeutics, Inc."]]), cikOf: new Map([["CAPN", "1133869"]]) } };

test("processStories: rows in, one analysis per event out, the budget held", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url instanceof Request ? url.url : url);
    if (u.endsWith("/a8k.htm")) return new Response(`<html><body><p>Item 1.01 Entry into a Material Definitive Agreement.</p><p>${TEXT}</p></body></html>`, { headers: { "content-type": "text/html" } });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  let calls = 0;
  const models = (guard: SpendGuard): { analyst: Analyst } => ({
    analyst: () => withinBudget(guard, "one analysis", 0.4, async () => (calls++, { value: { json: ANSWER, stopReason: "end_turn", usage: { ...ZERO, costUsd: 0.1 } }, costUsd: 0.1 })),
  });
  try {
    const inputs = [
      { story: story(1), label, documents: doc(1) },
      { story: story(2, { eventAt: "2026-12-04T15:00:00.000Z", publishedAt: "2026-12-04T15:00:00.000Z" }), label, documents: doc(2) },
      { story: story(3, { eventAt: "2026-12-05T15:00:00.000Z", publishedAt: "2026-12-05T15:00:00.000Z" }), label, documents: doc(3) },
    ];
    const r = await processStories(inputs, { data, env: {}, maxUsd: 0.45, models });
    assert.equal(calls, 1);
    assert.equal(r.failed.length, 0);
    assert.equal(r.results.length, 2, "the second story is the same event; the third would pass the budget");
    assert.equal(r.results[1]!.result.duplicateOf?.storyId, "filing:1");
    assert.equal(r.stoppedBy, "budget");
    assert.ok(Math.abs(r.costUsd - 0.1) < 1e-9);
    const first = r.results[0]!.result;
    assert.equal(first.facts[0]!.status, "verified");
    assert.equal(first.affected[0]!.ticker, "CAPN");
    assert.match(first.watch.note, /No calendar was given/);
    // An earlier run's analysis is reused, not bought again.
    const again = await processStories([inputs[0]!].map((x) => ({ ...x, story: { ...x.story, id: "filing:9" } })), { data, env: {}, maxUsd: 0, models, previous: r.results });
    assert.equal(calls, 1);
    assert.equal(again.results[0]!.result.duplicateOf?.storyId, "filing:1");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("processStories: a free model writes what Claude cannot be had for, marked, checked and never reused by a later run", async (t) => {
  let claudeUp = false;
  let left = 50;
  const free: string[] = [];
  let claude = 0;
  t.mock.method(globalThis, "fetch", (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    if (u.endsWith("/a8k.htm")) return new Response(`<html><body><p>${TEXT}</p></body></html>`, { headers: { "content-type": "text/html" } });
    if (u.endsWith("/api/v1/key")) return Response.json({ data: { free_model_daily_requests: { remaining: left } } });
    if (u.includes("openrouter.ai")) {
      const model = (JSON.parse(String(init?.body)) as { model: string }).model;
      free.push(model);
      // The first model's answer has a verdict that is not in the list.
      const answer = model === "one/alpha:free" ? { ...ANSWER, surprise: { ...ANSWER.surprise, verdict: "great" } } : ANSWER;
      return Response.json({ model, provider: "Invented Host", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 9, completion_tokens: 9, cost: 0 } });
    }
    if (u.includes("anthropic.com")) {
      claude++;
      if (!claudeUp) return Response.json({ type: "error", error: { type: "authentication_error", message: "no" } }, { status: 401 });
      const events = [
        { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(ANSWER) } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } },
        { type: "message_stop" },
      ];
      return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    }
    return new Response("", { status: 404 });
  }) as typeof fetch);
  const env = { ANTHROPIC_API_KEY: "invented", OPENROUTER_API_KEY: "invented", OPENROUTER_FREE_MODELS: "one/alpha:free,two/beta:free" };
  const input = { story: story(1), label, documents: doc(1) };

  const first = await processStories([input], { data, env, maxUsd: 1 });
  assert.deepEqual(free, ["one/alpha:free", "two/beta:free"]);
  const a = first.results[0]!.result;
  assert.deepEqual([a.model, a.service, a.host, a.usage.costUsd], ["two/beta:free", "openrouter", "Invented Host", 0]);
  assert.deepEqual([first.fallback?.requests, first.fallback?.rejected, first.costUsd], [2, 1, 0]);

  // Claude is back: the free analysis is not reused, and `claudeOnly` asks no free model.
  claudeUp = true;
  const again = await processStories([input], { data, env, maxUsd: 1, previous: first.results, claudeOnly: true });
  assert.deepEqual([again.results[0]!.result.model, again.results[0]!.result.service], ["claude-opus-5-5", undefined]);
  assert.ok(again.costUsd > 0);
  assert.equal(free.length, 2);
  // One of Claude's is reused, as before.
  assert.equal((await processStories([{ ...input, story: { ...input.story, id: "filing:9" } }], { data, env, maxUsd: 1, previous: again.results })).costUsd, 0);

  // Neither service: every story stays undone, and the run ends once that is sure.
  claudeUp = false;
  left = 0;
  claude = 0;
  const days = [1, 2, 3, 4, 5].map((n) => ({ story: story(n, { eventAt: `2026-12-${10 + n}T15:00:00.000Z`, publishedAt: `2026-12-${10 + n}T15:00:00.000Z` }), label, documents: doc(n) }));
  const none = await processStories(days, { data, env, maxUsd: 1 });
  assert.equal(none.results.length, 0);
  assert.equal(none.failed.length, 3);
  assert.equal(claude, 3);
  assert.equal(none.stoppedBy, "no_service");
  assert.match(none.failed[0]!.error, /Anthropic: HTTP 401.*OpenRouter: today's free requests/);
  assert.equal(free.length, 2);
});

// ---------------------------------------------------------------- no directional hypotheses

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

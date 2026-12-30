import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { classifyStory, haikuClassifier, messageParams, preferClaude, HAIKU_PRICE, type ClassificationRecord } from "../src/analysis/classify/classify.ts";
import { classifyNews, impactRuleAdjuster, type ArticleInput } from "../src/analysis/classify/run.ts";
import { haikuOrigin } from "../src/analysis/process/origin.ts";
import { haikuPrimary, opusAnalyst, opusParams } from "../src/analysis/process/run.ts";
import { measureLabels } from "../src/analysis/score/measure.ts";
import { worstCaseUsd } from "../src/shared/anthropic.ts";
import { ClaudeOrFree, NoServiceError, SWITCH_AFTER, TRY_CLAUDE_MS, claudeUnavailable } from "../src/shared/fallback.ts";
import { FREE_MODELS, FreeModelClient, NoFreeAnswer, assertFreeModel, chatBody, freeModels } from "../src/shared/openrouter.ts";
import { BudgetError, SpendGuard } from "../src/shared/spend.ts";

// Every request here goes to an invented transport; nothing leaves the machine.

const CLAUDE_KEY = "sk-ant-invented-secret";
const FREE_KEY = "sk-or-invented-secret";
const [A, B, C] = ["one/alpha:free", "two/beta:free", "three/gamma:free"] as const;

const LABEL = { summary: "Northwind raised its outlook.", event_type: "guidance_change", affected: [], impact: "mid", confidence: "high" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const claudeOk = (label: unknown = LABEL) => json({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: JSON.stringify(label) }], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } });
const claudeError = (status: number, message = "no") => json({ type: "error", error: { type: "api_error", message } }, status);
const freeOk = (model: string, over: Record<string, unknown> = {}, label: unknown = LABEL) =>
  json({ model, provider: "Invented Host", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(label) } }], usage: { prompt_tokens: 900, completion_tokens: 80, cost: 0, is_byok: false }, ...over });
const freeError = (status: number, code?: string, headers: Record<string, string> = {}) => json({ error: { code: status, message: `about the prompt ${FREE_KEY}`, metadata: { provider_error_code: code, raw: "Northwind" } } }, status, headers);

type Sent = { to: "claude" | "free" | "key"; model: string; body: Record<string, unknown> };

/** Both services behind one fetch, a clock that only moves when something sleeps, and everything that was sent. */
function world(opts: { claude?: (n: number) => Response | Promise<Response>; free?: (model: string, n: number) => Response | Promise<Response>; remaining?: number | null; maxUsd?: number; models?: string[] } = {}) {
  const sent: Sent[] = [];
  const logs: string[] = [];
  let clock = Date.parse("2026-12-30T12:00:00Z");
  const count = (to: Sent["to"]) => sent.filter((s) => s.to === to).length;
  const fetchIt = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const to = u.includes("anthropic.com") ? "claude" : u.endsWith("/key") ? "key" : "free";
    sent.push({ to, model: String(body.model ?? ""), body });
    if (to === "key") return opts.remaining === null ? json({}, 500) : json({ data: { free_model_daily_requests: { used: 0, limit: 50, remaining: opts.remaining ?? 50 } } });
    if (to === "claude") return (opts.claude ?? (() => claudeOk()))(count("claude"));
    return (opts.free ?? ((m) => freeOk(m)))(String(body.model), count("free"));
  }) as typeof fetch;
  const guard = new SpendGuard(opts.maxUsd ?? 1);
  const now = () => clock;
  const sleep = async (ms: number) => void (clock += ms);
  const free = new FreeModelClient(FREE_KEY, opts.models ?? [A, B, C], guard, { fetch: fetchIt, now, sleep });
  const fallback = new ClaudeOrFree(free, (l) => logs.push(l), now);
  const client = new Anthropic({ apiKey: CLAUDE_KEY, maxRetries: 0, fetch: fetchIt });
  const classifier = haikuClassifier(client, guard, fallback);
  return { sent, logs, count, guard, free, fallback, client, classifier, fetchIt, advance: (ms: number) => (clock += ms), order: () => sent.filter((s) => s.to !== "key").map((s) => (s.to === "claude" ? "claude" : s.model)) };
}

const TEXT = ["Northwind raises its outlook", "Northwind raised its outlook after a strong quarter."];
const story = { id: "news:1", kind: "news", headline: TEXT[0], body: TEXT[1], source: "Invented Wire", form: "", items: [], publishedAt: "2026-12-30T10:00:00Z", prefilter: null, primary: null } as never;
const context = { primary: null, tagged: [], named: [], graph: [], names: new Map(), grounded: new Set(), textual: new Set(), misnamed: new Set() } as never;
const label = (w: ReturnType<typeof world>) => classifyStory(story, { classifier: w.classifier, universe: new Set(), context });
/** The breaker already open: Claude failed often enough. Uses refused keys, which are not retried. */
const open = async (w: ReturnType<typeof world>) => {
  for (let i = 0; i < SWITCH_AFTER; i++) await label(w);
};

describe("free models only", () => {
  it("refuses any id that is not one model ending in :free", () => {
    for (const id of FREE_MODELS) assertFreeModel(id);
    for (const id of ["anthropic/claude-haiku-5.5", "z-ai/glm-5.3", "openrouter/auto", "openrouter/free", "openrouter/auto:free", "~z-ai/glm-latest:free", "z-ai/glm-5.3:free:nitro", "z-ai/glm-5.3:freeish", "x:free", "", "a/b:free,c/d"]) assert.throws(() => assertFreeModel(id), /not a free OpenRouter model/, id);
    assert.throws(() => new FreeModelClient(FREE_KEY, ["z-ai/glm-5.3"], new SpendGuard(1)), /not a free/);
    assert.throws(() => chatBody("anthropic/claude-haiku-5.5", messageParams("x")), /not a free/);
  });

  it("the list is a setting, 1 to 4 models", () => {
    assert.deepEqual(freeModels({}), [...FREE_MODELS]);
    assert.ok(FREE_MODELS.length >= 2 && FREE_MODELS.length <= 4);
    assert.deepEqual(freeModels({ OPENROUTER_FREE_MODELS: ` ${B}, ${A},${B} ` }), [B, A]);
    assert.throws(() => freeModels({ OPENROUTER_FREE_MODELS: `${A},openai/gpt-5` }), /not a free/);
    assert.throws(() => freeModels({ OPENROUTER_FREE_MODELS: [1, 2, 3, 4, 5].map((n) => `x/m${n}:free`).join(",") }), /1 to 4/);
  });

  it("the request: same prompt and schema, a price of 0, nothing that only Claude knows", () => {
    const p = messageParams("the story");
    const b = chatBody(A, p);
    assert.equal(b.messages[0]!.role, "system");
    assert.equal(b.messages[0]!.content, (p.system as { text: string }[])[0]!.text);
    assert.deepEqual(b.messages[1], { role: "user", content: "the story" });
    assert.equal(b.response_format.json_schema.schema, p.output_config!.format!.schema);
    assert.deepEqual(b.provider, { require_parameters: true, max_price: { prompt: 0, completion: 0 } });
    assert.doesNotMatch(JSON.stringify(b), /cache_control|output_config|claude/);
    assert.ok(!("models" in b) && !("plugins" in b));
    // Reasoning counts towards the limit, so there is room for it.
    assert.deepEqual([b.max_tokens, b.reasoning.effort], [8_000, "low"]);
    const long = chatBody(A, opusParams("the story") as never);
    assert.deepEqual([long.max_tokens, long.reasoning.effort], [32_000, "medium"]);
  });

  it("an answer that was not free, or does not say so, is thrown away and ends the use of OpenRouter", async () => {
    for (const usage of [{ cost: 0.02 }, {}, { cost: 0, is_byok: true }]) {
      const w = world({ claude: () => claudeError(401), free: (m) => freeOk(m, { usage }) });
      await assert.rejects(label(w), NoServiceError);
      assert.match(w.free.stopped ?? "", /cost of 0/);
      assert.equal(w.count("free"), 1);
      await assert.rejects(label(w), NoServiceError);
      assert.equal(w.count("free"), 1);
      assert.equal(w.guard.spentUsd, "cost" in usage ? usage.cost : 0);
    }
  });

  it("an answer from another model is not used", async () => {
    const w = world({ claude: () => claudeError(401), free: (m) => freeOk(m === A ? "one/other:free" : m === B ? "two/beta-20261218:free" : m) });
    const r = await label(w);
    assert.equal(r.model, B);
    assert.deepEqual(w.order(), ["claude", A, B]);
  });
});

describe("when it falls back", { concurrency: true }, () => {
  for (const [name, answer, tries] of [
    ["500", () => claudeError(500), 3],
    ["529", () => claudeError(529, "overloaded"), 3],
    ["429 after the retries", () => claudeError(429), 3],
    ["401", () => claudeError(401), 1],
    ["402", () => claudeError(402), 1],
    ["403", () => claudeError(403), 1],
    ["400 about credit", () => claudeError(400, "Your credit balance is too low to access the Anthropic API."), 1],
    ["unreachable", () => Promise.reject(new TypeError("fetch failed")), 1],
  ] as const) {
    it(name, async () => {
      const w = world({ claude: answer });
      const r = await label(w);
      assert.equal(r.status, "ok");
      assert.deepEqual([r.service, r.model, r.host, r.usage.costUsd], ["openrouter", A, "Invented Host", 0]);
      assert.equal(w.count("claude"), tries);
      assert.equal(w.count("free"), 1);
      // Refused requests cost nothing; a dropped connection may have been billed and keeps its price.
      const worst = worstCaseUsd(w.sent[0]!.body as never, HAIKU_PRICE);
      assert.ok(Math.abs(w.guard.spentUsd - (name === "unreachable" ? worst : 0)) < 1e-9);
    });
  }

  it("not for a wrong request, a refusal or an answer that fails validation", async () => {
    for (const status of [400, 404, 413, 422]) {
      const w = world({ claude: () => claudeError(status) });
      assert.equal((await label(w)).status, "failed");
      assert.equal(w.count("free") + w.count("key"), 0, String(status));
    }
    const refusal = world({ claude: () => json({ id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: "refusal", usage: { input_tokens: 5, output_tokens: 0 } }) });
    assert.match((await label(refusal)).error ?? "", /declined/);
    const invalid = world({ claude: () => claudeOk({ ...LABEL, impact: "huge" }) });
    const r = await label(invalid);
    assert.equal(r.status, "failed");
    assert.equal(r.service, undefined);
    assert.equal(refusal.count("free") + invalid.count("free"), 0);
  });

  it("not when the budget is used up, and never without one", async () => {
    const w = world({ maxUsd: 1e-6, claude: () => claudeError(500) });
    await assert.rejects(label(w), BudgetError);
    assert.equal(w.sent.length, 0);
    const none = new FreeModelClient(FREE_KEY, [A], new SpendGuard(0), { fetch: w.fetchIt });
    await assert.rejects(none.ask(messageParams("x"), () => []), BudgetError);
    assert.equal(w.count("free"), 0);
  });

  it("a plain bug is not taken for an outage", () => {
    assert.equal(claudeUnavailable(new TypeError("x is not a function")), null);
    assert.equal(claudeUnavailable(new BudgetError("no", 1, "total")), null);
    assert.equal(claudeUnavailable(new TypeError("terminated")), "connection broke");
  });
});

describe("the money", () => {
  it("one cap holds across both services", async () => {
    const worst = worstCaseUsd(messageParams("x".repeat(400)), HAIKU_PRICE);
    // Dropped connections: each keeps its reservation, so Claude is asked no more than the cap allows.
    const w = world({ maxUsd: worst * 2.5, claude: () => Promise.reject(new TypeError("fetch failed")) });
    let labels = 0;
    await assert.rejects(async () => {
      for (;;) {
        await label(w);
        labels++;
        w.advance(TRY_CLAUDE_MS);
      }
    }, BudgetError);
    assert.ok(labels >= 1);
    assert.equal(w.count("claude"), labels);
    assert.ok(w.guard.spentUsd <= w.guard.maxUsd);
  });
});

describe("the list of free models", () => {
  const down = () => claudeError(401);

  it("gone, limited, failing, broken off, cut off or invalid: the next one is asked", async () => {
    const half = JSON.stringify({ model: A, choices: [{ message: { content: JSON.stringify(LABEL) }, finish_reason: "stop" }], usage: { cost: 0 } }).slice(0, 90);
    const broken = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(half));
        c.error(new TypeError("terminated"));
      },
    });
    for (const [name, first] of Object.entries<() => Response | Promise<Response>>({
      gone: () => freeError(404),
      limited: () => freeError(429, "rate_limited", { "retry-after": "5" }),
      failing: () => freeError(502),
      unreachable: () => Promise.reject(new TypeError("fetch failed")),
      "half a body": () => new Response(half, { status: 200 }),
      "a broken stream": () => new Response(broken, { status: 200 }),
      "an error inside a 200": () => freeOk(A, { choices: [], error: { code: 502 } }),
      "stopped by an error": () => freeOk(A, { choices: [{ finish_reason: "error", message: { content: JSON.stringify(LABEL) } }] }),
      "no finish": () => freeOk(A, { choices: [{ finish_reason: null, message: { content: JSON.stringify(LABEL) } }] }),
      "cut off": () => freeOk(A, { choices: [{ finish_reason: "length", message: { content: JSON.stringify(LABEL) } }] }),
      invalid: () => freeOk(A, {}, { ...LABEL, summary: "Northwind raised its outlook to $9 billion." }),
      "not JSON": () => freeOk(A, { choices: [{ finish_reason: "stop", message: { content: "Sure! Here it is" } }] }),
    })) {
      const w = world({ claude: down, free: (m) => (m === A ? first() : freeOk(m)) });
      const r = await label(w);
      assert.equal(r.model, B, name);
      assert.deepEqual(w.order(), ["claude", A, B], name);
    }
  });

  it("a model that is gone is not asked again in the run; a limited one rests first", async () => {
    const w = world({ claude: down, free: (m, n) => (m === A ? freeError(404) : m === B && n < 3 ? freeError(429, "rate_limited", { "retry-after": "30" }) : freeOk(m)) });
    assert.equal((await label(w)).model, C);
    assert.equal((await label(w)).model, C);
    assert.deepEqual(w.order(), ["claude", A, B, C, "claude", C]);
    w.advance(30_000);
    assert.equal((await label(w)).model, B);
  });

  it("all fail: a second round after a short wait, then the item stays undone and the error names both services", async () => {
    const w = world({ claude: down, free: () => freeError(429, "overloaded", { "retry-after": "5" }) });
    const err = await label(w).then(() => null, (e: unknown) => e);
    assert.ok(err instanceof NoServiceError);
    assert.match(err.message, /Anthropic: HTTP 401.*OpenRouter: one\/alpha:free: HTTP 429 \(overloaded\)/);
    assert.equal(err.stop, null);
    assert.equal(w.count("free"), 6);
    // One item asks Claude once: the failure is not taken for a bad answer worth a second attempt.
    assert.equal(w.count("claude"), 1);
  });

  it("no key, prompt or answer in an error or a log", async () => {
    const w = world({ claude: () => claudeError(401, `bad ${CLAUDE_KEY} for Northwind`), free: (m) => (m === A ? freeOk(m, {}, { ...LABEL, impact: "Northwind" }) : freeError(500, `Northwind ${FREE_KEY}`)) });
    const errors: string[] = [];
    for (let i = 0; i <= SWITCH_AFTER; i++) await label(w).catch((e: Error) => errors.push(e.message));
    assert.equal(errors.length, SWITCH_AFTER + 1);
    assert.ok(w.logs.length);
    assert.doesNotMatch([...errors, ...w.logs].join("\n"), /secret|sk-|Northwind|Bearer/);
  });
});

describe("limits of the free models", () => {
  const ask = (w: ReturnType<typeof world>) => w.free.ask(messageParams("x"), () => []);

  it("at most 20 requests a minute", async () => {
    const at: number[] = [];
    let clock = 0;
    const w = world();
    const free = new FreeModelClient(FREE_KEY, [A], w.guard, {
      fetch: (async (u: string) => {
        if (!u.endsWith("/key")) at.push(clock);
        return u.endsWith("/key") ? json({}) : freeOk(A);
      }) as typeof fetch,
      now: () => clock,
      sleep: async (ms) => void (clock += ms),
    });
    for (let i = 0; i < 45; i++) await free.ask(messageParams("x"), () => []);
    for (const t of at) assert.ok(at.filter((x) => x >= t && x < t + 60_000).length <= 20);
    assert.equal(clock, 120_000);
  });

  it("the day's count from OpenRouter is kept; refused requests are not in it", async () => {
    const w = world({ remaining: 2, free: (m) => (m === A ? freeError(502) : freeOk(m)) });
    await ask(w);
    await ask(w);
    await assert.rejects(ask(w), (e: Error) => e instanceof NoFreeAnswer && /used up/.test(e.message));
    assert.equal(w.free.stats.answers, 2);
    assert.equal(w.count("key"), 1);
  });

  it("a 429 that resets at the end of the day ends the day; one within a minute does not", async () => {
    const day = world({ remaining: null, free: () => freeError(429, undefined, { "x-ratelimit-reset": String(Date.parse("2026-12-31T00:00:00Z")) }) });
    await assert.rejects(ask(day), /used up/);
    assert.equal(day.count("free"), 1);
    const minute = world({ remaining: null, models: [A], free: (m, n) => (n === 1 ? freeError(429, undefined, { "x-ratelimit-reset": String(Date.parse("2026-12-30T12:00:08Z")) }) : freeOk(m)) });
    assert.equal((await ask(minute)).model, A);
    assert.equal(minute.free.stopped, null);
  });

  it("a refused key or account ends the use of OpenRouter", async () => {
    for (const status of [401, 402]) {
      const w = world({ free: () => freeError(status) });
      await assert.rejects(ask(w), new RegExp(`HTTP ${status}`));
      await assert.rejects(ask(w), NoFreeAnswer);
      assert.equal(w.count("free"), 1);
    }
  });

  /** Two keys, "k1" and "k2"; `answer` says what a key gets for a request, `day` for the question about the day. */
  const twoKeys = (answer: (key: string) => Response, day: (key: string) => Response = () => json({})) => {
    const asked: string[] = [];
    const logs: string[] = [];
    const fetchIt = (async (u: string, init: RequestInit) => {
      const key = (init.headers as Record<string, string>).authorization!.replace("Bearer ", "");
      asked.push(`${u.endsWith("/key") ? "day" : "ask"} ${key}`);
      return u.endsWith("/key") ? day(key) : answer(key);
    }) as typeof fetch;
    return { asked, logs, free: new FreeModelClient(["k1", "k2"], [A], new SpendGuard(1), { fetch: fetchIt, sleep: async () => undefined, log: (l) => logs.push(l) }) };
  };
  const askTwo = (t: ReturnType<typeof twoKeys>) => t.free.ask(messageParams("x"), () => []);

  it("a second key takes over when the first is refused or out of credit, also side by side", async () => {
    for (const status of [401, 402]) {
      const t = twoKeys((k) => (k === "k1" ? freeError(status) : freeOk(A)));
      assert.equal((await askTwo(t)).model, A);
      assert.equal((await askTwo(t)).model, A);
      assert.deepEqual(t.asked, ["day k1", "ask k1", "day k2", "ask k2", "ask k2"]);
      assert.equal(t.logs.length, 1);
      assert.doesNotMatch(t.logs[0]!, /k1|k2/);
      const side = twoKeys((k) => (k === "k1" ? freeError(status) : freeOk(A)));
      await Promise.all([askTwo(side), askTwo(side), askTwo(side)]);
      assert.equal(side.logs.length, 1);
      assert.equal(side.free.stopped, null);
    }
    const early = twoKeys(() => freeOk(A), (k) => (k === "k1" ? json({}, 401) : json({})));
    assert.equal((await askTwo(early)).model, A);
    assert.deepEqual(early.asked, ["day k1", "day k2", "ask k2"]);
    const none = twoKeys(() => freeError(401));
    await assert.rejects(askTwo(none), /refused the key/);
    assert.deepEqual(none.asked, ["day k1", "ask k1", "day k2", "ask k2"]);
  });

  it("a second key never gets around the day's limit, nor an answer that was not free", async () => {
    const counted = twoKeys(() => freeOk(A), () => json({ data: { free_model_daily_requests: { remaining: 0 } } }));
    await assert.rejects(askTwo(counted), /used up/);
    const told = twoKeys(() => freeError(429, undefined, { "x-ratelimit-reset": String(Date.now() + 3_600_000) }));
    await assert.rejects(askTwo(told), /used up/);
    const paid = twoKeys(() => freeOk(A, { usage: { cost: 0.02 } }));
    await assert.rejects(askTwo(paid), /cost of 0/);
    for (const t of [counted, told, paid]) assert.ok(!t.asked.some((a) => a.endsWith("k2")));
  });
});

describe("the switch", () => {
  it("after three failures in a row Claude is left alone, tried now and then, and taken back when it answers", async () => {
    let up = false;
    const w = world({ claude: () => (up ? claudeOk() : claudeError(401)) });
    await open(w);
    assert.equal(w.count("claude"), 3);
    await label(w);
    await label(w);
    assert.equal(w.count("claude"), 3);
    w.advance(TRY_CLAUDE_MS);
    // Side by side, one of them tries.
    await Promise.all([label(w), label(w), label(w)]);
    assert.equal(w.count("claude"), 4);
    w.advance(TRY_CLAUDE_MS);
    up = true;
    assert.equal((await label(w)).service, undefined);
    assert.equal((await label(w)).model, "claude-haiku-5-5");
    assert.equal(w.count("claude"), 6);
    assert.equal(w.logs.length, 2);
  });

  it("the try during an outage is one request, not three", async () => {
    let status = 401;
    const w = world({ claude: () => claudeError(status) });
    await open(w);
    status = 529;
    w.advance(TRY_CLAUDE_MS);
    await label(w);
    assert.equal(w.count("claude"), 4);
  });

  it("failures that are not in a row do not switch", async () => {
    const w = world({ claude: (n) => (n % 3 ? claudeError(401) : claudeOk()) });
    for (let i = 0; i < 9; i++) await label(w);
    assert.equal(w.count("claude"), 9);
    assert.equal(w.logs.length, 0);
  });
});

const article = (id: number, headline: string): ArticleInput => ({ id, symbols: ["AAPL"], headline, summary: "Apple said so on Tuesday.", source: "Invented Wire", url: `https://example.test/${id}`, publishedAt: `2026-12-30T1${id}:00:00Z` });
const ARTICLES = [article(1, "Apple opens a factory in Ohio"), article(2, "Apple names a finance chief"), article(3, "Apple settles a patent case"), article(4, "Apple recalls a charger"), article(5, "Apple wins a school contract")];
const UNIVERSE = { tickers: new Set(["AAPL"]), names: new Map([["AAPL", "Apple Inc."]]) };
const APPLE = { ...LABEL, summary: "Apple said so." };

describe("a run", () => {
  const run = (w: ReturnType<typeof world>, t: { mock: { method: typeof import("node:test").mock.method } }, over: Partial<Parameters<typeof classifyNews>[2]> = {}) => {
    t.mock.method(globalThis, "fetch", w.fetchIt);
    return classifyNews(ARTICLES, [], { universe: UNIVERSE, env: { ANTHROPIC_API_KEY: CLAUDE_KEY, OPENROUTER_API_KEY: FREE_KEY, OPENROUTER_FREE_MODELS: `${A},${B}` }, maxUsd: 1, concurrency: 1, log: (l) => w.logs.push(l), ...over });
  };

  it("counts the free labels, and labels them again with Claude alone", async (t) => {
    const w = world({ claude: (n) => (n === 2 || n === 4 ? claudeError(401) : claudeOk(APPLE)), free: (m) => freeOk(m, {}, APPLE) });
    const first = await run(w, t);
    assert.deepEqual(first.labels.map((l) => l.service ?? "claude"), ["claude", "openrouter", "claude", "openrouter", "claude"]);
    assert.deepEqual(first.fallback, { requests: 2, answers: 2, rejected: 0, costUsd: 0, byModel: { [A]: 2 } });
    assert.equal(first.next.known.length, 5);

    const again = world({ claude: () => claudeOk(APPLE) });
    const redo = new Set(preferClaude(first.labels).filter((l) => l.service).map((l) => l.storyId));
    const second = await run(again, t, { previous: first.next, redo });
    assert.deepEqual(second.labels.map((l) => [l.storyId, l.model]), [["news:2", "claude-haiku-5-5"], ["news:4", "claude-haiku-5-5"]]);
    assert.equal(second.next.known.length, 5);
    assert.equal(again.count("claude"), 2);
    // Claude's label stands in either order.
    for (const all of [[...first.labels, ...second.labels], [...second.labels, ...first.labels]]) assert.ok(preferClaude(all).every((l) => !l.service) && preferClaude(all).length === 5);

    // Claude down again: the free label stays, no free model is asked.
    const down = world({ claude: () => claudeError(401) });
    const third = await run(down, t, { previous: first.next, redo });
    assert.equal(third.labels.length, 0);
    assert.equal(down.count("free") + down.count("key"), 0);
    assert.equal(third.next.known.length, 5);
  });

  it("stops when Claude is away and the day's free requests are used up; what is undone stays undone", async (t) => {
    const w = world({ claude: () => claudeError(401), free: (m) => freeOk(m, {}, APPLE), remaining: 3 });
    const r = await run(w, t);
    assert.equal(r.labels.length, 3);
    assert.match(r.stoppedBy ?? "", /Anthropic: HTTP 401.*used up/);
    assert.equal(r.next.known.length, 3);
  });

  it("without OPENROUTER_API_KEY nothing changes: a refused account stops the run, OpenRouter is not called", async (t) => {
    const w = world({ claude: () => claudeError(401) });
    const r = await run(w, t, { env: { ANTHROPIC_API_KEY: CLAUDE_KEY } });
    assert.equal(r.labels.length, 0);
    assert.match(r.stoppedBy ?? "", /key was refused/);
    assert.equal(r.fallback, null);
    assert.equal(w.count("free") + w.count("key"), 0);
  });
});

describe("a free label downstream", () => {
  const rec = (storyId: string, service?: "openrouter"): ClassificationRecord => ({
    storyId,
    model: service ? A : "claude-haiku-5-5",
    ...(service ? { service } : {}),
    promptVersion: "v",
    status: "ok",
    label: { impact: "high", event_type: "guidance_change", affected: [{ ticker: "AAPL", role: "primary", direction: "positive", channel: "demand" }], summary: "x", confidence: "high" },
    dropped: [],
    attempts: 1,
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    createdAt: "2026-12-30T12:00:00Z",
  });
  const at = (h: string) => ({ id: "s", primary: "AAPL", eventAt: `2026-12-30T${h}:00:00Z`, publishedAt: `2026-12-30T${h}:00:00Z` }) as never;

  it("its high never lowers one of Claude's in the impact rule", () => {
    const highs = {};
    const adjust = impactRuleAdjuster(new Map(), highs, new Map([["AAPL", 3000]]));
    assert.equal(adjust(at("10"), rec("a", "openrouter")).label!.impact, "high");
    assert.deepEqual(highs, {});
    assert.equal(adjust(at("11"), rec("b", "openrouter")).label!.impact, "mid");
    assert.equal(adjust(at("12"), rec("c")).label!.impact, "high");
    assert.equal(adjust(at("13"), rec("d", "openrouter")).label!.impact, "mid");
  });

  it("its outcomes say which model wrote the label; Claude's look as before", () => {
    const prices = { lastDate: "2026-12-30", stockBars: new Map(), etfBars: new Map(), splits: [], listings: [] };
    const stories = [{ id: "a", eventAt: "2026-12-28T10:00:00Z", publishedAt: "2026-12-28T10:00:00Z" }, { id: "b", eventAt: "2026-12-28T10:00:00Z", publishedAt: "2026-12-28T10:00:00Z" }];
    const out = measureLabels([rec("a", "openrouter"), rec("b")], stories, prices);
    assert.ok(out.length >= 2);
    for (const o of out) assert.equal(o.model, o.storyId === "a" ? A : undefined);
  });
});

describe("process", () => {
  it("a stream that breaks off gives no answer and keeps its price", async () => {
    const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    const start = event("message_start", { message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } }) + event("content_block_start", { index: 0, content_block: { type: "text", text: "" } }) + event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "{\"summary\":" } });
    const w = world({
      claude: () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(start));
              setTimeout(() => c.error(new TypeError("terminated")), 5);
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    });
    await assert.rejects(opusAnalyst(w.client, w.guard)("x"));
    assert.ok(w.guard.spentUsd > 0);
  });

  it("the event check and the company check are for Claude alone", async () => {
    const w = world({ claude: () => claudeError(401) });
    const origin = haikuOrigin(w.client, w.guard, w.fallback);
    const primary = haikuPrimary(w.client, w.guard, w.fallback);
    for (let i = 0; i < 3; i++) await assert.rejects(i % 2 ? origin({ system: "s", schema: {}, user: "u" }) : primary({ headline: "h", body: "b", tagged: [] }), NoServiceError);
    await assert.rejects(origin({ system: "s", schema: {}, user: "u" }), /Claude alone/);
    assert.equal(w.count("claude"), 3);
    assert.equal(w.count("free"), 0);
  });
});

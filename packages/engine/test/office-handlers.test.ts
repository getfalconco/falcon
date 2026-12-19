/**
 * The office handlers' code parts (src/office/handlers): no database, no
 * model calls, nothing paid.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FactBook } from "../src/fund/facts.ts";
import { adviceIssues, questionLeak } from "../src/office/handlers/compliance.ts";
import { answerProblems, proseOf } from "../src/office/handlers/model.ts";
import { advanceCard, cardOf, phasedHandler, type Phase } from "../src/office/handlers/pipeline.ts";
import { ideaOfNote, testRecord } from "../src/office/handlers/quant.ts";
import { focusOf, NOTE_SCHEMA } from "../src/office/handlers/research.ts";
import { concentration, holdingsOf, lookThrough, sectorWeights, sharedLinks, type Holding } from "../src/office/handlers/risk.ts";
import { earningsLine, optionsOfBlock, yearLine } from "../src/office/handlers/sources.ts";
import { profileOfSummary } from "../src/office/handlers/yahoo.ts";
import { OFFICE_HANDLERS } from "../src/office/handlers/index.ts";
import { defaultOfficeModel } from "../src/office/handlers/deps.ts";
import { parseArgs, startProblem } from "../src/cli/office-worker.ts";
import type { Job } from "../src/office/types.ts";

test("registry: B2's five queues are registered", () => {
  for (const q of ["research", "quant", "risk", "macro", "data"] as const) assert.equal(OFFICE_HANDLERS[q]?.queue, q);
});

test("adviceIssues: advice halts, reporting does not", () => {
  assert.equal(adviceIssues(["You should buy MP before earnings."], "d").length, 1);
  assert.equal(adviceIssues(["We recommend selling the position."], "d").length, 1);
  assert.equal(adviceIssues(["This looks like a buying opportunity."], "d").length, 1);
  assert.equal(adviceIssues(["DA Davidson kept its Buy rating and cut its price target."], "d").length, 0);
  assert.equal(adviceIssues(["Shares fell after the filing."], "d").length, 0);
});

test("questionLeak: five words of the member's question in a shared doc", () => {
  const q = "why did my MP position drop so much this week";
  assert.ok(questionLeak(["Members asked why did my MP position drop recently"], q));
  assert.equal(questionLeak(["MP fell after a board change and a Pentagon story."], q), null);
  assert.equal(questionLeak(["anything"], null), null);
});

test("focusOf: digits stripped, capped", () => {
  const f = focusOf("I bought 120 shares at $45, why is MP down 24%?")!;
  assert.ok(!/\d/.test(f));
  assert.ok(f.length <= 300);
  assert.equal(focusOf(null), null);
  assert.equal(focusOf("   "), null);
});

test("ideaOfNote: read to side, defaults for horizon, impact and sector fund", () => {
  const i = ideaOfNote({ id: "od_1", tickers: ["MP"], body: { ticker: "MP", read: "negative", horizonSessions: 7 } })!;
  assert.equal(i.direction, "short");
  assert.equal(i.horizon, 5);
  assert.equal(i.impact, "mid");
  assert.ok(i.sectorEtf);
  assert.equal(ideaOfNote({ id: "od_2", tickers: [], body: {} }), null);
  assert.equal(ideaOfNote({ id: "od_3", tickers: ["AAPL"], body: { read: "unclear", labelDirection: "negative" } })!.direction, "short");
});

test("testRecord keeps numbers and dates only", () => {
  const r = testRecord({ test: "same_event", status: "ok", horizonSessions: 5, n: 30, hits: 20, hitRate: 0.66, wilsonLo: 0.5, wilsonHi: 0.8, pValue: 0.04, meanSigned: 0.01, meanLo: 0, meanHi: 0.02, baseRate: 0.5, baseN: 300, firstDate: "2020-01-01", lastDate: "2026-01-01", condition: "after 3 earnings beats", reason: "x" } as never);
  assert.ok(!("condition" in r) && !("reason" in r));
  assert.equal(r.n, 30);
});

test("optionsOfBlock: percent to share, stale or future blocks dropped", () => {
  const t0 = "2026-12-19T12:00:00Z";
  const b = { asOf: "2026-12-17T20:45:00Z", atmIv: 68.4, ivPct: 43, impliedMove5: { rawPct: 8.13 } };
  const o = optionsOfBlock(b, t0)!;
  assert.ok(Math.abs(o.atmIv! - 0.684) < 1e-9);
  assert.equal(o.move20, null);
  assert.equal(optionsOfBlock({ ...b, asOf: "2026-11-01T00:00:00Z" }, t0), null);
  assert.equal(optionsOfBlock({ ...b, asOf: "2026-12-20T00:00:00Z" }, t0), null);
});

test("yearLine and earningsLine cite facts", () => {
  const book = new FactBook();
  const bars = Array.from({ length: 200 }, (_, i) => ({ date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, close: i === 50 ? 200 : 100 + i * 0.1 }));
  const y = yearLine(book, "MP", bars as never, "2026-12-18T23:00:00Z")!;
  assert.match(y, /\{F1\}.*\{F2\}/);
  assert.equal(yearLine(book, "MP", bars.slice(0, 50) as never, "x"), null);
  const e = earningsLine(book, "MP", [{ quarter: "3Q2026", epsActual: 0.04, epsEstimate: -0.01 }], "2026-12-19T00:00:00Z")!;
  assert.match(e, /3Q2026 EPS \{F\d+\} against a consensus of \{F\d+\}/);
});

test("answerProblems: digits outside facts are flagged, citations are not", () => {
  const book = new FactBook();
  book.add("MP close", 35.11, "usd", "prices_daily", "2026-12-18T23:00:00Z");
  const ok = { title: "MP rose", summary: "MP closed at {F1}.", reasoning: "x" };
  assert.deepEqual(answerProblems({}, ok, book.facts, []), []);
  const bad = { title: "MP rose", summary: "MP closed at 35.11 dollars." };
  assert.ok(answerProblems({}, bad, book.facts, []).length > 0);
  assert.ok(proseOf({ summary: "a", sources: ["news:1"], trigger_story_id: "news:2" }).every((s) => !s.startsWith("news:")));
  assert.ok(NOTE_SCHEMA.required.includes("read"));
});

test("risk: weights, concentration, look-through, sectors", () => {
  const rows = [
    { kind: "stock", symbol: "AAPL", ticker: "AAPL", name: "Apple", quantity: 10, price: 285, marketValue: null, at: "2026-12-18T00:00:00Z" },
    { kind: "etf", symbol: "VOOG", ticker: "VOOG", name: "Vanguard growth", quantity: null, price: null, marketValue: 3000, at: "2026-12-18T00:00:00Z" },
    { kind: "stock", symbol: "MP", ticker: "MP", name: "MP Materials", quantity: null, price: null, marketValue: 2000, at: "2026-12-18T00:00:00Z" },
    { kind: "etf", symbol: "XAR", ticker: "XAR", name: "Aerospace", quantity: null, price: null, marketValue: 2150, at: "2026-12-18T00:00:00Z" },
  ];
  const { holdings, cashWeight } = holdingsOf(rows, 0);
  assert.ok(Math.abs(holdingsOf(rows, 10_000).cashWeight - 0.5) < 1e-9);
  assert.equal(holdings[0]!.ticker, "VOOG");
  assert.ok(Math.abs(holdings.reduce((s, h) => s + h.weight, 0) + cashWeight - 1) < 1e-9);
  const c = concentration(holdings);
  assert.equal(c.count, 4);
  assert.ok(c.effectiveN! > 3 && c.effectiveN! <= 4);
  const profiles = { VOOG: { sector: null, industry: null, category: null, business: null, top: [{ symbol: "AAPL", weight: 0.12 }], sectorWeights: { "Information Technology": 0.5, "Communication Services": 0.5 } } };
  const look = lookThrough(holdings, profiles);
  const aapl = look.find((e) => e.ticker === "AAPL")!;
  assert.ok(Math.abs(aapl.direct - 0.285) < 1e-9);
  assert.ok(Math.abs(aapl.viaFunds - 0.3 * 0.12) < 1e-9);
  const sectors = sectorWeights(holdings, profiles, (t) => (t === "AAPL" ? "Information Technology" : t === "MP" ? "Materials" : null));
  const it = sectors.find((s) => s.sector === "Information Technology")!;
  assert.ok(Math.abs(it.weight - (0.285 + 0.15)) < 1e-9);
  assert.ok(sectors.some((s) => s.sector === "Funds, sector split unknown"));
});

test("risk: holdings summed per ticker, options apart, empty portfolio", () => {
  const at = "2026-12-18T00:00:00Z";
  const { holdings } = holdingsOf(
    [
      { kind: "stock", symbol: "BRK-B", ticker: "BRK-B", name: "", quantity: 1, price: 100, marketValue: null, at },
      { kind: "stock", symbol: "BRK.B", ticker: "BRK.B", name: "", quantity: 1, price: 100, marketValue: null, at },
      { kind: "option", symbol: "AAPL 300C", ticker: "AAPL", name: "", quantity: null, price: null, marketValue: 50, at },
    ],
    0,
  );
  assert.equal(holdings.length, 2);
  assert.equal(holdings.find((h) => h.ticker === "BRK.B")!.kind, "stock");
  assert.ok(holdings.some((h) => h.ticker === "AAPL options"));
  assert.deepEqual(holdingsOf([], 100).holdings, []);
});

test("sharedLinks: two holdings, key tiers, known on the day", () => {
  const h: Holding[] = [
    { ticker: "AAPL", kind: "stock", name: "", weight: 0.3 },
    { ticker: "NVDA", kind: "stock", name: "", weight: 0.2 },
    { ticker: "VOO", kind: "etf", name: "", weight: 0.5 },
  ];
  const e = (from: string, to: string, extra: Record<string, unknown> = {}) => ({ from, to, toName: "Taiwan Semiconductor", category: "supplier", tier: "critical", firstSeen: "2025-02-01", endedAt: null, ...extra }) as never;
  const links = sharedLinks(h, [e("AAPL", "TSM"), e("NVDA", "TSM"), e("VOO", "TSM")], "2026-12-19");
  assert.equal(links.length, 1);
  assert.deepEqual(links[0]!.holdings.sort(), ["AAPL", "NVDA"]);
  assert.ok(Math.abs(links[0]!.weight - 0.5) < 1e-9);
  assert.equal(sharedLinks(h, [e("AAPL", "TSM"), e("NVDA", "TSM", { firstSeen: "2027-01-01" })], "2026-12-19").length, 0);
  assert.equal(sharedLinks(h, [e("AAPL", "TSM"), e("NVDA", "TSM", { tier: "marginal" })], "2026-12-19").length, 0);
  assert.equal(sharedLinks(h, [e("AAPL", "TSM"), e("NVDA", "TSM", { endedAt: "2026-06-01" })], "2026-12-19").length, 0);
});

test("profileOfSummary: fund holdings and sector split", () => {
  const p = profileOfSummary({ topHoldings: { holdings: [{ symbol: "AAPL", holdingPercent: { raw: 0.12 } }], sectorWeightings: [{ technology: { raw: 0.4 } }, { healthcare: { raw: 0.1 } }] }, assetProfile: { sector: "Technology" } });
  assert.equal(p.top[0]!.symbol, "AAPL");
  assert.ok(Math.abs(p.sectorWeights["Information Technology"]! - 0.4) < 1e-9);
  assert.ok(Math.abs(p.sectorWeights["Health Care"]! - 0.1) < 1e-9);
});

test("card: planned steps, skipped steps, finish", () => {
  const phases: Phase[] = [
    { key: "a", card: "collect", run: async () => ({ kind: "next" }) },
    { key: "b", card: "write", run: async () => ({ kind: "next" }) },
    { key: "c", card: "check", run: async () => ({ kind: "next" }) },
  ];
  const planned = [{ key: "collect", label: "C" }, { key: "write", label: "W" }, { key: "check", label: "K" }];
  const s0 = cardOf({ steps: [] }, planned);
  assert.equal(s0.length, 3);
  const s1 = advanceCard(s0, phases, 0, 2, "t");
  assert.deepEqual(s1.map((s) => s.state), ["done", "skipped", "running"]);
  const s2 = advanceCard(s1, phases, 2, -1, "t");
  assert.deepEqual(s2.map((s) => s.state), ["done", "skipped", "done"]);
});

test("phasedHandler: next, jump, again, done and fail", async () => {
  const seen: string[] = [];
  const h = phasedHandler("macro", {
    card: () => [{ key: "x", label: "X" }, { key: "y", label: "Y" }],
    phases: [
      { key: "p0", card: "x", run: async (c) => (seen.push(`p0:${String(c.payload.n ?? 0)}`), { kind: "next", to: "p2", payload: { n: 1 }, costUsd: 0.01 }) },
      { key: "p1", card: "x", run: async () => ({ kind: "fail", error: "never" }) },
      { key: "p2", card: "y", run: async (c) => (c.payload.n === 1 ? { kind: "next", again: true, payload: { n: 2 } } : { kind: "done", resultDocId: "od_x" }) },
    ],
  });
  const job = (step: number, payload: Record<string, unknown> = {}, steps: Job["steps"] = []) => ({ id: "j", step, payload, steps, resultDocId: null }) as unknown as Job;
  const ctx = (j: Job) => ({ db: null as never, job: j, signal: new AbortController().signal, deadline: Date.now() + 40_000 }) as never;
  const r0 = await h.step(ctx(job(0)));
  assert.equal(r0.kind, "continue");
  if (r0.kind !== "continue") return;
  assert.equal(r0.step, 2);
  assert.equal(r0.payload!.n, 1);
  const r1 = await h.step(ctx(job(2, r0.payload, r0.steps)));
  assert.equal(r1.kind === "continue" && r1.step, 2);
  const r2 = await h.step(ctx(job(2, { n: 2 }, r0.steps)));
  assert.equal(r2.kind, "done");
  assert.equal(r2.kind === "done" && r2.resultDocId, "od_x");
  assert.deepEqual(seen, ["p0:0"]);
  const r3 = await h.step(ctx(job(1)));
  assert.equal(r3.kind, "fail");
});

test("model: no key gives the mock only outside production", async () => {
  assert.equal(defaultOfficeModel(null, "development").dryRun, true);
  assert.equal(defaultOfficeModel(null, undefined).dryRun, true);
  const prod = defaultOfficeModel(null, "production");
  assert.equal(prod.dryRun, false);
  await assert.rejects(prod.call({} as never), /ANTHROPIC_API_KEY is not set/);
  assert.equal(defaultOfficeModel("k", "production").dryRun, false);
});

test("office-worker: refuses to start without a key unless the mock is asked for", () => {
  assert.equal(startProblem(parseArgs([]), { ANTHROPIC_API_KEY: null }), "ANTHROPIC_API_KEY is not set");
  assert.equal(startProblem(parseArgs([]), { ANTHROPIC_API_KEY: "k" }), null);
  assert.equal(startProblem(parseArgs(["--dry-run"]), { ANTHROPIC_API_KEY: null }), null);
  assert.equal(startProblem(parseArgs(["--mock"]), { ANTHROPIC_API_KEY: null }), null);
  assert.equal(startProblem(parseArgs([]), { ANTHROPIC_API_KEY: null, OFFICE_MOCK_MODEL: "1" }), null);
});

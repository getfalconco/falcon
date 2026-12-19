// The Twin: clipping to the fixed limits, sizing, the quote check, paper fills, the book lifecycle's seed, the build
// round's targets and orders, and whole rounds in memory with a scripted model (pure; no database, no model call, no network).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelClient } from "../src/fund/llm.ts";
import type { Quote } from "../src/fund/paper.ts";
import { ZERO_USAGE } from "../src/fund/types.ts";
import { codeOnlyCompliance } from "../src/office/docs.ts";
import { FactBook } from "../src/fund/facts.ts";
import { compactMoney, decideTwinRound, fillTwinRound, memoryTwinStore, runTwinRound, tradeSentence, tradeTitle, twinMaterial, TWIN_BUILD_STEP_MS, TWIN_FILL_MIN_MS, type MemoryTwinState, type TwinDeps, type TwinPlan } from "../src/office/handlers/twin.ts";
import { estimateTwinBuildUsd } from "../src/office/budget.ts";
import { twinScheduleDue } from "../src/office/handlers/triggers.ts";
import { DUO_PROMPT_QUIET_DAYS, duoPromptDue, hideDuoPrompt, pauseDuo, resetDuo, resumeDuo, seedFromRows, startDuo } from "../src/office/twin-book.ts";
import { buildAllowed, duoOn, duoState, roundAllowed } from "../src/office/twin.ts";
import type { Db } from "../src/office/db.ts";
import { barMetrics, buildOrders, buildTargets, BUILD_EXIT_REASON, candidateLines, inStyle, keepNames, parseBuild, portfolioRisk, remapReason, styleBlend, styleClasses, styledTargets, STYLE_KEEP_REASON, THESIS_KEEP_REASON, type TwinCandidate } from "../src/office/twin-build.ts";
import { cleanReason, clipDecisions, parseDecisions, twinFill, twinQuoteProblem, twinSectorOf, valueTwin, type TwinDecision } from "../src/office/twin-plan.ts";
import { PAPER_LABEL, type OfficeDoc, type TwinBook } from "../src/office/types.ts";

const NOW = Date.parse("2026-12-18T16:00:00Z"); // a Friday, market open (11:00 New York)
const DAY = "2026-12-18";

const prices = new Map([
  ["AAPL", 200],
  ["MP", 50],
  ["XAR", 100],
  ["VOOG", 400],
]);
// Value 10,000: AAPL 2,850 (28.5%), MP 2,500 (25%), XAR 2,000 (20%), VOOG 2,400 (24%), cash 250 (2.5%).
const positions = [
  { ticker: "AAPL", shares: 14.25, cost: 150 },
  { ticker: "MP", shares: 50, cost: 66 },
  { ticker: "XAR", shares: 20, cost: 90 },
  { ticker: "VOOG", shares: 6, cost: 300 },
];
const sectors: Record<string, string> = { AAPL: "Information Technology", MP: "Materials" };
const sectorOf = (t: string) => twinSectorOf(t, (x) => sectors[x] ?? null);
const universe = new Set(["AAPL", "MP", "XAR", "VOOG"]);
const d = (ticker: string, action: TwinDecision["action"], size: TwinDecision["size"] = "medium", reason = "the latest note weakens the case for it"): TwinDecision => ({ ticker, action, size, reason });
const clip = (decisions: TwinDecision[], o: { left?: number; cash?: number } = {}) => clipDecisions({ positions, cash: o.cash ?? 250, prices, decisions, left: o.left ?? 3, universe, sectorOf });

test("the Twin's value and weights come from shares x prices plus cash", () => {
  const v = valueTwin(positions, 250, prices);
  assert.equal(v.value, 10_000);
  assert.equal(v.rows.find((r) => r.ticker === "AAPL")!.weight, 0.285);
  assert.equal(valueTwin(positions, 250, new Map([["AAPL", 200]])).value, null);
});

test("sizes are code's: a medium trim sells 5% of the copy, an exit sells everything, never more than held", () => {
  const { orders } = clip([d("MP", "trim"), d("XAR", "exit")]);
  const mp = orders.find((o) => o.ticker === "MP")!;
  assert.equal(mp.side, "sell");
  assert.equal(mp.shares, 10); // 5% of 10,000 at 50
  assert.ok(Math.abs(mp.weightBefore - 0.25) < 1e-9 && Math.abs(mp.weightAfter - 0.2) < 1e-9);
  assert.equal(orders.find((o) => o.ticker === "XAR")!.shares, 20);
  const big = clipDecisions({ positions: [{ ticker: "MP", shares: 1, cost: null }], cash: 9950, prices, decisions: [d("MP", "trim", "large")], left: 3, universe, sectorOf });
  assert.equal(big.orders[0]!.shares, 1);
  assert.deepEqual(big.orders[0]!.clippedBy, ["held"]);
});

test("no shorts, no names outside the holdings and candidates, no leverage", () => {
  const r = clipDecisions({ positions: [{ ticker: "AAPL", shares: 1, cost: null }, { ticker: "XAR", shares: 18, cost: null }], cash: 0, prices, decisions: [d("MP", "trim"), d("TSLA", "add"), d("AAPL", "add")], left: 3, universe: new Set(["AAPL", "MP", "XAR"]), sectorOf });
  assert.equal(r.orders.length, 0);
  assert.match(r.dropped.find((x) => x.ticker === "MP")!.why, /no shorts/);
  assert.match(r.dropped.find((x) => x.ticker === "TSLA")!.why, /not a name the book holds or a candidate/);
  assert.match(r.dropped.find((x) => x.ticker === "AAPL")!.why, /cash/);
});

test("buys stop at the position cap (25%) and the sector cap (40%); a position over a cap is never forced down", () => {
  // AAPL is 28.5%: an add is clipped to nothing; nothing sells it.
  const aapl = clip([d("AAPL", "add", "large")], { cash: 250 });
  assert.equal(aapl.orders.length, 0);
  assert.match(aapl.dropped[0]!.why, /position/);
  // Trim AAPL first (sells go first), then add MP: MP may rise only to 25%... it is at 25%: nothing.
  const both = clip([d("MP", "add", "large"), d("AAPL", "trim", "large")]);
  assert.deepEqual(both.orders.map((o) => o.ticker), ["AAPL"]);
  // XAR (Industrials, 20%) with plenty of cash: large add of 10% clipped to 25% by the position cap.
  const xar = clipDecisions({ positions, cash: 2000, prices: new Map([...prices]), decisions: [d("XAR", "add", "large")], left: 3, universe, sectorOf });
  const o = xar.orders[0]!;
  assert.ok(o.clippedBy.includes("position"));
  assert.ok(Math.abs(o.weightAfter - 0.25) < 1e-3);
  // Sector: two Materials names, MP 25% and a second one at 14%: an add of the second stops at 40% of the copy together.
  const mat = clipDecisions({
    positions: [...positions.filter((p) => p.ticker !== "VOOG"), { ticker: "XME", shares: 14, cost: null }],
    cash: 2400 - 1400 + 250 + 0,
    prices: new Map([...prices, ["XME", 100]]),
    decisions: [d("XME", "add", "large")],
    left: 3,
    universe: new Set([...universe, "XME"]),
    sectorOf,
  });
  const x = mat.orders[0]!;
  assert.ok(x.clippedBy.includes("sector"), JSON.stringify(mat));
});

test("at most the trades left; one decision per name; holds and bad reasons drop out", () => {
  const r = clip([d("MP", "trim"), d("XAR", "trim"), d("VOOG", "trim"), d("AAPL", "trim")], { left: 2 });
  assert.equal(r.orders.length, 2);
  assert.ok(r.dropped.some((x) => /limit/.test(x.why)));
  const none = clip([d("MP", "trim")], { left: 0 });
  assert.equal(none.orders.length, 0);
  const dup = clip([d("MP", "trim"), d("MP", "exit"), d("XAR", "hold"), d("VOOG", "trim", "small", "it fell 12% today")]);
  assert.deepEqual(dup.orders.map((o) => o.ticker), ["MP"]);
  assert.ok(dup.dropped.some((x) => x.ticker === "VOOG" && /figures/.test(x.why)));
});

test("reasons: sentences in the first person, digits only as known fact tokens, copy rules fixed", () => {
  assert.equal(cleanReason("Because the Pentagon deal looks less certain."), "The Pentagon deal looks less certain.");
  assert.equal(cleanReason("MP's contract news — weaker than hoped"), "MP's contract news, weaker than hoped.");
  assert.equal(cleanReason("the test shows further falls.}"), null, "a stray brace never reaches a post");
  assert.equal(cleanReason("revenue fell 20%"), null);
  assert.equal(cleanReason("revenue fell {F3}. It still leads.", new Set(["F3"])), "Revenue fell {F3}. It still leads.");
  assert.equal(cleanReason("revenue fell {F9}", new Set(["F3"])), null, "an unknown fact");
  assert.equal(cleanReason("revenue fell {F3}", new Set()), null, "no facts given: no token");
  assert.equal(cleanReason("   "), null);
  assert.deepEqual(parseDecisions({ decisions: [{ ticker: " mp ", action: "trim", size: "huge", reason: "x" }, { ticker: "A", action: "short" }] }), [{ ticker: "MP", action: "trim", size: "small", reason: "x" }]);
});

test("sectors: broad funds have none, sector funds theirs, stocks from the lookup", () => {
  assert.equal(sectorOf("VOOG"), null);
  assert.equal(sectorOf("XAR"), "Industrials");
  assert.equal(sectorOf("MP"), "Materials");
});

const quote = (symbol: string, price: number, at = NOW - 60_000, extra: Partial<Quote> = {}): Quote => ({ symbol, price, bid: null, ask: null, at: new Date(at).toISOString(), source: "test quote", previousClose: price, currency: "USD", ...extra });

test("the quote check: stale, crossed, far from the prior close", () => {
  assert.equal(twinQuoteProblem(quote("MP", 50), NOW), null);
  assert.match(twinQuoteProblem(quote("MP", 50, NOW - 3_600_000), NOW)!, /stale/);
  assert.match(twinQuoteProblem(quote("MP", 50, NOW, { bid: 51, ask: 49 }), NOW)!, /above ask/);
  assert.match(twinQuoteProblem(quote("MP", 50, NOW, { previousClose: 20 }), NOW)!, /prior close/);
  assert.match(twinQuoteProblem(null, NOW)!, /no live quote/);
});

test("paper fills: sells receive less, buys pay up and are cut to the cash", () => {
  const sell = twinFill({ side: "sell", shares: 10 }, quote("MP", 50), 0)!;
  assert.ok(sell.fillPrice < 50 && sell.slippageBps > 0);
  const buy = twinFill({ side: "buy", shares: 10 }, quote("MP", 50), 100)!;
  assert.ok(buy.shares < 2 && buy.shares * buy.fillPrice <= 100);
  assert.equal(twinFill({ side: "buy", shares: 1 }, quote("MP", 50), 0), null);
});

test("the seed: US dollar stock-like positions with a ticker, summed, cost known only when every part has one; the copy starts as them plus the cash", () => {
  const s = seedFromRows(
    [
      { ticker: "aapl", kind: "stock", quantity: "2", avg_cost: "100", price: null, market_value: "400", currency: "USD", account_currency: "USD" },
      { ticker: "AAPL", kind: "stock", quantity: 1, avg_cost: 130, price: null, market_value: 200, currency: null, account_currency: "USD" },
      { ticker: "MP", kind: "stock", quantity: 3, avg_cost: null, price: 50, market_value: null, currency: "USD", account_currency: null },
      { ticker: "SAP", kind: "stock", quantity: 1, avg_cost: 10, price: 100, market_value: 100, currency: "EUR", account_currency: "EUR" },
      { ticker: null, kind: "crypto", quantity: 1, avg_cost: 1, price: 1, market_value: 1, currency: "USD", account_currency: "USD" },
      { ticker: "TSLA", kind: "option", quantity: 1, avg_cost: 1, price: 1, market_value: 100, currency: "USD", account_currency: "USD" },
    ],
    [
      { cash: "50", currency: "USD" },
      { cash: 1000, currency: "AED" },
    ],
  );
  assert.deepEqual(s.positions, [
    { ticker: "AAPL", shares: 3, cost: 110 },
    { ticker: "MP", shares: 3, cost: null },
  ]);
  assert.equal(s.cash, 50);
  assert.equal(s.value, 50 + 600 + 150);
  assert.equal(s.currency, "USD");
});

/* ------------------------------------------------------------------ a whole round in memory */

const USER = "00000000-0000-4000-8000-000000000001";

function book(over: Partial<TwinBook> = {}): TwinBook {
  return { id: "book-1", userId: USER, status: "active", enabledAt: "2026-12-10T00:00:00Z", archivedAt: null, promptHiddenAt: null, currency: "USD", seededAt: "2026-12-10T00:00:00Z", startValue: 10_000, seed: positions, seedCash: 250, cash: 250, positions, lastRoundDay: null, builtAt: "2026-12-10T15:00:00Z", lastBuildDay: "2026-12-10", createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z", ...over };
}

function doc(id: string, kind: OfficeDoc["kind"], tickers: string[], over: Partial<OfficeDoc> = {}): OfficeDoc {
  return { id, origin: "office", kind, scope: "shared", userId: null, tickers, inputs: [], facts: [], title: `${tickers.join(", ") || "Market"} note`, summary: "A plain summary.", body: { text: "The body." }, status: "cleared", statusAt: null, supersededBy: null, agent: "analyst", runId: null, jobId: null, costUsd: 0, day: DAY, knownAt: new Date(NOW - 3_600_000).toISOString(), createdAt: new Date(NOW - 3_600_000).toISOString(), ...over };
}

function scripted(decisions: unknown[], seen: { user?: string } = {}): ModelClient {
  return {
    dryRun: true,
    async call(c) {
      seen.user = c.user;
      return { json: { view: "One note matters today.", decisions }, thinking: "", usage: { ...ZERO_USAGE, inputTokens: 1000, outputTokens: 200, costUsd: 0.004 }, stopReason: "end_turn", model: "claude-sonnet-5-5" };
    },
  };
}

function deps(state: MemoryTwinState, model: ModelClient | null, quotes = new Map([...prices].map(([t, p]) => [t, quote(t, p)]))): TwinDeps {
  return { store: memoryTwinStore(state, () => NOW), model, compliance: codeOnlyCompliance, quotes: async (s) => new Map(s.flatMap((t) => (quotes.has(t) ? [[t, quotes.get(t)!] as const] : []))), sectorLookup: (t) => sectors[t] ?? null, now: () => NOW };
}

const fresh = (): MemoryTwinState => ({ books: [book()], trades: [], docs: [doc("od_mp", "event_note", ["MP"]), doc("od_macro", "macro_view", [])], runs: [], feed: [] });

test("a round trims on an event, fills on paper, writes the document and one feed post per trade with the label", async () => {
  const state = fresh();
  const seen: { user?: string } = {};
  const r = await runTwinRound(deps(state, scripted([{ ticker: "MP", action: "trim", size: "medium", reason: "The new note says the price floor deal is less certain." }], seen)), { userId: USER, trigger: "system" });
  assert.equal(r.status, "decided", JSON.stringify(r));
  assert.equal(r.trades.length, 1);
  const t = r.trades[0]!;
  assert.equal(t.side, "sell");
  assert.equal(t.shares, 10);
  assert.ok(t.fillPrice < 50);
  // The model saw weights, never dollar amounts.
  assert.ok(seen.user!.includes("MP: 25.0%"));
  assert.ok(!/\$/.test(seen.user!));
  const b = state.books[0]!;
  assert.equal(b.positions.find((p) => p.ticker === "MP")!.shares, 40);
  assert.ok(Math.abs(b.cash - (250 + 10 * t.fillPrice)) < 1e-9);
  assert.equal(b.lastRoundDay, DAY);
  const tradeDoc = state.docs.find((x) => x.kind === "twin_trade")!;
  assert.equal(tradeDoc.status, "cleared");
  assert.equal(tradeDoc.body.paperNotAdvice, true);
  assert.deepEqual(tradeDoc.inputs, ["od_mp"]);
  assert.equal(state.feed.length, 1);
  const post = state.feed[0]!;
  assert.equal(post.kind, "twin_trade");
  assert.equal(post.data?.label, PAPER_LABEL);
  assert.equal(post.dedupeKey, `twin_trade:${DAY}:MP`);
  assert.equal(post.title, "Trimming MP");
  assert.match(post.body, /^I sold \$\d+ of MP, from 25\.0% to 20\.0% of Falcon Duo\. The new note says the price floor deal is less certain\.$/);
  const trade = post.data!.trade as Record<string, unknown>;
  assert.equal(trade.ticker, "MP");
  assert.equal(trade.side, "sell");
  assert.equal(trade.shares, 10);
  assert.ok(typeof post.data!.bookReturn === "number");
  assert.equal(state.runs[0]!.finish!.status, "ok");
  assert.equal(r.costUsd, 0.004);
});

test("no event on the book's names: no round, no model call", async () => {
  const state = fresh();
  state.docs = [doc("od_x", "event_note", ["TSLA"]), doc("od_macro", "macro_view", [])];
  let called = false;
  const model: ModelClient = { dryRun: true, call: async () => ((called = true), { json: {}, thinking: "", usage: ZERO_USAGE, stopReason: null, model: "x" }) };
  const r = await runTwinRound(deps(state, model), { userId: USER, trigger: "system" });
  assert.equal(r.status, "no_event");
  assert.equal(called, false);
  assert.equal(state.runs.length, 0);
});

test("one round a day; a document known after the round started does not count", async () => {
  const state = fresh();
  state.books = [book({ lastRoundDay: DAY })];
  assert.equal((await runTwinRound(deps(state, scripted([])), { userId: USER, trigger: "system" })).status, "already_ran");
  const later = fresh();
  later.docs = [doc("od_mp", "event_note", ["MP"], { knownAt: new Date(NOW + 3_600_000).toISOString() })];
  assert.equal((await runTwinRound(deps(later, scripted([])), { userId: USER, trigger: "system" })).status, "no_event");
});

test("a stale quote fills nothing (the market is shut), but the round still counts", async () => {
  const state = fresh();
  const stale = new Map([...prices].map(([t, p]) => [t, quote(t, p, NOW - 2 * 3_600_000)]));
  const r = await runTwinRound(deps(state, scripted([{ ticker: "MP", action: "trim", size: "small", reason: "the note weakens the case" }]), stale), { userId: USER, trigger: "system" });
  assert.equal(r.status, "decided");
  assert.equal(r.trades.length, 0);
  assert.match(r.skipped[0]!.why, /stale/);
  assert.equal(state.feed.length, 0);
  assert.equal(state.books[0]!.lastRoundDay, DAY);
});

test("the week's limit holds in the round: 10 trades in 7 days leave none", async () => {
  const state = fresh();
  for (let i = 0; i < 10; i++) state.trades.push({ id: `t${i}`, bookId: "book-1", userId: USER, day: i < 5 ? "2026-12-16" : "2026-12-17", at: "2026-12-16T16:00:00Z", ticker: "MP", side: "buy", shares: 1, quotePrice: 50, quoteAt: "2026-12-16T16:00:00Z", quoteSource: "x", bid: null, ask: null, fillPrice: 50, notional: 50, slippageBps: 0, roundId: null, docId: null, knownAt: "2026-12-16T16:00:00Z", build: false });
  const r = await runTwinRound(deps(state, scripted([])), { userId: USER, trigger: "system" });
  assert.equal(r.status, "no_trades_left");
});

test("holding everything is a round without trades or posts", async () => {
  const state = fresh();
  const r = await runTwinRound(deps(state, scripted([{ ticker: "MP", action: "hold", size: "small", reason: "nothing changes" }])), { userId: USER, trigger: "system" });
  assert.equal(r.status, "decided");
  assert.equal(r.trades.length, 0);
  assert.equal(state.feed.length, 0);
  assert.equal(state.docs.filter((x) => x.kind === "twin_trade").length, 0);
});

test("the material and the sentences: weights, no amounts; figures only as fact tokens", () => {
  const m = twinMaterial({ day: DAY, rows: [{ ticker: "MP", weight: 0.25, sector: "Materials" }], cashWeight: 0.025, left: 3, events: [doc("od_mp", "event_note", ["MP"])], macro: null, risk: null });
  assert.ok(m.includes("MP: 25.0%, Materials") && m.includes("Cash: 2.5%") && !m.includes("$"));
  const ids = { before: "F1", after: "F2", amount: "F3" };
  assert.equal(tradeSentence({ action: "exit", ticker: "MP", heldBefore: true }, ids, "X."), "I sold all of MP, which was {F1} of Falcon Duo. X.");
  assert.equal(tradeSentence({ action: "add", ticker: "XAR", heldBefore: false }, ids, "X."), "I put {F3} into XAR, now {F2} of Falcon Duo. X.");
  assert.equal(tradeTitle({ action: "add", ticker: "KKR", heldBefore: false }, compactMoney(14_213)), "Putting $14k into KKR");
  assert.equal(tradeTitle({ action: "add", ticker: "KKR", heldBefore: true }, compactMoney(1_250)), "Adding $1.3k to KKR");
  assert.equal(tradeTitle({ action: "exit", ticker: "MP", heldBefore: true }, "$900"), "Selling all of MP");
  assert.equal(compactMoney(850), "$850");
  assert.equal(compactMoney(2_000_000), "$2M");
});

test("two queue steps: the decision's plan survives JSON, fills stop between orders when time runs short, and a rerun never fills twice", async () => {
  const state = fresh();
  state.docs.push(doc("od_aapl", "test_report", ["AAPL"]));
  const decisions = [
    { ticker: "MP", action: "trim", size: "small", reason: "the note weakens the case" },
    { ticker: "AAPL", action: "trim", size: "small", reason: "the test does not support the read" },
  ];
  const dp = deps(state, scripted(decisions));
  const input = { userId: USER, trigger: "system" as const };
  const d = await decideTwinRound(dp, input);
  assert.equal(d.result.status, "decided");
  assert.equal(state.books[0]!.lastRoundDay, DAY, "the round counts once decided");
  assert.equal(state.trades.length, 0, "the decision step fills nothing");
  const plan = JSON.parse(JSON.stringify(d.plan)) as TwinPlan;
  assert.equal(plan.orders.length, 2);
  // A deadline already short: one order, then the progress for the next step.
  const first = await fillTwinRound(dp, input, plan, null, NOW + TWIN_FILL_MIN_MS - 1);
  assert.equal(first.finished, false);
  assert.equal(first.progress.next, 1);
  assert.equal(state.trades.length, 1);
  assert.equal(state.feed.length, 1, "each trade posts as it fills");
  // The step dies before writing its progress: the rerun from the start skips the order already filled.
  const rerun = await fillTwinRound(dp, input, plan, null, null);
  assert.equal(rerun.finished, true);
  assert.equal(state.trades.length, 2);
  assert.ok(rerun.progress.skipped.some((x) => /earlier attempt/.test(x.why)));
  assert.equal(state.feed.length, 2);
  assert.equal(state.runs[0]!.finish!.status, "ok");
});

/* ------------------------------------------------------------------ Falcon's own portfolio: the build */

const bars = (closes: number[]) => closes.map((close, i) => ({ date: new Date(Date.parse("2025-12-01") + i * 86_400_000).toISOString().slice(0, 10), open: close, high: close, low: close, close, volume: 1 }));

test("bar figures: returns over 1, 3, 6 and 12 months, volatility, the fall from the high; null when the history is short", () => {
  const up = bars(Array.from({ length: 260 }, (_, i) => 100 + i));
  const m = barMetrics(up);
  assert.ok(Math.abs(m.r1m! - (359 / 338 - 1)) < 1e-12);
  assert.ok(Math.abs(m.r12m! - (359 / 107 - 1)) < 1e-12);
  assert.equal(m.fromHigh, 0);
  assert.ok(m.vol! > 0);
  const short = barMetrics(bars([10, 11, 12]));
  assert.equal(short.r1m, null);
  assert.equal(short.vol, null);
});

const cand = (ticker: string, over: Partial<TwinCandidate> = {}): TwinCandidate => ({ ticker, name: `${ticker} Inc`, kind: "stock", sector: null, capBn: 100, metrics: barMetrics(bars(Array.from({ length: 260 }, (_, i) => 50 + i / 10))), barsAsOf: new Date(NOW - 86_400_000).toISOString(), trailingPe: 20, forwardPe: 18, dividendYield: 0.01, change52w: null, quoteAsOf: new Date(NOW - 60_000).toISOString(), held: false, ...over });

test("candidate lines: figures as facts with ids, no dollar sign", () => {
  const facts = new FactBook();
  const lines = candidateLines([cand("KKR", { sector: "Financials" })], facts);
  assert.match(lines[0]!, /^- KKR \(KKR Inc\), stock, Financials: cap F1=100bn, 1m F2=\+/);
  assert.ok(!lines[0]!.includes("$"));
  assert.equal(facts.get("F1")!.label, "KKR market value");
  assert.ok(facts.facts.every((f) => f.asOf));
});

const sectorsOf: Record<string, string> = { A: "Information Technology", B: "Information Technology", C: "Information Technology", D: "Financials", E: "Health Care", F: "Energy" };
const buildSector = (t: string) => sectorsOf[t] ?? null;

test("build targets: words become weights, one name at most 25%, one sector at most 40%, what no name can take stays cash", () => {
  const all = new Set(["A", "B", "C", "D", "E", "F", "SPY"]);
  const a = parseBuild({ view: "v", cash: "low", picks: ["A", "B", "C", "D", "E"].map((t) => ({ ticker: t, weight: "core", reason: "It leads its market." })) });
  const t = buildTargets(a, { allowed: all, sectorOf: buildSector });
  const tech = t.targets.filter((x) => sectorsOf[x.ticker] === "Information Technology").reduce((s, x) => s + x.weight, 0);
  assert.ok(tech <= 0.4 + 1e-9, `tech ${tech}`);
  assert.ok(t.targets.every((x) => x.weight <= 0.25 + 1e-9));
  assert.ok(Math.abs(t.targets.reduce((s, x) => s + x.weight, 0) + t.cash - 1) < 1e-9);
  // Two names only: each capped at the position limit, the rest in cash.
  const two = buildTargets(parseBuild({ cash: "low", picks: [{ ticker: "D", weight: "core", reason: "Fees grow." }, { ticker: "E", weight: "small", reason: "Steady demand." }] }), { allowed: all, sectorOf: buildSector });
  assert.ok(two.targets.every((x) => x.weight <= 0.25));
  assert.ok(two.cash > 0.5);
  // Unknown names, bad reasons and a 21st name drop out; a weight word defaults to standard.
  const bad = buildTargets(parseBuild({ cash: "huge", picks: [{ ticker: "ZZZ", weight: "core", reason: "x" }, { ticker: "A", weight: "giant", reason: "It rose 20%." }, { ticker: "B", reason: "Fine." }] }), { allowed: all, sectorOf: buildSector });
  assert.deepEqual(bad.targets.map((x) => [x.ticker, x.word]), [["B", "standard"]]);
  assert.deepEqual(bad.dropped.map((x) => x.ticker), ["ZZZ", "A"]);
  const many = buildTargets(parseBuild({ cash: "low", picks: Array.from({ length: 25 }, (_, i) => ({ ticker: `T${i}`, weight: "small", reason: "Fine." })) }), { allowed: new Set(Array.from({ length: 25 }, (_, i) => `T${i}`)), sectorOf: () => null });
  assert.equal(many.targets.length, 20);
});

test("build orders: names that do not fit are sold, then buys toward the targets, never more than the cash", () => {
  const px = new Map([["AAPL", 200], ["MP", 50], ["XAR", 100], ["VOOG", 400], ["D", 20], ["E", 10]]);
  const targets = [
    { ticker: "D", weight: 0.3, word: "core" as const, reason: "Fees grow." },
    { ticker: "AAPL", weight: 0.1, word: "small" as const, reason: "Steady." },
    { ticker: "E", weight: 0.5, word: "core" as const, reason: "Demand." },
  ];
  const { orders } = buildOrders({ positions, cash: 250, prices: px, targets });
  const sells = orders.filter((o) => o.side === "sell");
  assert.deepEqual(sells.map((o) => [o.ticker, o.action]), [["AAPL", "trim"], ["MP", "exit"], ["VOOG", "exit"], ["XAR", "exit"]]);
  assert.equal(sells.find((o) => o.ticker === "MP")!.reason, BUILD_EXIT_REASON);
  assert.ok(orders.findIndex((o) => o.side === "buy") === sells.length, "sells first");
  const cashAfterSells = 250 + sells.reduce((s, o) => s + o.shares * o.refPrice, 0);
  const spent = orders.filter((o) => o.side === "buy").reduce((s, o) => s + o.shares * o.refPrice, 0);
  assert.ok(spent <= cashAfterSells * 0.995 + 1e-6);
  assert.ok(Math.abs(orders.find((o) => o.ticker === "E")!.weightAfter - 0.5) < 0.01);
  // From cash: only buys.
  const fromCash = buildOrders({ positions: [], cash: 10_000, prices: px, targets });
  assert.ok(fromCash.orders.every((o) => o.side === "buy" && !o.heldBefore));
});

test("a reason's fact tokens move into the trade document's own facts", () => {
  const round = new FactBook();
  const id = round.add("KKR twelve month return", -0.23, "ret", "Falcon's daily prices", "2026-12-17T23:00:00Z");
  const doc = new FactBook();
  doc.add("KKR share before", 0, "pct", "code", "2026-12-18T15:00:00Z");
  const r = remapReason(`The stock is down {${id}} this year.`, round.facts, doc);
  assert.equal(r, "The stock is down {F2} this year.");
  assert.equal(doc.get("F2")!.value, -0.23);
});

/** A model that answers the build with the candidates' first names, citing one candidate fact. */
function builder(seen: { calls: number; agent?: string } = { calls: 0 }): ModelClient {
  return {
    dryRun: true,
    async call(c) {
      seen.calls++;
      seen.agent = c.agent.model;
      const fact = /KKR: cap (F\d+)=/.exec(c.user)?.[1] ?? "F1";
      const picks = ["KKR", "D", "E", "F", "SPY", "TLT"].map((t) => ({ ticker: t, weight: t === "SPY" ? "core" : "standard", reason: t === "KKR" ? `Fee earnings keep growing and the company is worth {${fact}}. It adds steady fees.` : "It adds a different source of return." }));
      return { json: { view: "A spread of sectors with a broad fund at the core.", cash: "low", picks }, thinking: "", usage: { ...ZERO_USAGE, costUsd: 0.25 }, stopReason: "end_turn", model: c.agent.model };
    },
  };
}

const buildCands = ["KKR", "D", "E", "F", "SPY", "TLT"].map((t) => cand(t, { kind: t === "SPY" || t === "TLT" ? "fund" : "stock", sector: t === "SPY" || t === "TLT" ? null : (sectorsOf[t] ?? "Financials") }));
const buildPrices = new Map([["KKR", 100], ["D", 20], ["E", 10], ["F", 30], ["SPY", 600], ["TLT", 90], ...prices]);

function buildDeps(state: MemoryTwinState, model: ModelClient | null, o: { stale?: boolean } = {}): TwinDeps {
  const qs = new Map([...buildPrices].map(([t, p]) => [t, quote(t, p, o.stale ? NOW - 3 * 3_600_000 : NOW - 60_000)]));
  return { ...deps(state, model, qs), sectorLookup: (t) => sectorsOf[t] ?? sectors[t] ?? null, candidates: async ({ held }) => [...held.map((t) => cand(t, { held: true })), ...buildCands] };
}

/** A model that improves the copy: keeps AAPL, adds four stocks, and asks for two funds the style does not offer. */
function improver(seen: { calls: number; agent?: string; system?: string; user?: string } = { calls: 0 }): ModelClient {
  return {
    dryRun: true,
    async call(c) {
      seen.calls++;
      seen.agent = c.agent.model;
      seen.system = c.system;
      seen.user = c.user;
      const fact = /- KKR \(.*?: cap (F\d+)=/.exec(c.user)?.[1] ?? "F1";
      const picks = ["AAPL", "KKR", "D", "E", "F", "SPY", "TLT"].map((t) => ({ ticker: t, weight: "standard", reason: t === "KKR" ? `Fee earnings keep growing and the company is worth {${fact}}. It adds steady fees.` : "It adds a different source of return." }));
      return { json: { view: "The same kind of portfolio with a wider spread.", cash: "low", picks }, thinking: "", usage: { ...ZERO_USAGE, costUsd: 0.25 }, stopReason: "end_turn", model: c.agent.model };
    },
  };
}

test("the first round improves the copy in the member's style: same kinds of assets, kept names stay, fills outside the trade counts, one post", async () => {
  const state: MemoryTwinState = { books: [book({ builtAt: null, lastBuildDay: null })], trades: [], docs: [doc("od_kkr", "event_note", ["KKR"], { day: "2026-12-16" })], runs: [], feed: [], kept: [{ userId: USER, ticker: "MP" }] };
  const seen = { calls: 0 } as { calls: number; agent?: string; system?: string; user?: string };
  const r = await runTwinRound(buildDeps(state, improver(seen)), { userId: USER, trigger: "system" });
  assert.equal(r.status, "decided", JSON.stringify(r.dropped));
  assert.equal(r.kind, "build");
  assert.equal(seen.agent, "claude-opus-5-5");
  // The copy's names come with weights, never amounts; only single stocks are offered (the copy holds no fund).
  assert.ok(seen.user!.includes("THE COPY OF THE MEMBER'S PORTFOLIO") && seen.user!.includes("- AAPL: 28.5%"));
  assert.ok(!seen.user!.includes("SPY (") && !seen.user!.includes("TLT ("), "funds are not the member's kind of asset");
  assert.ok(seen.system!.includes("single stocks") && !/from scratch|any names/i.test(seen.system!));
  assert.ok(!seen.user!.includes("$") && !seen.user!.includes("MP thesis"));
  assert.deepEqual(r.dropped.filter((x) => x.why === "not a candidate").map((x) => x.ticker).sort(), ["SPY", "TLT"]);
  const b = state.books[0]!;
  assert.deepEqual(b.seed, positions, "the copy it started from stays on record");
  assert.ok(b.builtAt, `built: ${JSON.stringify({ skipped: r.skipped, dropped: r.dropped, orders: r.orders.length })}`);
  assert.equal(b.lastBuildDay, DAY);
  assert.equal(b.lastRoundDay, DAY, "the build is the day's round");
  assert.ok(r.trades.every((t) => t.build));
  assert.ok(!r.trades.some((t) => t.ticker === "SPY" || t.ticker === "TLT"));
  // MP has an active thesis whose sell rule has not fired: never sold in full.
  assert.ok(b.positions.some((p) => p.ticker === "MP" && p.shares > 0), "MP stays");
  assert.ok(!r.orders.some((o) => o.ticker === "MP" && o.action === "exit"));
  assert.ok(r.trades.some((t) => t.ticker === "KKR" && t.side === "buy"));
  const val = valueTwin(b.positions, b.cash, buildPrices);
  assert.ok(val.rows.every((x) => x.weight! <= 0.285 + 1e-3), "no name above the cap or its weight in the copy");
  const kkr = state.docs.find((x) => x.kind === "twin_trade" && x.tickers[0] === "KKR")!;
  assert.equal(kkr.status, "cleared");
  assert.ok(kkr.facts.some((f) => f.label === "KKR market value"));
  assert.equal(kkr.body.build, true);
  assert.equal(state.feed.length, 1);
  const post = state.feed[0]!;
  assert.equal(post.title, "Starting Falcon Duo");
  assert.equal(post.dedupeKey, `twin_build:${DAY}`);
  assert.equal(post.data?.label, PAPER_LABEL);
  assert.match(post.body, /^I made Falcon Duo from a paper copy of your portfolio and improved it in your style: \d+ names/);
  assert.equal((await memoryTwinStore(state).tradeDays(USER)).length, 0, "the first round counts for no trade limit");
  assert.ok(state.runs[0]!.finish!.notes!.some((n) => n.startsWith("style: stock; risk copy")));
  // Once a day: a second build the same day stops before any model call.
  state.books = [{ ...state.books[0]!, builtAt: null }];
  const again = await runTwinRound(buildDeps(state, improver(seen)), { userId: USER, trigger: "system" });
  assert.equal(again.status, "already_ran");
  assert.equal(seen.calls, 1);
});

test("Duo off or paused: no build, no round, no model call; the schedule's checks agree", async () => {
  const seen = { calls: 0 };
  for (const [over, status] of [[{ enabledAt: null }, "off"], [{ status: "paused" as const }, "paused"]] as const) {
    const state: MemoryTwinState = { books: [book({ builtAt: null, lastBuildDay: null, ...over })], trades: [], docs: [], runs: [], feed: [] };
    const r = await runTwinRound(buildDeps(state, builder(seen)), { userId: USER, trigger: "schedule" });
    assert.equal(r.status, status);
    assert.equal(state.runs.length, 0);
    assert.equal(await memoryTwinStore(state, () => NOW).claimBuild("book-1", DAY), false);
  }
  assert.equal(seen.calls, 0);
  assert.equal(duoOn(book()), true);
  assert.equal(duoOn(book({ enabledAt: null })), false);
  assert.equal(duoOn(book({ status: "paused" })), false);
  assert.equal(duoOn(book({ status: "archived" })), false);
  assert.equal(buildAllowed(book({ enabledAt: null, lastBuildDay: null, lastRoundDay: null }), DAY), false);
  assert.equal(roundAllowed(book({ status: "paused", lastRoundDay: null }), DAY, true), false);
  assert.deepEqual([duoState(null), duoState(book({ enabledAt: null })), duoState(book()), duoState(book({ status: "paused" }))], ["off", "off", "on", "paused"]);
});

test("a Reset between the decision and the fills, or a pause, stops the fills", async () => {
  const state: MemoryTwinState = { books: [book({ builtAt: null, lastBuildDay: null })], trades: [], docs: [], runs: [], feed: [] };
  const d = await decideTwinRound(buildDeps(state, improver()), { userId: USER, trigger: "system" });
  assert.ok(d.plan && d.plan.bookId === "book-1");
  state.books = [{ ...state.books[0]!, status: "archived" }, book({ id: "book-2", builtAt: null, lastBuildDay: DAY })];
  const f = await fillTwinRound(buildDeps(state, improver()), { userId: USER, trigger: "system" }, d.plan!);
  assert.equal(f.result.status, "no_book");
  assert.equal(state.trades.length, 0);
  state.books = [book({ builtAt: null, lastBuildDay: DAY, status: "paused" })];
  const g = await fillTwinRound(buildDeps(state, improver()), { userId: USER, trigger: "system" }, d.plan!);
  assert.equal(g.result.status, "paused");
  assert.equal(state.trades.length, 0);
});

test("the style: kinds of assets, the risk band and the sector move scale a plan back toward the copy; kept names come back", () => {
  const k = (t: string, kind: "stock" | "fund") => ({ ticker: t, kind });
  const stocksOnly = styleClasses([k("AAPL", "stock"), k("MP", "stock")]);
  assert.deepEqual(stocksOnly, ["stock"]);
  assert.equal(inStyle(k("SPY", "fund"), stocksOnly), false);
  const mixed = styleClasses([k("AAPL", "stock"), k("VOO", "fund")]);
  assert.equal(inStyle(k("SPY", "fund"), mixed), true);
  assert.equal(inStyle(k("TLT", "fund"), mixed), false, "no bonds unless the copy holds some");
  assert.equal(inStyle(k("GLD", "fund"), mixed), false, "no gold unless the copy holds some");
  assert.equal(inStyle(k("IEF", "fund"), styleClasses([k("BND", "fund")])), true);
  // Risk: the copy at 20% volatility, a plan at 40%: only a fifth of the move is kept, so the risk ends a fifth higher.
  const vol: Record<string, number> = { A: 0.2, B: 0.2, C: 0.4 };
  const groups: Record<string, string> = { A: "X", B: "X", C: "X" };
  const blend = styleBlend({ copy: new Map([["A", 0.5], ["B", 0.5]]), plan: new Map([["C", 1]]), volOf: (t) => vol[t]!, groupOf: (t) => groups[t]! });
  assert.ok(Math.abs(blend.k - 0.2) < 1e-9);
  assert.ok(Math.abs(blend.riskAfter - 0.24) < 1e-9);
  assert.ok(Math.abs(blend.weights.get("A")! - 0.4) < 1e-9 && Math.abs(blend.weights.get("C")! - 0.2) < 1e-9);
  // The same risk but a whole new sector: the sector move holds it to 30%.
  const shift = styleBlend({ copy: new Map([["A", 1]]), plan: new Map([["B", 1]]), volOf: () => 0.2, groupOf: (t) => (t === "A" ? "X" : "Y") });
  assert.ok(Math.abs(shift.k - 0.3) < 1e-9);
  // A plan inside both bands is kept whole.
  assert.equal(styleBlend({ copy: new Map([["A", 1]]), plan: new Map([["A", 0.6], ["B", 0.4]]), volOf: () => 0.2, groupOf: () => "X" }).k, 1);
  assert.ok(Math.abs(portfolioRisk(new Map([["A", 0.5]]), () => 0.3) - 0.15) < 1e-12, "cash carries no risk");
  // A kept name the plan left out comes back at its copy weight (at most the cap) and the plan makes room.
  const kept = keepNames([{ ticker: "C", weight: 0.9, word: "core", reason: "r." }], new Map([["A", 0.3], ["B", 0.6]]), new Set(["A"]));
  assert.deepEqual(kept.map((t) => [t.ticker, +t.weight.toFixed(3), t.reason === THESIS_KEEP_REASON]), [["C", 0.655, false], ["A", 0.245, true]]);
  // Names only the copy has keep code's reason when the style keeps part of them.
  const st = styledTargets({ plan: [{ ticker: "C", weight: 1, word: "core", reason: "r." }], copy: new Map([["A", 0.5], ["B", 0.5]]), kept: new Set(), volOf: (t) => vol[t]!, sectorOf: () => null });
  assert.equal(st.targets.find((t) => t.ticker === "A")!.reason, STYLE_KEEP_REASON);
});

test("decision rounds keep the style: a kept name is never sold in full, an order out of the risk band is dropped", () => {
  const keep = clipDecisions({ positions, cash: 250, prices, decisions: [d("MP", "exit"), d("AAPL", "trim", "small")], left: 3, universe, sectorOf, keep: new Set(["MP"]) });
  assert.deepEqual(keep.orders.map((o) => o.ticker), ["AAPL"]);
  assert.match(keep.dropped[0]!.why, /sell rule/);
  const vol: Record<string, number> = { AAPL: 0.25, MP: 0.6, XAR: 0.2, VOOG: 0.18, KKR: 0.9 };
  const volOf = (t: string) => vol[t]!;
  const px = new Map([...prices, ["KKR", 100]]);
  // The book as it is (cash 2,000): its risk now is the anchor, and the band is tight.
  const value = 2000 + positions.reduce((a, p) => a + p.shares * px.get(p.ticker)!, 0);
  const anchor = positions.reduce((a, p) => a + ((p.shares * px.get(p.ticker)!) / value) * volOf(p.ticker), 0);
  const buy = clipDecisions({ positions, cash: 2000, prices: px, decisions: [{ ticker: "KKR", action: "add", size: "large", reason: "Fees grow." }], left: 3, universe: new Set([...universe, "KKR"]), sectorOf, risk: { volOf, anchor, band: 0.02 } });
  assert.equal(buy.orders.length, 0);
  assert.match(buy.dropped[0]!.why, /risk/);
  // A sale that brings the risk back toward the copy's is fine even outside the band.
  const back = clipDecisions({ positions, cash: 250, prices, decisions: [d("MP", "trim", "small")], left: 3, universe, sectorOf, risk: { volOf, anchor: anchor * 0.5, band: 0.2 } });
  assert.equal(back.orders.length, 1);
});

/** A fake database for the start, pause, resume and reset statements: one live book in memory, answered by the statement's shape. */
function duoDb(o: { book: Record<string, unknown> | null; portfolio?: boolean }) {
  const sql: { text: string; values: unknown[] }[] = [];
  let live = o.book ? { ...o.book } : null;
  const row = () => (live ? { r: live } : null);
  const db: Db = {
    async query<R>(text: string, values: unknown[] = []) {
      sql.push({ text, values });
      const rows = (x: unknown[]) => ({ rows: x as R[] });
      if (text.includes("from public.portfolio_positions")) return rows(o.portfolio === false ? [] : [{ ticker: "AAPL", kind: "stock", quantity: 2, avg_cost: 100, price: 200, market_value: 400, currency: "USD", account_currency: "USD" }]);
      if (text.includes("from public.portfolio_accounts")) return rows(o.portfolio === false ? [] : [{ cash: 100, currency: "USD" }]);
      if (text.startsWith("select to_jsonb(b) as r from public.twin_books")) return rows(live && live.status !== "archived" ? [row()] : []);
      if (text.includes("insert into public.twin_books")) {
        live = { id: "book-new", user_id: USER, status: "active", enabled_at: null, seed: JSON.parse(String(values[3])), cash: values[4], positions: JSON.parse(String(values[3])), start_value: values[2], seeded_at: "2026-12-18T00:00:00Z", created_at: "2026-12-18T00:00:00Z", updated_at: "2026-12-18T00:00:00Z" };
        return rows([row()]);
      }
      if (text.includes("set seed = $2::jsonb")) {
        if (!live || live.built_at) return rows([]);
        live = { ...live, seed: JSON.parse(String(values[1])), positions: JSON.parse(String(values[1])), cash: values[2], seed_cash: values[2], start_value: values[3] };
        return rows([row()]);
      }
      if (text.includes("set enabled_at = coalesce")) {
        live = live ? { ...live, enabled_at: live.enabled_at ?? "2026-12-18T15:00:00Z", status: "active" } : null;
        return rows(live ? [row()] : []);
      }
      if (text.includes("set status = 'paused'")) {
        if (!live || live.status !== "active" || !live.enabled_at) return rows([]);
        live = { ...live, status: "paused" };
        return rows([row()]);
      }
      if (text.includes("set status = 'active', updated_at")) {
        if (!live || live.status !== "paused") return rows([]);
        live = { ...live, status: "active" };
        return rows([row()]);
      }
      if (text.includes("office_twin_reset")) {
        const p = JSON.parse(String(values[0])) as Record<string, unknown>;
        live = { id: "book-reset", user_id: p.user_id, status: "active", enabled_at: "2026-12-18T15:00:00Z", seed: p.seed, positions: p.seed, cash: p.seed_cash, seed_cash: p.seed_cash, start_value: p.start_value, seeded_at: "2026-12-18T15:00:00Z", created_at: "2026-12-18T15:00:00Z", updated_at: "2026-12-18T15:00:00Z" };
        return rows([{ r: live }]);
      }
      if (text.includes("set prompt_hidden_at = now()")) {
        if (live) live = { ...live, prompt_hidden_at: "2026-12-18T15:00:00Z" };
        return rows([]);
      }
      return rows([]);
    },
  };
  return { db, sql, live: () => live };
}

test("Start Duo copies the portfolio as it is now and switches the book on; pause, resume and reset change only the state they name", async () => {
  // A book made by a save (off), never built: Start copies the portfolio again (AAPL and the cash) and turns it on.
  const off = duoDb({ book: { id: "book-1", user_id: USER, status: "active", enabled_at: null, built_at: null, seed: [], positions: [], cash: 900, start_value: 900, seeded_at: "2026-12-10T00:00:00Z", created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z" } });
  const started = await startDuo(off.db, USER);
  assert.ok(started.ok && started.book);
  assert.equal(duoState(started.book), "on");
  assert.deepEqual(started.book!.seed, [{ ticker: "AAPL", shares: 2, cost: 100 }]);
  assert.equal(started.book!.cash, 100);
  assert.equal(started.book!.seedCash, 100);
  assert.ok(!off.sql.some((q) => /^(update|delete)\s+(from\s+)?public\.twin_trades/i.test(q.text.trim())), "no trade is ever changed");
  // Pause only from on; resume only from paused.
  assert.equal(duoState((await pauseDuo(off.db, USER)).book), "paused");
  assert.equal((await pauseDuo(off.db, USER)).ok, false);
  assert.equal(duoState((await resumeDuo(off.db, USER)).book), "on");
  assert.equal((await resumeDuo(off.db, USER)).ok, false);
  // Reset: one database function archives the old book and starts a new copy, on.
  const reset = await resetDuo(off.db, USER);
  assert.ok(reset.ok);
  assert.equal(reset.book!.id, "book-reset");
  assert.equal(duoState(reset.book), "on");
  assert.equal(reset.book!.builtAt, null, "the new copy waits for the next build window");
  assert.ok(off.sql.some((q) => q.text.includes("public.office_twin_reset(")));
  // No book and nothing in US dollars: nothing to copy, nothing made.
  const empty = duoDb({ book: null, portfolio: false });
  assert.deepEqual(await startDuo(empty.db, USER), { book: null, ok: false, why: "nothing_to_copy" });
  assert.ok(!empty.sql.some((q) => q.text.includes("insert into")));
  // Not now: remembered on the book; the popup stays away for a week, and never shows once Duo is on.
  await hideDuoPrompt(off.db, USER);
  assert.ok(off.sql.some((q) => q.text.includes("prompt_hidden_at = now()")));
  const hiddenAt = "2026-12-18T15:00:00Z";
  assert.equal(duoPromptDue({ status: "active", enabledAt: null, promptHiddenAt: null }, NOW), true);
  assert.equal(duoPromptDue({ status: "active", enabledAt: null, promptHiddenAt: hiddenAt }, NOW + 86_400_000), false);
  assert.equal(duoPromptDue({ status: "active", enabledAt: null, promptHiddenAt: hiddenAt }, Date.parse(hiddenAt) + DUO_PROMPT_QUIET_DAYS * 86_400_000), true);
  assert.equal(duoPromptDue({ status: "active", enabledAt: hiddenAt, promptHiddenAt: null }, NOW), false);
  assert.equal(duoPromptDue(null, NOW), true);
});

test("a build with a shut market fills nothing: the book stays unbuilt for another day", async () => {
  const state: MemoryTwinState = { books: [book({ builtAt: null, lastBuildDay: null, seed: [], positions: [], cash: 10_000 })], trades: [], docs: [], runs: [], feed: [] };
  const r = await runTwinRound(buildDeps(state, builder(), { stale: true }), { userId: USER, trigger: "system" });
  assert.equal(r.status, "decided");
  assert.equal(r.trades.length, 0);
  assert.equal(state.books[0]!.builtAt, null);
  assert.equal(state.feed.length, 0);
});

test("a build waits for a step long enough for its model call, spending nothing", async () => {
  const state: MemoryTwinState = { books: [book({ builtAt: null, lastBuildDay: null })], trades: [], docs: [], runs: [], feed: [] };
  const seen = { calls: 0 };
  const r = await decideTwinRound(buildDeps(state, builder(seen)), { userId: USER, trigger: "schedule", deadlineMs: NOW + TWIN_BUILD_STEP_MS - 1 });
  assert.equal(r.result.status, "needs_long_step");
  assert.equal(seen.calls, 0);
  assert.equal(state.runs.length, 0);
  assert.equal(state.books[0]!.lastBuildDay, null);
});

test("a build with too few usable names stops before the day is claimed", async () => {
  const state: MemoryTwinState = { books: [book({ builtAt: null, lastBuildDay: null, seed: [], positions: [], cash: 10_000 })], trades: [], docs: [], runs: [], feed: [] };
  const few: ModelClient = { dryRun: true, call: async () => ({ json: { view: "v", cash: "low", picks: [{ ticker: "KKR", weight: "core", reason: "Fees." }] }, thinking: "", usage: ZERO_USAGE, stopReason: null, model: "m" }) };
  const r = await runTwinRound(buildDeps(state, few), { userId: USER, trigger: "system" });
  assert.equal(r.status, "too_few_names");
  assert.equal(state.books[0]!.lastBuildDay, null);
  assert.equal(state.runs[0]!.finish!.status, "failed");
});

test("after the build: the weekly review runs without an event and may buy a new candidate", async () => {
  const state = fresh();
  state.docs = [];
  const seen: { user?: string } = {};
  const model = scripted([{ ticker: "KKR", action: "add", size: "medium", reason: "Fee earnings keep growing. It adds a steady business." }], seen);
  const event = await runTwinRound(buildDeps(state, model), { userId: USER, trigger: "schedule" });
  assert.equal(event.status, "no_event", "an event round still needs research on a held name");
  const r = await runTwinRound(buildDeps(state, model), { userId: USER, trigger: "schedule", mode: "review" });
  assert.equal(r.status, "decided");
  assert.equal(r.kind, "review");
  assert.ok(seen.user!.includes("weekly review") && seen.user!.includes("KKR (KKR Inc)"));
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0]!.ticker, "KKR");
  assert.equal(r.trades[0]!.build, false);
  // A medium buy is 5% of the book; the cash it has cuts it (no leverage).
  assert.deepEqual(r.orders[0]!.clippedBy, ["cash"]);
  assert.equal(state.feed[0]!.title, "Putting $249 into KKR");
  assert.match(state.feed[0]!.body, /^I put \$249 into KKR, now 2\.49% of Falcon Duo\. Fee earnings keep growing\./);
});

test("the Twin's schedule: builds on session days from 10:00 New York, the review on Wednesday from 11:00, nothing on a holiday or weekend", () => {
  const ny = (iso: string) => Date.parse(iso);
  assert.deepEqual(twinScheduleDue(ny("2026-12-16T15:30:00Z")), { build: true, review: false }); // Wed 10:30 New York
  assert.deepEqual(twinScheduleDue(ny("2026-12-16T16:30:00Z")), { build: true, review: true }); // Wed 11:30
  assert.deepEqual(twinScheduleDue(ny("2026-12-16T20:45:00Z")), { build: false, review: false }); // 15:45, too near the close
  assert.deepEqual(twinScheduleDue(ny("2026-12-19T16:30:00Z")), { build: false, review: false }); // Saturday
  assert.deepEqual(twinScheduleDue(ny("2026-12-25T16:30:00Z")), { build: false, review: false }); // Christmas
  assert.ok(estimateTwinBuildUsd() > 0.3 && estimateTwinBuildUsd() < 3);
});

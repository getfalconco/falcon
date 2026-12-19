// The Twin's round: clipping to the fixed limits, sizing, the quote check, paper fills, the book lifecycle's seed, and a
// whole round in memory with a scripted model (pure; no database, no model call, no network).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelClient } from "../src/fund/llm.ts";
import type { Quote } from "../src/fund/paper.ts";
import { ZERO_USAGE } from "../src/fund/types.ts";
import { codeOnlyCompliance } from "../src/office/docs.ts";
import { decideTwinRound, fillTwinRound, memoryTwinStore, runTwinRound, tradeSentence, twinMaterial, TWIN_FILL_MIN_MS, type MemoryTwinState, type TwinDeps, type TwinPlan } from "../src/office/handlers/twin.ts";
import { seedFromRows } from "../src/office/twin-book.ts";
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

test("no shorts, no names outside the copy, no leverage", () => {
  const r = clipDecisions({ positions: [{ ticker: "AAPL", shares: 1, cost: null }, { ticker: "XAR", shares: 18, cost: null }], cash: 0, prices, decisions: [d("MP", "trim"), d("TSLA", "add"), d("AAPL", "add")], left: 3, universe: new Set(["AAPL", "MP", "XAR"]), sectorOf });
  assert.equal(r.orders.length, 0);
  assert.match(r.dropped.find((x) => x.ticker === "MP")!.why, /no shorts/);
  assert.match(r.dropped.find((x) => x.ticker === "TSLA")!.why, /not a name/);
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

test("reasons: no digits, copy rules fixed, read after 'because'", () => {
  assert.equal(cleanReason("Because the Pentagon deal looks less certain."), "the Pentagon deal looks less certain");
  assert.equal(cleanReason("MP's contract news — weaker than hoped"), "MP's contract news, weaker than hoped");
  assert.equal(cleanReason("the test shows further falls.}"), "the test shows further falls");
  assert.equal(cleanReason("see {Fx} here"), "see Fx here");
  assert.equal(cleanReason("revenue fell 20%"), null);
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

test("the seed: US dollar stock-like positions with a ticker, summed, cost known only when every part has one", () => {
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
});

/* ------------------------------------------------------------------ a whole round in memory */

const USER = "00000000-0000-4000-8000-000000000001";

function book(over: Partial<TwinBook> = {}): TwinBook {
  return { id: "book-1", userId: USER, status: "active", currency: "USD", seededAt: "2026-12-10T00:00:00Z", startValue: 10_000, seed: positions, cash: 250, positions, lastRoundDay: null, createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z", ...over };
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

test("a round trims on an event, fills on paper, writes the document and one feed post with the label", async () => {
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
  assert.equal(post.dedupeKey, `twin_trade:${DAY}`);
  assert.equal(post.body, "In my copy I trimmed MP from 25.0% to 20.0% of the portfolio, because the new note says the price floor deal is less certain.");
  assert.equal(state.runs[0]!.finish!.status, "ok");
  assert.equal(r.costUsd, 0.004);
});

test("no event on the copy's names: no round, no model call", async () => {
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
  for (let i = 0; i < 10; i++) state.trades.push({ id: `t${i}`, bookId: "book-1", userId: USER, day: i < 5 ? "2026-12-16" : "2026-12-17", at: "2026-12-16T16:00:00Z", ticker: "MP", side: "buy", shares: 1, quotePrice: 50, quoteAt: "2026-12-16T16:00:00Z", quoteSource: "x", bid: null, ask: null, fillPrice: 50, notional: 50, slippageBps: 0, roundId: null, docId: null, knownAt: "2026-12-16T16:00:00Z" });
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
  const m = twinMaterial({ day: DAY, rows: [{ ticker: "MP", weight: 0.25, sector: "Materials" }], cashWeight: 0.025, universe: ["MP"], left: 3, events: [doc("od_mp", "event_note", ["MP"])], macro: null, risk: null });
  assert.ok(m.includes("MP: 25.0%, Materials") && m.includes("Cash: 2.5%") && !m.includes("$"));
  assert.equal(tradeSentence({ action: "exit", ticker: "MP", heldBefore: true, reason: "x" }, "F1", "F2"), "In my copy I sold all of MP, which was {F1} of the portfolio, because x.");
  assert.equal(tradeSentence({ action: "add", ticker: "XAR", heldBefore: false, reason: "x" }, "F1", "F2"), "In my copy I bought XAR, now {F2} of the portfolio, because x.");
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
  assert.equal(state.feed.length, 0, "the post waits for the last order");
  // The step dies before writing its progress: the rerun from the start skips the order already filled.
  const rerun = await fillTwinRound(dp, input, plan, null, null);
  assert.equal(rerun.finished, true);
  assert.equal(state.trades.length, 2);
  assert.ok(rerun.progress.skipped.some((x) => /earlier attempt/.test(x.why)));
  assert.equal(state.feed.length, 1);
  assert.equal(state.runs[0]!.finish!.status, "ok");
});

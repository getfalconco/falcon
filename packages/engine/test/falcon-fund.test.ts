// Falcon Fund: schedule (New York time, DST, holidays), wake routing, risk rules, compliance checks
// (look-ahead, unsourced figures), paper fills and NAV, the S&P comparison, the stores, and a whole
// mocked day end to end (no model calls, no database).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { addDays, isNyseSession } from "../src/study/abnormal.ts";
import { attribution } from "../src/fund/attribution.ts";
import { lookAheadIssues, textIssues, unknownSourceIssues, hasHalt } from "../src/fund/compliance.ts";
import { answerProblems, mapTexts, textsOf, type FundCtx } from "../src/fund/context.ts";
import { cleanCopy, copyProblems, unsourcedNumbers } from "../src/fund/copy.ts";
import { ACTIVE_SECTORS, DEFAULT_LIMITS } from "../src/fund/config.ts";
import { clampLimits, contributions } from "../src/fund/desk-close.ts";
import { planAnalysts, STARTS_LATER, verdictByCode } from "../src/fund/desk-morning.ts";
import { analystRunCost, estimateDay, fitAnalystTokens, wakeBuckets } from "../src/fund/estimate.ts";
import { FactBook, renderFacts } from "../src/fund/facts.ts";
import { fileStore } from "../src/fund/file-store.ts";
import { costOf, mockModel } from "../src/fund/llm.ts";
import { yahooSymbol } from "../src/fund/market.ts";
import { NO_SECTOR, routeWake, runDay, runSlot, wake } from "../src/fund/orchestrator.ts";
import { bookTrades, fillFor, navPoint, orderFor, quoteProblem, valuation, versusBenchmark, type Quote } from "../src/fund/paper.ts";
import { earningsGapObservations, openToCloseAbnormal, score } from "../src/fund/quant.ts";
import { maxWeightFor, passesAll, riskChecks } from "../src/fund/risk.ts";
import { AGENTS, DEPARTMENTS, GENERALIST_ROW, analystFor, agentsOf, isActiveAgent } from "../src/fund/roster.ts";
import { dueSlots, inWakeHours, isLastSessionOfWeek, marketStatus, nextSlot, slotMinutes } from "../src/fund/schedule.ts";
import { copyStore, memoryStore, openStore } from "../src/fund/store.ts";
import type { Bar, FundData, StoryRow } from "../src/fund/data.ts";
import { ZERO_USAGE, type AgentRun, type FundDoc, type Limits, type Trade } from "../src/fund/types.ts";
import { WAKE_HOURS } from "../src/fund/config.ts";
// @ts-expect-error plain .mjs without types
import { SECTORS } from "../../../apps/web/scripts/sic-sectors.mjs";

const ms = (iso: string) => Date.parse(iso);
const LIMITS: Limits = { ...DEFAULT_LIMITS, setAt: "2026-12-01T00:00:00Z", setBy: "test" };

// ------------------------------------------------------------------ schedule

test("schedule: slots resolve in New York time in winter (EST) and summer (EDT)", () => {
  // 2026-12-17 is EST (UTC-5): 08:00 New York is 13:00 UTC.
  assert.deepEqual(dueSlots(ms("2026-12-17T12:59:00Z"), new Set()).due, []);
  assert.deepEqual(dueSlots(ms("2026-12-17T13:00:00Z"), new Set()).due.map((d) => d.slot), ["0800"]);
  assert.deepEqual(dueSlots(ms("2026-12-17T14:31:00Z"), new Set()).due.map((d) => d.slot), ["0800", "0830", "0900", "0915", "0930"]);
  // 2026-07-15 is EDT (UTC-4): 08:00 New York is 12:00 UTC.
  assert.deepEqual(dueSlots(ms("2026-07-15T11:59:00Z"), new Set()).due, []);
  assert.deepEqual(dueSlots(ms("2026-07-15T12:00:00Z"), new Set()).due.map((d) => d.slot), ["0800"]);
  const late = dueSlots(ms("2026-07-15T12:47:00Z"), new Set(["2026-07-15|0800"])).due;
  assert.deepEqual(late, [{ slot: "0830", day: "2026-07-15", lateMinutes: 17 }]);
});

test("schedule: the DST switch days keep 08:00 New York", () => {
  // DST starts Sunday 2026-03-08: Monday the 9th, 08:00 EDT = 12:00 UTC.
  assert.deepEqual(dueSlots(ms("2026-03-09T12:00:00Z"), new Set()).due.map((d) => d.slot), ["0800"]);
  assert.deepEqual(dueSlots(ms("2026-03-06T12:00:00Z"), new Set()).due, []); // Friday before: 07:00 EST
  // DST ends Sunday 2026-11-01: Monday the 2nd, 08:00 EST = 13:00 UTC.
  assert.deepEqual(dueSlots(ms("2026-11-02T12:30:00Z"), new Set()).due, []);
  assert.deepEqual(dueSlots(ms("2026-11-02T13:00:00Z"), new Set()).due.map((d) => d.slot), ["0800"]);
});

test("schedule: holidays and weekends run nothing; the morning is skipped after 15:30", () => {
  assert.equal(isNyseSession("2026-12-25"), false);
  assert.deepEqual(dueSlots(ms("2026-12-25T15:00:00Z"), new Set()), { due: [], missed: [] });
  assert.deepEqual(dueSlots(ms("2026-12-19T15:00:00Z"), new Set()), { due: [], missed: [] }); // Saturday
  const r = dueSlots(ms("2026-12-17T20:31:00Z"), new Set()); // 15:31 EST
  assert.deepEqual(r.due, []);
  assert.deepEqual(r.missed.map((m) => m.slot), ["0800", "0830", "0900", "0915", "0930"]);
  assert.deepEqual(dueSlots(ms("2026-12-17T21:00:00Z"), new Set()).due.map((d) => d.slot), ["1600"]);
});

test("schedule: the close follows early closes; the weekly slot is on the week's last session", () => {
  assert.equal(slotMinutes("1600", "2026-11-27"), 13 * 60); // day after Thanksgiving closes at 13:00
  assert.equal(isLastSessionOfWeek("2026-12-18"), true);
  assert.equal(isLastSessionOfWeek("2026-12-17"), false);
  assert.equal(slotMinutes("weekly", "2026-12-18"), 16 * 60 + 30);
  assert.equal(slotMinutes("weekly", "2026-12-17"), null);
  // Christmas week: Thursday 2026-12-24 is the last session (Friday is a holiday).
  assert.equal(isLastSessionOfWeek("2026-12-24"), true);
  const n = nextSlot(ms("2026-12-18T21:40:00Z")); // after the weekly slot on Friday
  assert.deepEqual([n.day, n.slot], ["2026-12-21", "0800"]);
});

test("market status and wake hours", () => {
  assert.equal(marketStatus(ms("2026-12-17T15:00:00Z")).state, "open");
  assert.equal(marketStatus(ms("2026-12-17T14:00:00Z")).state, "pre");
  assert.equal(marketStatus(ms("2026-12-17T21:30:00Z")).state, "after");
  assert.equal(marketStatus(ms("2026-12-19T15:00:00Z")).state, "closed");
  assert.equal(inWakeHours(ms("2026-12-17T15:00:00Z"), WAKE_HOURS), true);
  assert.equal(inWakeHours(ms("2026-12-17T21:30:00Z"), WAKE_HOURS), false);
  assert.equal(inWakeHours(ms("2026-12-19T15:00:00Z"), WAKE_HOURS), false);
});

// ------------------------------------------------------------------ roster

test("roster: one agent per department, adding agents is a config change", () => {
  assert.equal(DEPARTMENTS.length, 11);
  for (const d of DEPARTMENTS) assert.ok(AGENTS.some((a) => a.department === d.id), d.id);
  assert.equal(new Set(AGENTS.map((a) => a.id)).size, AGENTS.length);
});

test("roster: Research is eleven sector analysts, one per GICS sector, each with a sector focus", () => {
  const analysts = agentsOf("research");
  assert.equal(analysts.length, 11);
  assert.deepEqual(analysts.map((a) => a.coverage?.[0]).sort(), [...(SECTORS as string[])].sort((a: string, b: string) => a.localeCompare(b)));
  for (const a of analysts) {
    assert.equal(a.coverage?.length, 1);
    assert.ok(a.focus && a.focus.length > 20, a.id);
    assert.equal(analystFor(a.coverage![0]!)?.id, a.id);
  }
  assert.equal(analystFor("Industrials")?.id, "theo-marsh"); // day 1's analyst keeps his history
  assert.equal(analystFor(null), null);
  assert.equal(new Set(AGENTS.map((a) => a.name)).size, AGENTS.length);
});

test("analyst plan: only sectors with stories, held names or watched earnings run; the rest are recorded as no input today", () => {
  const sectorOf = (t: string) => ({ AAPL: "Information Technology", XOM: "Energy", CTAS: "Industrials", JPM: "Financials" } as Record<string, string>)[t] ?? null;
  const stories = [story({ id: "news:1", ticker: "AAPL" }), story({ id: "news:2", ticker: "AAPL" }), story({ id: "news:3", ticker: "NOSIC" })];
  const all = SECTORS as string[];
  const morning = planAnalysts({ stories, held: ["CTAS"], earnings: ["JPM"], wake: false, sectorOf, active: all });
  const ran = Object.fromEntries(morning.run.map((r) => [r.agent.coverage![0], r]));
  assert.deepEqual(Object.keys(ran).sort(), ["Financials", "Industrials", "Information Technology"]);
  assert.deepEqual(ran["Information Technology"]!.stories.map((x: StoryRow) => x.id), ["news:1", "news:2"]);
  assert.deepEqual(ran["Industrials"]!.held, ["CTAS"]);
  assert.deepEqual(ran["Financials"]!.earnings, ["JPM"]);
  assert.equal(morning.skipped.length, 8);
  assert.ok(morning.skipped.every((x) => x.reason === "no input today"));
  assert.deepEqual(morning.uncovered, ["NOSIC"]);
  // A wake-up wakes only the analysts whose sector has a story; held names wait for the morning.
  const w = planAnalysts({ stories: [story({ id: "news:4", ticker: "XOM" })], held: ["CTAS"], earnings: ["JPM"], wake: true, sectorOf, active: all });
  assert.deepEqual(w.run.map((r) => r.agent.coverage![0]), ["Energy"]);
  assert.equal(w.skipped.length, 10);
});

test("active sectors: four analysts work; the other seven start later, never run, and their sectors' stories are recorded as not covered", () => {
  assert.deepEqual([...ACTIVE_SECTORS].sort(), ["Financials", "Health Care", "Industrials", "Information Technology"]);
  const working = agentsOf("research").filter((a) => isActiveAgent(a));
  assert.deepEqual(working.map((a) => a.coverage![0]).sort(), [...ACTIVE_SECTORS].sort());
  assert.ok(AGENTS.filter((a) => a.department !== "research").every((a) => isActiveAgent(a)));
  const sectorOf = (t: string) => ({ AAPL: "Information Technology", XOM: "Energy", CVX: "Energy", NUE: "Materials", CTAS: "Industrials" } as Record<string, string>)[t] ?? null;
  const morning = planAnalysts({ stories: [story({ id: "news:1", ticker: "AAPL" }), story({ id: "news:2", ticker: "XOM" }), story({ id: "news:3", ticker: "CVX" })], held: ["CTAS", "NUE"], earnings: [], wake: false, sectorOf });
  assert.deepEqual(morning.run.map((r) => r.agent.coverage![0]).sort(), ["Industrials", "Information Technology"]);
  const later = morning.skipped.filter((x) => x.reason === STARTS_LATER);
  assert.equal(later.length, 7);
  assert.ok(later.every((x) => !isActiveAgent(AGENTS.find((a) => a.id === x.agentId)!)));
  assert.deepEqual(morning.skipped.filter((x) => x.reason === "no input today").map((x) => AGENTS.find((a) => a.id === x.agentId)!.coverage![0]).sort(), ["Financials", "Health Care"]);
  assert.deepEqual(morning.notCovered, [{ sector: "Energy", tickers: ["XOM", "CVX"] }, { sector: "Materials", tickers: ["NUE"] }]);
  // A wake-up never reaches an analyst who starts later.
  const w = planAnalysts({ stories: [story({ id: "news:4", ticker: "XOM" })], held: [], earnings: [], wake: true, sectorOf });
  assert.deepEqual(w.run, []);
  const r = routeWake([story({ id: "news:4", ticker: "XOM" }), story({ id: "news:5", ticker: "NOSIC" })], new Set(), new Set(), sectorOf);
  assert.deepEqual(r.stories, []);
  assert.deepEqual(r.analysts, []);
  assert.deepEqual(r.notCovered, [{ sector: "Energy", tickers: ["XOM"], storyIds: ["news:4"] }, { sector: NO_SECTOR, tickers: ["NOSIC"], storyIds: ["news:5"] }]);
  assert.match(r.reason, /2 stories in sectors not covered yet/);
  const mixed = routeWake([story({ id: "news:6", ticker: "AAPL" }), story({ id: "news:7", ticker: "XOM" })], new Set(), new Set(), sectorOf);
  assert.deepEqual(mixed.stories.map((x) => x.id), ["news:6"]);
  assert.deepEqual(mixed.analysts, [analystFor("Information Technology")!.id]);
  assert.deepEqual(mixed.notCovered.map((n) => n.sector), ["Energy"]);
});

test("wake routing: each story goes to the analyst of its sector", () => {
  const sectorOf = (t: string) => ({ AAPL: "Information Technology", MRNA: "Health Care" } as Record<string, string>)[t] ?? null;
  const r = routeWake([story({ id: "news:1", ticker: "AAPL" }), story({ id: "news:2", ticker: "MRNA" }), story({ id: "news:3", ticker: "AAPL" })], new Set(), new Set(), sectorOf);
  assert.deepEqual(r.analysts, [analystFor("Information Technology")!.id, analystFor("Health Care")!.id]);
});

test("store copy: every record and the state reach the new store, and a second copy changes nothing", async () => {
  const from = memoryStore();
  const to = memoryStore();
  await from.setState({ capital: 1_000_000, inceptionDay: "2026-12-17" });
  await from.put("docs", { id: "doc_1", at: "2026-12-17T15:00:00Z", day: "2026-12-17", kind: "idea", agentId: "theo-marsh", runId: null, title: "t", summary: "s", body: {}, facts: [], sources: [], parents: [] } as FundDoc);
  await from.put("trades", { id: "trade_1", at: "2026-12-17T15:54:00Z", day: "2026-12-17", ticker: "ESLT", side: "buy", shares: 29, quotePrice: 834.81, quoteAt: "2026-12-17T15:53:47Z", quoteSource: "test", bid: 729.8, ask: 737.98, fillPrice: 835.39, slippageBps: 7, commission: 1, notional: 24226, orderType: "market", proposalId: "p", executionDocId: "e" });
  const counts = await copyStore(from, to);
  assert.deepEqual(counts.docs, { from: 1, to: 1 });
  assert.deepEqual(counts.trades, { from: 1, to: 1 });
  assert.equal(counts.state.from, counts.state.to);
  await copyStore(from, to);
  assert.equal((await to.list("trades")).length, 1);
  assert.equal((await to.state()).inceptionDay, "2026-12-17");
});

// ------------------------------------------------------------------ wake routing

function story(p: Partial<StoryRow> & { id: string }): StoryRow {
  return { kind: "news", ticker: "AAA", headline: "Headline", summary: "", body: "", url: "", source: "", form: "", publishedAt: "2026-12-16T14:00:00Z", classifiedAt: "2026-12-16T14:01:00Z", impact: "high", eventType: "earnings_result", confidence: "high", affected: [{ ticker: "AAA", role: "primary", direction: "positive" }], ...p };
}

test("wake routing: high stories go to Research and the PM; mid earnings only on watched names", () => {
  const watch = new Set(["HELD"]);
  const r = routeWake(
    [
      story({ id: "news:1" }),
      story({ id: "news:2", ticker: "HELD", impact: "mid" }),
      story({ id: "news:3", ticker: "OTHER", impact: "mid" }),
      story({ id: "news:4", ticker: "HELD", impact: "mid", eventType: "product_launch" }),
      story({ id: "news:5", ticker: null }),
      story({ id: "news:6", eventType: "macro" }),
    ],
    watch,
    new Set(),
    () => "Industrials",
  );
  assert.deepEqual(r.stories.map((s) => s.id), ["news:1", "news:2"]);
  assert.deepEqual(r.watched.map((s) => s.id), ["news:2"]);
  assert.deepEqual(r.routedTo, ["research", "pm"]);
  assert.deepEqual(routeWake([story({ id: "news:1" })], watch, new Set(["news:1"]), () => "Industrials").stories, []);
});

// ------------------------------------------------------------------ copy, facts, compliance

test("copy rules: dashes, middle dots, emojis and AI labels are found and cleaned", () => {
  assert.deepEqual(copyProblems("Plain text, fine."), []);
  assert.ok(copyProblems("Revenue rose — again").length);
  assert.ok(copyProblems("a · b").length);
  assert.ok(copyProblems("great \u{1F680}").length);
  assert.ok(copyProblems("AI-powered insight").length);
  assert.equal(copyProblems(cleanCopy("Revenue rose — again · ok")).length, 0);
});

test("facts: tokens render with formatting; unknown tokens are reported", () => {
  const b = new FactBook();
  const a = b.add("NAV", 1_002_345.678, "usd", "book", "2026-12-17T21:00:00Z");
  const r = b.add("Return", 0.01234, "ret", "book", "2026-12-17T21:00:00Z");
  const out = renderFacts(`NAV {${a}}, return {${r}}, ghost {F99}`, b.facts);
  assert.match(out.text, /NAV \$1,002,346, return \+1\.23%/);
  assert.deepEqual(out.unknown, ["F99"]);
  assert.equal(b.add("NAV", 1_002_345.678, "usd", "book", "2026-12-17T21:00:00Z"), a); // same fact, same id
});

test("compliance: figures need a fact or a verbatim quote", () => {
  const facts = new FactBook();
  const f = facts.add("Return", 0.05, "ret", "book", "2026-12-17T00:00:00Z");
  assert.deepEqual(unsourcedNumbers(`The fund rose {${f}} this week.`), []);
  assert.deepEqual(unsourcedNumbers("The stock jumped 12% on the news."), ["12%"]);
  assert.deepEqual(unsourcedNumbers('Management said "revenue of $31.3 billion" for the year.', ["Jabil sees revenue of $31.3 billion for fiscal 2026"]), []);
  assert.deepEqual(unsourcedNumbers('Management said "revenue of $40 billion".', ["Jabil sees revenue of $31.3 billion"]), ["$40 billion"]);
  assert.deepEqual(unsourcedNumbers("The 8-K for Q3 on 2026-12-16 and FY27 guidance."), []);
  const issues = textIssues("It rose 7% — fast {F9}", facts.facts, [], "test");
  assert.ok(issues.some((i) => i.rule === "unsourced_number"));
  assert.ok(issues.some((i) => i.rule === "copy"));
  assert.ok(issues.some((i) => i.rule === "unknown_fact"));
  assert.equal(hasHalt(issues), false); // text problems are flags, not halts
});

test("compliance: an input stamped after the run is look-ahead and halts", () => {
  const start = "2026-12-17T14:15:00Z";
  const ok = lookAheadIssues([{ kind: "story", id: "news:1", label: "s", asOf: "2026-12-17T14:14:00Z" }], start, "x");
  assert.deepEqual(ok, []);
  const skew = lookAheadIssues([{ kind: "quote", id: "q", label: "q", asOf: "2026-12-17T14:15:30Z" }], start, "x");
  assert.deepEqual(skew, []); // within the clock grace
  const bad = lookAheadIssues([{ kind: "prices", id: "bars:2026-12-17", label: "bars", asOf: "2026-12-17T23:00:00Z" }], start, "x");
  assert.equal(bad.length, 1);
  assert.equal(bad[0]!.rule, "look_ahead");
  assert.equal(hasHalt(bad), true);
  const unknown = unknownSourceIssues(["news:404"], [{ kind: "story", id: "news:1", label: "", asOf: start }], "x");
  assert.equal(unknown.length, 1);
  assert.equal(hasHalt(unknown), true);
});

test("answers: ids and enums are not scanned or rewritten; rule breaks send an answer back", () => {
  const ans = { ticker: "BRK.B", sources: ["news:12345"], thesis: "Up 15% today", reasoning: "ok" };
  assert.deepEqual(textsOf(ans), ["Up 15% today", "ok"]);
  assert.equal(mapTexts(ans, (s) => s.toUpperCase()).ticker, "BRK.B");
  const p = answerProblems("ir", { title: "T", letter: "We made 3.5% — nice", reasoning: "" }, [], []);
  assert.equal(p.length, 2);
  assert.deepEqual(answerProblems("ir", { title: "T" }, [], []), ["missing field letter", "missing field reasoning"]);
});

// ------------------------------------------------------------------ paper trading

const Q = (price: number, bid: number | null, ask: number | null): Pick<Quote, "price" | "bid" | "ask"> => ({ price, bid, ask });

test("fills: tight bracketing quotes fill at the touch, others at last plus slippage, plus impact and commission", () => {
  const buy = fillFor("buy", 100, Q(100, 99.98, 100.02));
  assert.equal(buy.basis, "bid_ask");
  assert.equal(buy.fillPrice, Math.round(100.02 * 1.0002 * 1e4) / 1e4);
  assert.equal(buy.commission, 1); // 100 x $0.005 = $0.50, minimum $1
  const sell = fillFor("sell", 100, Q(100, 99.98, 100.02));
  assert.equal(sell.fillPrice, Math.round(99.98 * 0.9998 * 1e4) / 1e4);
  const wide = fillFor("buy", 10, Q(50, 48, 52));
  assert.equal(wide.basis, "last_plus_slippage");
  assert.equal(wide.fillPrice, Math.round(50 * 1.0005 * 1.0002 * 1e4) / 1e4);
  const stale = fillFor("buy", 10, Q(309.37, 311.64, 313.47)); // ask far above the last trade: not used
  assert.equal(stale.basis, "last_plus_slippage");
  assert.ok(stale.slippageBps >= 0 && stale.slippageBps < 10);
  const big = fillFor("buy", 100_000, Q(1, 0.999, 1.001));
  assert.equal(big.commission, Math.round(Math.min(500, big.notional * 0.01) * 100) / 100);
});

function trade(p: Partial<Trade> & Pick<Trade, "ticker" | "side" | "shares" | "fillPrice">): Trade {
  return { id: `t${Math.random()}`, at: "2026-12-17T15:00:00Z", day: "2026-12-17", quotePrice: p.fillPrice, quoteAt: "2026-12-17T15:00:00Z", quoteSource: "test", bid: null, ask: null, slippageBps: 0, commission: 0, notional: p.shares * p.fillPrice, orderType: "market", proposalId: "p", executionDocId: "e", ...p };
}

test("book and NAV: buys, sells, shorts and covers; realized P&L; valuation", () => {
  const trades = [
    trade({ ticker: "AAA", side: "buy", shares: 100, fillPrice: 50, commission: 1 }),
    trade({ ticker: "AAA", side: "sell", shares: 40, fillPrice: 60, commission: 1 }),
    trade({ ticker: "BBB", side: "short", shares: 10, fillPrice: 200, commission: 1 }),
  ];
  const book = bookTrades(100_000, trades);
  assert.equal(book.cash, 100_000 - 5000 - 1 + 2400 - 1 + 2000 - 1);
  assert.equal(book.positions.get("AAA")!.shares, 60);
  assert.equal(book.positions.get("BBB")!.shares, -10);
  assert.equal(book.realizedPnl, 400);
  const v = valuation(book, new Map([["AAA", 55], ["BBB", 190]]));
  assert.equal(v.longValue, 3300);
  assert.equal(v.shortValue, 1900);
  assert.equal(v.nav, book.cash + 3300 - 1900);
  // Covering the short at 190 realizes 100.
  const covered = bookTrades(100_000, [...trades, trade({ ticker: "BBB", side: "cover", shares: 10, fillPrice: 190 })]);
  assert.equal(covered.realizedPnl, 500);
  assert.equal(covered.positions.get("BBB")?.shares ?? 0, 0);
  assert.throws(() => bookTrades(100_000, [trade({ ticker: "AAA", side: "sell", shares: 1, fillPrice: 10 })]));
});

test("orders from target weights: whole shares, never crossing zero", () => {
  assert.deepEqual(orderFor(0, 0.05, 1_000_000, 100), { side: "buy", shares: 500, targetShares: 500, cutAtZero: false });
  assert.deepEqual(orderFor(500, 0.02, 1_000_000, 100), { side: "sell", shares: 300, targetShares: 200, cutAtZero: false });
  assert.deepEqual(orderFor(500, -0.02, 1_000_000, 100), { side: "sell", shares: 500, targetShares: 0, cutAtZero: true });
  assert.deepEqual(orderFor(0, -0.01, 1_000_000, 100), { side: "short", shares: 100, targetShares: -100, cutAtZero: false });
  assert.deepEqual(orderFor(-100, 0, 1_000_000, 100), { side: "cover", shares: 100, targetShares: 0, cutAtZero: false });
  assert.equal(orderFor(500, 0.05, 1_000_000, 100), null);
});

test("S&P 500 comparison: returns from inception and the difference in points", () => {
  const r = versusBenchmark(1_000_000, 1_030_000, 700, 714);
  assert.ok(Math.abs(r.fundReturn - 0.03) < 1e-12);
  assert.ok(Math.abs(r.spyReturn - 0.02) < 1e-12);
  assert.ok(Math.abs(r.differencePp - 1) < 1e-9);
  const book = bookTrades(1_000_000, [trade({ ticker: "AAA", side: "buy", shares: 1000, fillPrice: 100 })]);
  const prev = navPoint({ day: "2026-12-16", at: "2026-12-16T21:00:00Z", capital: 1_000_000, book, prices: { AAA: { price: 100, at: "x", source: "t" } }, spy: { price: 700, at: "x" }, inceptionSpy: 700, previous: null, kind: "close" });
  const p = navPoint({ day: "2026-12-17", at: "2026-12-17T21:00:00Z", capital: 1_000_000, book, prices: { AAA: { price: 110, at: "x", source: "t" } }, spy: { price: 707, at: "x" }, inceptionSpy: 700, previous: prev, kind: "close" });
  assert.equal(p.nav, 1_010_000);
  assert.ok(Math.abs(p.dayReturn! - 10_000 / 1_000_000) < 1e-12);
  assert.ok(Math.abs(p.spyDayReturn! - 0.01) < 1e-12);
  assert.ok(Math.abs(p.fundReturn - 0.01) < 1e-12);
});

test("daily contributions add up to the NAV change", () => {
  const prevShares = new Map([["AAA", 100]]);
  const nowShares = new Map([["AAA", 150], ["BBB", -10]]);
  const prev = { prices: { AAA: { price: 10, at: "", source: "" } } } as never;
  const todays = [trade({ ticker: "AAA", side: "buy", shares: 50, fillPrice: 11, commission: 1 }), trade({ ticker: "BBB", side: "short", shares: 10, fillPrice: 20, commission: 1 })];
  const c = contributions(prev, prevShares, nowShares, { AAA: { price: 12 }, BBB: { price: 19 } }, todays);
  const byT = Object.fromEntries(c.map((x) => [x.ticker, x.pnl]));
  assert.equal(byT.AAA, 150 * 12 - 100 * 10 - 550 - 1); // 249
  assert.equal(byT.BBB, -190 + 200 - 1); // 9
});

// ------------------------------------------------------------------ risk

const info = { ticker: "AAA", price: 100, sector: "Information Technology", adv20: 50_000_000, vol: 0.02 };

test("risk: caps clamp to the binding limit; rules reject breaches; reductions always pass", () => {
  // The experiment rules: largest position 10% (binding once the stress cap is looser than that).
  const cap = maxWeightFor(info, 1_000_000, { ...LIMITS, maxStressLossPct: 0.03 });
  assert.equal(cap.binding, "position");
  assert.equal(cap.weight, 0.1);
  assert.equal(maxWeightFor(info, 1_000_000, LIMITS).binding, "stress"); // 1.5% / 20% gap = 7.5%
  const thin = maxWeightFor({ ...info, adv20: 2_000_000 }, 1_000_000, LIMITS);
  assert.equal(thin.binding, "liquidity");
  assert.ok(Math.abs(thin.weight - 0.02) < 1e-12);
  const wild = maxWeightFor({ ...info, vol: 0.1 }, 1_000_000, LIMITS);
  assert.equal(wild.binding, "stress"); // 4 x 10% = 40% worst case: 1.5% / 40%
  assert.ok(Math.abs(wild.weight - 0.015 / 0.4) < 1e-12);

  const base = { ticker: "AAA", nav: 1_000_000, cash: 1_000_000, holdings: [], limits: LIMITS, info, dayReturn: 0, currentShares: 0 };
  assert.equal(passesAll(riskChecks({ ...base, targetWeight: 0.04, targetShares: 400 })), true);
  const tooBig = riskChecks({ ...base, targetWeight: 0.12, targetShares: 1200 });
  assert.equal(tooBig.find((c) => c.rule === "position size")!.pass, false);
  const cheap = riskChecks({ ...base, info: { ...info, price: 3 }, targetWeight: 0.01, targetShares: 3000 });
  assert.equal(cheap.find((c) => c.rule === "price")!.pass, false);
  const stopped = riskChecks({ ...base, dayReturn: -0.035, targetWeight: 0.01, targetShares: 100 });
  assert.equal(passesAll(riskChecks({ ...base, dayReturn: -0.025, targetWeight: 0.01, targetShares: 100 })), true); // under the 3% daily loss limit
  const short = riskChecks({ ...base, targetWeight: -0.02, targetShares: -200 });
  assert.equal(short.find((c) => c.rule === "short exposure")!.pass, false); // no short selling
  assert.equal(stopped.find((c) => c.rule === "daily loss limit")!.pass, false);
  const holdings = [{ ticker: "AAA", shares: 800, price: 100, sector: "Information Technology" }];
  assert.equal(passesAll(riskChecks({ ...base, holdings, currentShares: 800, dayReturn: -0.05, targetWeight: 0.02, targetShares: 200 })), true);
  // Sector: six 5% tech names (30%) plus one more breach the 30% sector limit.
  const tech = ["B", "C", "D", "E", "F", "G"].map((t) => ({ ticker: t, shares: 500, price: 100, sector: "Information Technology" }));
  const sec = riskChecks({ ...base, holdings: tech, cash: 700_000, targetWeight: 0.04, targetShares: 400 });
  assert.equal(sec.find((c) => c.rule === "sector concentration")!.pass, false);
});

test("committee limits are clamped into their safe ranges", () => {
  const r = clampLimits({ max_position_pct: 30, max_gross_pct: 100, max_short_pct: 25, max_sector_pct: 25, max_names: 25.4, min_cash_pct: 2, daily_loss_limit_pct: 2, min_price: 5, max_adv_pct: 1, max_stress_loss_pct: 1.5 });
  // The experiment rules are fixed: 10% position, no shorts, 30% sector, 3% daily loss, whatever the committee answers.
  assert.equal(r.limits.maxPositionPct, 0.1);
  assert.equal(r.limits.maxShortPct, 0);
  assert.equal(r.limits.maxSectorPct, 0.3);
  assert.equal(r.limits.dailyLossLimitPct, 0.03);
  assert.equal(r.limits.maxNames, 25);
  assert.equal(r.notes.filter((n) => n.includes("experiment rules")).length, 4);
  assert.equal(r.notes.length, 4);
});

// ------------------------------------------------------------------ quant

function series(dates: string[], start: number, step: (i: number) => number): Bar[] {
  let px = start;
  return dates.map((date, i) => {
    const open = px;
    px = px * (1 + step(i));
    return { date, open, high: Math.max(open, px), low: Math.min(open, px), close: px, volume: 1_000_000 };
  });
}

function sessions(from: string, n: number): string[] {
  const out: string[] = [];
  let d = from;
  while (out.length < n) {
    if (isNyseSession(d)) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

test("quant: scores, open-to-close abnormal returns, and no outcome after the run", () => {
  const s = score([{ ticker: "A", date: "2026-01-02", abnormal: 0.02 }, { ticker: "A", date: "2026-01-03", abnormal: -0.01 }, { ticker: "A", date: "2026-01-04", abnormal: 0.03 }], "long", []);
  assert.equal(s.n, 3);
  assert.equal(s.hits, 2);
  assert.ok(Math.abs(s.meanSigned! - 0.04 / 3) < 1e-12);
  const short = score([{ ticker: "A", date: "2026-01-02", abnormal: -0.02 }], "short", []);
  assert.equal(short.hits, 1);

  const d = sessions("2026-11-02", 20);
  const etf = series(d, 100, () => 0);
  const stock = series(d, 50, (i) => (i === 10 ? 0.05 : 0.01));
  const idx = new Map(etf.map((b, i) => [b.date, i]));
  const r = openToCloseAbnormal(stock, 10, 1, etf, idx)!;
  assert.ok(Math.abs(r - 0.05) < 1e-12);
  // An earnings gap: the event day opens 3% above the prior close against a flat ETF.
  const gapped = stock.map((b, i) => (i === 10 ? { ...b, open: stock[9]!.close * 1.03, close: stock[9]!.close * 1.03 * 1.01 } : b));
  const windows = new Map([["AAA", gapped]]);
  const obs = earningsGapObservations([{ ticker: "AAA", eventDate: d[10]! }], windows, etf, 1, "long", d[19]!);
  assert.equal(obs.length, 1);
  assert.equal(earningsGapObservations([{ ticker: "AAA", eventDate: d[10]! }], windows, etf, 1, "short", d[19]!).length, 0);
  // The exit falls after the last bar the run may read: excluded.
  assert.equal(earningsGapObservations([{ ticker: "AAA", eventDate: d[10]! }], windows, etf, 5, "long", d[12]!).length, 0);
});

test("quant: the code's verdict", () => {
  const t = (p: Partial<ReturnType<typeof base>>) => ({ ...base(), ...p });
  function base() {
    return { test: "news_event" as const, label: "", condition: "", status: "ok" as const, reason: null, horizonSessions: 1, n: 100, hits: 60, hitRate: 0.6, wilsonLo: 0.52, wilsonHi: 0.69, pValue: 0.05, meanSigned: 0.01, meanLo: 0, meanHi: 0.02, baseRate: 0.5, baseN: 400, firstDate: null, lastDate: null, recent: [] };
  }
  assert.equal(verdictByCode([t({})]), "supports");
  assert.equal(verdictByCode([t({ wilsonLo: 0.45 })]), "mixed");
  assert.equal(verdictByCode([t({ wilsonLo: 0.3, wilsonHi: 0.45 })]), "contradicts");
  assert.equal(verdictByCode([t({ status: "insufficient" as never })]), "insufficient");
  assert.equal(verdictByCode([t({ wilsonLo: 0.52, baseRate: 0.55 })]), "mixed"); // above a half but not above the base rate
});

// ------------------------------------------------------------------ model cost, symbols

test("cost per call at list price; Yahoo symbols", () => {
  assert.ok(Math.abs(costOf("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 }) - 4) < 1e-12);
  assert.ok(Math.abs(costOf("claude-haiku-5-5", { inputTokens: 0, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0, thinkingTokens: 0 }) - 0.51) < 1e-12);
  assert.equal(yahooSymbol("BRK.B"), "BRK-B");
  assert.equal(yahooSymbol("DX-Y.NYB"), "DX-Y.NYB");
  assert.equal(yahooSymbol("^VIX"), "^VIX");
});

// ------------------------------------------------------------------ stores

test("storage: auto falls back to the local folder without a database; files round-trip", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fund-"));
  const s = await openStore("auto", null, dir);
  assert.equal(s.kind, "file");
  await assert.rejects(openStore("pg", null, dir), /DATABASE_URL/);
  await s.put("slots", { id: "slot_a", day: "2026-12-17", slot: "0800", status: "running", startedAt: "2026-12-17T13:00:00Z", finishedAt: null, runIds: [], note: "", lateMinutes: 0 });
  await s.put("slots", { id: "slot_a", day: "2026-12-17", slot: "0800", status: "done", startedAt: "2026-12-17T13:00:00Z", finishedAt: "2026-12-17T13:01:00Z", runIds: [], note: "", lateMinutes: 0 });
  await s.put("slots", { id: "slot_b", day: "2026-12-16", slot: "0800", status: "done", startedAt: "2026-12-16T13:00:00Z", finishedAt: null, runIds: [], note: "", lateMinutes: 0 });
  const again = fileStore(dir);
  const all = await again.list("slots");
  assert.deepEqual(all.map((r) => [r.id, r.status]), [["slot_b", "done"], ["slot_a", "done"]]);
  assert.deepEqual((await again.list("slots", { from: "2026-12-17" })).map((r) => r.id), ["slot_a"]);
  await again.setState({ capital: 5 });
  assert.equal((await fileStore(dir).state()).capital, 5);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("storage: trades are insert-only in memory too", async () => {
  const m = memoryStore();
  const t = trade({ id: "t1", ticker: "AAA", side: "buy", shares: 1, fillPrice: 10 });
  await m.put("trades", t);
  await m.put("trades", { ...t, shares: 999 });
  assert.equal((await m.list("trades"))[0]!.shares, 1);
});

// ------------------------------------------------------------------ a mocked day end to end

function fakeData(now: string, opts: { badQuote?: boolean; fetches?: { fresh: boolean }[] } = {}): FundData {
  const days = sessions("2026-01-02", 400).filter((d) => d <= "2026-12-16");
  const mk = (seed: number, drift: number) => series(days, 50 + seed, (i) => drift + 0.01 * Math.sin(i * 0.7 + seed));
  const bars: Record<string, Bar[]> = { AAPL: mk(1, 0.001), SPY: mk(2, 0.0005), JPM: mk(3, -0.0005) };
  const stories = [
    story({ id: "news:1", ticker: "AAPL", publishedAt: "2026-12-16T22:00:00Z", classifiedAt: "2026-12-16T22:01:00Z", headline: "AAPL beats and raises" }),
    story({ id: "news:2", ticker: "JPM", publishedAt: "2026-12-17T15:20:00Z", classifiedAt: "2026-12-17T15:21:00Z", headline: "JPM cuts guidance", eventType: "guidance_change", affected: [{ ticker: "JPM", role: "primary", direction: "negative" }] }),
  ];
  const visible = (asOf: string) => stories.filter((s) => s.classifiedAt <= asOf);
  const cut = (asOf: string) => {
    const nyHour = new Date(Date.parse(asOf) - 5 * 3_600_000);
    const last = nyHour.getUTCHours() >= 18 ? nyHour.toISOString().slice(0, 10) : addDays(nyHour.toISOString().slice(0, 10), -1);
    return last;
  };
  return {
    async stories(q) {
      return visible(q.asOf).filter((s) => q.impacts.includes(s.impact) && s.publishedAt >= q.from && s.publishedAt <= q.to);
    },
    async storiesById(ids, asOf) {
      return visible(asOf).filter((s) => ids.includes(s.id));
    },
    async wakeStories(cursor, asOf) {
      return visible(asOf).filter((s) => !cursor || s.classifiedAt > cursor);
    },
    async bars(tickers, from, to, asOf) {
      const m = new Map<string, Bar[]>();
      for (const t of tickers) if (bars[t]) m.set(t, bars[t]!.filter((b) => b.date >= from && b.date <= to && b.date <= cut(asOf)));
      return m;
    },
    async earnings() {
      return [];
    },
    async macroCalendar() {
      return [];
    },
    async earningsEvents() {
      return days.slice(20, 200).filter((_, i) => i % 7 === 0).map((d) => ({ ticker: "AAPL", eventDate: d, sectorEtf: "SPY" }));
    },
    async eventWindows() {
      return new Map([["AAPL", bars.AAPL!]]);
    },
    async newsOutcomes() {
      return Array.from({ length: 40 }, (_, i) => ({ storyId: `news:o${i}`, ticker: "ZZZ", eventType: "earnings_result", impact: "high" as const, labelDirection: "positive", abnormal: i % 3 === 0 ? -0.01 : 0.02, exitDate: "2026-11-01", publishedAt: "2026-10-30T12:00:00Z" }));
    },
    async quotes(symbols, q) {
      opts.fetches?.push({ fresh: !!q?.fresh });
      const at = new Date(Date.parse(now) - 60_000).toISOString();
      const m = new Map<string, Quote>();
      for (const s of symbols) {
        const last = bars[s]?.[bars[s]!.length - 1]?.close ?? 100;
        // badQuote: the ESLT case of 2026-12-17, a bid and ask far below the last trade.
        const [bid, ask] = opts.badQuote && s !== "SPY" ? [last * 0.874, last * 0.884] : [last * 0.9999, last * 1.0001];
        m.set(s, { symbol: s, price: last, bid, ask, at, source: "test quote", previousClose: last, currency: "USD" });
      }
      return m;
    },
    async fred() {
      return new Map([["DGS10", { points: [{ date: "2026-12-15", value: 4.8 }], fetchedAt: "2026-12-16T00:00:00Z" }]]);
    },
    async close() {},
  };
}

test("a mocked day: data to trades, every step recorded, nothing after the run time", async () => {
  let clock = ms("2026-12-17T15:00:00Z"); // 10:00 New York, market open
  const store = memoryStore();
  const ctx: FundCtx = { store, data: fakeData("2026-12-17T15:00:00Z"), model: mockModel(), now: () => new Date((clock += 1000)), capUsd: 15, log: () => undefined, capital: 1_000_000 };
  const recs = await runDay(ctx);
  assert.deepEqual(recs.map((r) => [r.slot, r.status]), [["0800", "done"], ["0830", "done"], ["0900", "done"], ["0915", "done"], ["0930", "done"]]);
  const docs = await store.list("docs");
  const kinds = new Set(docs.map((d) => d.kind));
  for (const k of ["data_pack", "macro_view", "idea", "quant_report", "proposal", "risk_review", "compliance_record", "execution"]) assert.ok(kinds.has(k as never), k);
  const trades = await store.list("trades");
  assert.equal(trades.length, 1); // the one positive story (AAPL); JPM's story is not out yet at 10:00
  assert.equal(trades[0]!.ticker, "AAPL");
  assert.equal(trades[0]!.side, "buy");
  const runs = await store.list("runs");
  assert.ok(runs.length >= 8);
  for (const r of runs) assert.deepEqual(r.issues.filter((i) => i.rule === "look_ahead"), [], `${r.agentId} saw data from after its run`);
  // Lineage: the trade's proposal relies on the idea, which came from the story.
  const prop = docs.find((d) => d.id === trades[0]!.proposalId)!;
  const idea = docs.find((d) => d.id === prop.body.ideaId)!;
  assert.equal(idea.body.triggerStoryId, "news:1");
  const att = attribution(docs, trades);
  assert.equal(att.funnel.executed, 1);
  assert.ok(att.departments.find((d) => d.id === "research")!.inTrades === 1);
  assert.ok(att.departments.find((d) => d.id === "quant")!.inTrades === 1);

  // At 10:30 a new high story arrives on JPM: the wake reaches the Financials analyst and the PM (a short idea, which the fund cannot trade).
  clock = ms("2026-12-17T15:30:00Z");
  ctx.data = fakeData("2026-12-17T15:30:00Z");
  const w = await wake(ctx);
  assert.ok(w);
  assert.equal(w!.status, "done");
  assert.deepEqual(w!.storyIds, ["news:2"]);
  assert.ok(w!.routedTo.includes("research") && w!.routedTo.includes("pm"));
  const after = await store.list("trades");
  assert.equal(after.length, 1); // no short selling: the short idea is recorded, not traded
  assert.ok(after.every((t) => t.side !== "short"));
  // The same story does not wake the desk twice.
  assert.equal(await wake(ctx), null);
});

test("quote check: bad quotes are rejected in code, fetched once more, then the order is deferred", async () => {
  // ESLT, 2026-12-17: last 834.81, bid 729.80, ask 737.98 (does not bracket the last trade).
  assert.match(quoteProblem({ price: 834.81, bid: 729.8, ask: 737.98 }, 55e6)!, /do not bracket/);
  // CTAS, same day: brackets, but a 1,485 bps spread on a stock trading about $500M a day.
  assert.match(quoteProblem({ price: 220.11, bid: 204.93, ask: 237.74 }, 502e6)!, /spread/);
  // The same wide spread on a thin stock (under $50M a day) passes: it fills at the last price plus slippage.
  assert.equal(quoteProblem({ price: 220.11, bid: 204.93, ask: 237.74 }, 20e6), null);
  assert.equal(quoteProblem({ price: 100, bid: 99.99, ask: 100.01 }, 1e9), null);
  assert.equal(quoteProblem({ price: 100, bid: null, ask: null }, 1e9), null);
  assert.match(quoteProblem({ price: 100, bid: 100.2, ask: 100.1 }, 1e9)!, /above ask/);

  let clock = ms("2026-12-17T15:00:00Z");
  const store = memoryStore();
  const fetches: { fresh: boolean }[] = [];
  const ctx: FundCtx = { store, data: fakeData("2026-12-17T15:00:00Z", { badQuote: true, fetches }), model: mockModel(), now: () => new Date((clock += 1000)), capUsd: 15, log: () => undefined, capital: 1_000_000 };
  await runDay(ctx);
  assert.equal((await store.list("trades")).length, 0);
  const props = (await store.list("docs")).filter((d) => d.kind === "proposal");
  assert.ok(props.length >= 1);
  for (const p of props) {
    assert.equal(p.body.status, "deferred");
    assert.match(String((p.body.execution as { note: string }).note), /^bad quote/);
  }
  assert.ok(fetches.some((f) => f.fresh), "a bad quote is fetched once more");
  const msgs = await store.list("messages");
  assert.ok(msgs.some((m) => m.kind === "alert" && m.subject.startsWith("Bad quote")));
});

test("compliance audit: a past fill on a bad quote is flagged once and the trade is kept", async () => {
  const store = memoryStore();
  await store.setState({ capital: 1_000_000 });
  const trade: Trade = { id: "trade_20261217_209f4fbf", at: "2026-12-17T15:54:07Z", day: "2026-12-17", ticker: "AAA", side: "buy", shares: 29, quotePrice: 834.81, quoteAt: "2026-12-17T15:53:47Z", quoteSource: "test", bid: 729.8, ask: 737.98, fillPrice: 835.39, slippageBps: 7, commission: 1, notional: 24226.32, orderType: "market", proposalId: "doc_x", executionDocId: "doc_exec_x" };
  await store.put("trades", trade);
  const ctx: FundCtx = { store, data: fakeData("2026-12-17T21:00:00Z"), model: mockModel(), now: () => new Date("2026-12-17T21:00:00Z"), capUsd: 15, log: () => undefined, capital: 1_000_000 };
  const { auditFills } = await import("../src/fund/desk-trade.ts");
  const flags = await auditFills(ctx, { kind: "manual", note: "test" });
  assert.equal(flags.length, 1);
  assert.equal(flags[0]!.body.tradeId, trade.id);
  assert.equal(flags[0]!.body.flag, "bad_quote");
  assert.deepEqual(await store.list("trades"), [trade]);
  assert.equal((await auditFills(ctx, { kind: "manual", note: "again" })).length, 0);
});

test("retest: a corrected idea is tested again and the old report is kept, marked superseded", async () => {
  const store = memoryStore();
  await store.setState({ capital: 1_000_000 });
  const now = "2026-12-17T16:45:00Z";
  const idea: FundDoc = { id: "doc_20261217_idea0001", at: "2026-12-17T15:37:00Z", day: "2026-12-17", kind: "idea", agentId: "theo-marsh", runId: null, title: "Cintas beat", summary: "Beat and raise.", body: { ticker: "CTAS", direction: "long", horizon: 5, eventType: "guidance_change", impact: "high", labelDirection: "positive", sectorEtf: "XLY", sector: "Consumer Discretionary", status: "open" }, facts: [], sources: [], parents: [] };
  const old: FundDoc = { ...idea, id: "doc_20261217_rep00001", kind: "quant_report", agentId: "iris-kato", title: "Test of Cintas beat: mixed", body: { ideaId: idea.id, ticker: "CTAS", verdict: "mixed", tests: [] }, parents: [idea.id] };
  await store.put("docs", idea);
  await store.put("docs", old);
  const ctx: FundCtx = { store, data: fakeData(now), model: mockModel(), now: () => new Date(now), capUsd: 15, log: () => undefined, capital: 1_000_000 };
  const { retestIdea } = await import("../src/fund/desk-morning.ts");
  const r = await retestIdea(ctx, idea.id, "Cintas is Industrials (XLI).");
  const docs = await store.list("docs");
  const after = docs.find((d) => d.id === old.id)!;
  assert.equal(r.idea.body.sectorEtf, "XLI");
  assert.ok(r.report);
  assert.equal(after.status, "superseded");
  assert.equal(after.body.supersededBy, r.report!.id);
  assert.deepEqual(docs.find((d) => d.id === r.report!.id)!.body.supersedes, [old.id]);
  assert.equal(docs.filter((d) => d.kind === "quant_report").length, 2);
});

// ------------------------------------------------------------------ the daily cap, attribution, the estimate

test("daily cap: a step the cap stops is skipped with its name and the reason, on the run, the slot, a Compliance record and a message to Operations", async () => {
  let clock = ms("2026-12-17T13:30:00Z"); // 08:30 New York
  const store = memoryStore();
  const live = { ...mockModel(), dryRun: false }; // a model that counts as real, so the cap applies
  const ctx: FundCtx = { store, data: fakeData("2026-12-17T13:30:00Z"), model: live, now: () => new Date((clock += 1000)), capUsd: 0.01, log: () => undefined, capital: 1_000_000 };
  const rec = await runSlot(ctx, "0830");
  const runs = await store.list("runs");
  const capped = runs.filter((r) => r.skipReason === "daily_cap");
  assert.ok(capped.length >= 1);
  for (const r of capped) {
    assert.equal(r.status, "skipped");
    assert.match(r.notes[0]!, /^Daily cap \$0\.01 reached: 08:30 analysts skipped/);
  }
  assert.ok(capped.every((r) => rec.runIds.includes(r.id)));
  assert.ok(rec.skippedAgents?.some((x) => capped.some((r) => r.agentId === x.agentId) && /Daily cap/.test(x.reason)));
  assert.match(rec.note, /0 of \d+ active analysts ran/);
  const records = (await store.list("docs")).filter((d) => d.kind === "compliance_record" && d.body.capSkip);
  assert.equal(records.length, capped.length);
  assert.equal(records[0]!.agentId, agentsOf("compliance")[0]!.id);
  assert.match(records[0]!.title, /^Daily cap \$0\.01 reached: .+, 08:30 analysts skipped$/);
  const msgs = (await store.list("messages")).filter((m) => m.to === "operations" && m.kind === "alert");
  assert.equal(msgs.length, capped.length);
});

test("attribution: day 1's generalist ideas count on their own row, not under the Industrials analyst", () => {
  const idea = (id: string, at: string): FundDoc => ({ id, at, day: at.slice(0, 10), kind: "idea", agentId: "theo-marsh", runId: null, title: id, summary: "", body: { ticker: id }, facts: [], sources: [], parents: [] });
  const att = attribution([idea("ESLT", "2026-12-17T15:37:28Z"), idea("CTAS", "2026-12-17T15:37:28Z"), idea("MRNA", "2026-12-17T15:51:37Z"), idea("GE", "2026-12-18T13:31:00Z")], []);
  assert.equal(att.analysts[0]!.agentId, GENERALIST_ROW.id);
  assert.equal(att.analysts[0]!.label, "Generalist, day 1");
  assert.equal(att.analysts[0]!.ideas, 3);
  assert.equal(att.analysts.find((a) => a.agentId === "theo-marsh")!.ideas, 1);
  assert.equal(att.analysts.length, 12);
  // No generalist ideas: no generalist row.
  assert.equal(attribution([idea("GE", "2026-12-18T13:31:00Z")], []).analysts.length, 11);
});

test("estimate: analyst tokens fit from measured runs, wakes grouped by the 5-minute check, and the day priced step by step", () => {
  const usage = (inTok: number, out: number) => ({ ...ZERO_USAGE, cacheWriteTokens: inTok, outputTokens: out });
  const fit = fitAnalystTokens([
    { stories: 2, attempts: 1, usage: usage(3000, 1000) },
    { stories: 10, attempts: 2, usage: usage(14000, 2000) },
  ]);
  assert.equal(Math.round(fit.base), 2000);
  assert.equal(Math.round(fit.perStory), 500);
  assert.equal(fit.out, 1000);
  assert.equal(fit.attempts, 1.5);
  // Opus 5.5: 7,000 tokens written at $5 and 1,000 out at $20 a million, times 1.5 attempts.
  assert.ok(Math.abs(analystRunCost(fit, 10, "claude-opus-5-5") - 1.5 * (7000 * 5 + 1000 * 20) / 1e6) < 1e-9);
  // Checks at minutes 1, 6, 11: two stories before 09:31 go to the 09:31 check; 09:32 and 09:35 share the 09:36 check; after 16:00 nothing.
  const at = (hhmm: string) => ms(`2026-12-17T${hhmm}:00Z`);
  assert.deepEqual(wakeBuckets([at("14:10"), at("14:20"), at("14:32"), at("14:35"), at("14:50"), at("21:05")], at("14:31"), at("21:00")), [2, 2, 1]);
  const run = (department: AgentRun["department"], agentId: string, cost: number, kind: "schedule" | "wake" = "schedule"): AgentRun => ({ id: `r_${agentId}_${kind}`, agentId, department, day: "2026-12-17", trigger: kind === "wake" ? { kind: "wake", wakeId: "w", storyIds: [] } : { kind: "schedule", slot: "0800" }, startedAt: "2026-12-17T13:00:00Z", finishedAt: null, status: "ok", model: "claude-sonnet-5-5", effort: "medium", promptVersion: "fund-v2", usage: { ...ZERO_USAGE, cacheWriteTokens: (cost / 2.5) * 1e6, costUsd: cost }, thinking: "", reasoning: "", inputs: [], outputs: [], error: null, dryRun: false, notes: [], issues: [], attempts: 1 });
  const e = estimateDay({
    capUsd: 15,
    analysts: [{ agent: analystFor("Industrials")!, morningStories: 4, morningRuns: true, wakes: [1, 3] }],
    fit,
    ideaRate: { morning: 0.5, wake: 0.5 },
    proposeRate: 1,
    runs: [run("data", "nora-vale", 0.01), run("pm", "marcus-hale", 0.05), run("pm", "marcus-hale", 0.04, "wake"), run("quant", "iris-kato", 0.02)],
  });
  const steps = e.rows.map((r) => r.step);
  assert.ok(steps.includes("08:30 analysts") && steps.includes("Wake-ups, analysts") && steps.includes("Wake-ups, PM"));
  assert.equal(e.rows.find((r) => r.step === "Wake-ups, analysts")!.runs, 2);
  assert.ok(Math.abs(e.totalUsd - e.rows.reduce((t, r) => t + r.costUsd, 0)) < 1e-12);
  assert.ok(e.shareOfCap > 0 && e.shareOfCap < 1);
});

test("page money format: a bare market value figure from day 1 shows as dollars at render time; quotes stay as written", async () => {
  const { factValue, tidyMoney } = await import("../../../apps/web/app/hedgefund/_components/format.ts");
  assert.equal(tidyMoney("The company's market value was 34.40, so the award is large"), "The company's market value was $34.4B, so the award is large");
  assert.equal(tidyMoney("against a market value of 34.40 US$ billions and"), "against a market value of $34.4B and");
  assert.equal(tidyMoney("market value was 12.5% higher"), "market value was 12.5% higher");
  assert.equal(tidyMoney('"market value was 34.40"'), '"market value was 34.40"');
  assert.equal(factValue({ id: "F85", label: "ESLT market value, US$ billions", value: 34.4, unit: "level", source: "", asOf: "" }), "$34.4B");
});

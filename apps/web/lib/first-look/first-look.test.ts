// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/first-look/first-look.test.ts
// Falcon's first look with every input made up here and the model stood in for: no network, nothing paid.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FactBook } from "../../../../packages/engine/src/fund/facts.ts";
import type { MarketEvent } from "../../../../packages/engine/src/calendar/events.ts";
import type { PitEdge } from "../news/process/links";
import type { SetupBrief } from "../office-setup/shared";
import {
  computeCandidates,
  concentrationCandidates,
  eventCandidates,
  inCurrency,
  lookSetupOf,
  newsCandidates,
  overlapCandidates,
  questionFor,
  returnCandidate,
  shortName,
  windowReturn,
  type CandidateInputs,
  type LookSetup,
  type PriceSeries,
} from "./candidates";
import { adviceProblems, assemble, checkWritten, firstLookOf, parseWritten, userPrompt } from "./write";
import { chatPrompt, nothingLine } from "./shared";

const NOW = Date.parse("2026-12-19T15:00:00Z");
const DAY = 86_400_000;

const pos = (ticker: string, value: number, kind = "stock") => ({ ticker, symbol: ticker, name: `${ticker} Inc.`, kind, value, dayChangePct: null, unrealizedPct: null, currency: "USD" });

const brief: SetupBrief = {
  accounts: [{ name: "Main", broker: "Robinhood", cash: 1000, currency: "USD" }],
  positions: [pos("NVDA", 5000), pos("AMD", 2000), pos("INTC", 1500), pos("VOO", 1500, "etf")],
  benchmark: null,
  asOf: new Date(NOW).toISOString(),
};
const setup: LookSetup = { benchmark: "sp500", currency: "USD", morningNote: "16:30" };

const edge = (from: string, to: string, category: string, tier: string, id = `${from}:${category}:${to}`): PitEdge => ({ id, from, to, toName: to === "TSM" ? "Taiwan Semiconductor Manufacturing Company Limited" : `${to} Corp`, category, tier, firstSeen: "2024-02-01", endedAt: null, basis: "history" });

/** Daily closes for a year that end `total` above where they start. */
function series(total: number, days = 365): PriceSeries {
  const t: number[] = [];
  const c: number[] = [];
  for (let i = days; i >= 0; i--) {
    t.push(NOW - i * DAY);
    c.push(100 * (1 + total * ((days - i) / days)));
  }
  return { t, c };
}

const inputs = (over: Partial<CandidateInputs> = {}): CandidateInputs => ({ brief, setup, nowMs: NOW, edges: [], series: {}, events: [], stories: [], filings: [], ...over });
const ids = () => {
  let n = 0;
  return () => `c${++n}`;
};

test("overlap: holdings that name the same key supplier, with the count and their combined weight", () => {
  const edges = [edge("NVDA", "TSM", "supplier", "critical"), edge("AMD", "TSM", "supplier", "important"), edge("INTC", "TSM", "supplier", "marginal"), edge("NVDA", "XYZ", "customer", "marginal"), edge("AMD", "XYZ", "customer", "marginal")];
  const book = new FactBook("F");
  const out = overlapCandidates(inputs({ edges }), book, ids());
  assert.equal(out.length, 1, "marginal links are not key links");
  const c = out[0]!;
  assert.deepEqual(c.tickers.sort(), ["AMD", "NVDA"]);
  assert.equal(c.notable, true, "a critical link is notable");
  const count = c.facts.find((f) => f.id === c.key)!;
  assert.equal(count.value, 2);
  const weight = c.facts.find((f) => f.unit === "pct")!;
  assert.equal(weight.value, 0.7, "NVDA 50% + AMD 20%");
  assert.match(c.draft.title, /depend on Taiwan Semiconductor Manufacturing$/);
  assert.equal(c.sources.length, 2);
});

test("overlap: an ended link does not count; a shared supplier you also hold is named", () => {
  const ended = [{ ...edge("NVDA", "TSM", "supplier", "critical"), endedAt: "2025-01-01" }, edge("AMD", "TSM", "supplier", "important")];
  assert.equal(overlapCandidates(inputs({ edges: ended }), new FactBook("F"), ids()).length, 0);
  const own = overlapCandidates(inputs({ edges: [edge("NVDA", "INTC", "supplier", "important"), edge("AMD", "INTC", "supplier", "important")] }), new FactBook("F"), ids());
  assert.equal(own.length, 1);
  assert.deepEqual(own[0]!.tickers, ["NVDA", "AMD", "INTC"]);
  assert.match(own[0]!.draft.body, /you hold INTC as well/);
  assert.equal(own[0]!.notable, true);
});

test("shortName drops legal suffixes", () => {
  assert.equal(shortName("Taiwan Semiconductor Manufacturing Company Limited"), "Taiwan Semiconductor Manufacturing");
  assert.equal(shortName("Apple Inc."), "Apple");
});

test("return: today's holdings over the past year against the S&P 500, weighted by value", () => {
  const s = { NVDA: series(0.5), AMD: series(0.2), INTC: series(-0.1), VOO: series(0.1), SPY: series(0.1) };
  const c = returnCandidate(inputs({ series: s }), new FactBook("F"), ids())!;
  assert.ok(c);
  const port = c.facts.find((f) => f.label.startsWith("Your holdings"))!;
  // 0.5*0.5 + 0.2*0.2 + 0.15*-0.1 + 0.15*0.1 = 0.29
  assert.equal(port.value, 0.29);
  const gap = c.facts.find((f) => f.id === c.key)!;
  assert.equal(gap.unit, "pp");
  assert.equal(gap.value, "19.00 points");
  assert.equal(c.notable, true);
  assert.match(c.draft.title, /^Ahead of the S&P 500 by \{F\d+\}/);
});

test("return: in TRY the dollar's move against the lira is applied and named", () => {
  const s = { NVDA: series(0), AMD: series(0), INTC: series(0), VOO: series(0), SPY: series(0), "TRY=X": series(0.3) };
  const c = returnCandidate(inputs({ series: s, setup: { ...setup, currency: "TRY" } }), new FactBook("F"), ids())!;
  const port = c.facts.find((f) => f.label.startsWith("Your holdings"))!;
  assert.equal(port.value, 0.3, "flat in dollars is +30% in lira");
  assert.ok(c.facts.some((f) => f.label.startsWith("US dollar against the lira")));
  assert.equal(c.notable, true, "a 30% lira move is notable even with no gap");
});

test("return: too little of the portfolio priced, or TRY inflation (no series) as the benchmark", () => {
  assert.equal(returnCandidate(inputs({ series: { VOO: series(0.1) } }), new FactBook("F"), ids()), null);
  const s = { NVDA: series(0.1), AMD: series(0.1), INTC: series(0.1), VOO: series(0.1) };
  const c = returnCandidate(inputs({ series: s, setup: { ...setup, benchmark: "try_inflation" } }), new FactBook("F"), ids())!;
  assert.ok(!c.facts.some((f) => f.unit === "pp"));
  assert.match(c.draft.body, /no TRY inflation series/);
});

test("windowReturn and inCurrency", () => {
  assert.equal(windowReturn({ t: [NOW - 400 * DAY, NOW], c: [1, 2] }, NOW - 365 * DAY), null, "no close near the window's start");
  assert.equal(Math.round(windowReturn(series(0.2), NOW - 365 * DAY)!.r * 100) / 100, 0.2);
  assert.equal(inCurrency(0.1, "USD", "USD", 0.5), 0.1);
  assert.ok(Math.abs(inCurrency(0, "USD", "TRY", 0.3) - 0.3) < 1e-12);
  assert.ok(Math.abs(inCurrency(0.3, "TRY", "USD", 0.3)) < 1e-12);
});

test("event: earnings on a holding in the next 14 days, with Falcon's expected move and the options-implied move", () => {
  const ev = (ticker: string, days: number, details: Record<string, unknown> = {}): MarketEvent => {
    const date = new Date(NOW + days * DAY).toISOString().slice(0, 10);
    return { id: `${ticker}${days}`, type: "earnings", ticker, title: `${ticker} earnings`, date, start: date, end: date, allDay: true, timeLabel: "AMC", details, source: "Nasdaq", sourceUrl: null, status: "confirmed", color: "blue" as MarketEvent["color"] };
  };
  const events = [ev("NVDA", 5, { expectedMove: { expected: 0.071, optionsImplied: 0.083, source: "Falcon v2" } }), ev("AMD", 20), ev("MSFT", 3)];
  const out = eventCandidates(inputs({ events }), new FactBook("F"), ids());
  assert.equal(out.length, 1, "AMD is past the window and MSFT is not held");
  const c = out[0]!;
  assert.equal(c.tickers[0], "NVDA");
  assert.equal(c.facts.find((f) => f.id === c.key)!.value, 0.071);
  assert.match(c.draft.body, /options imply \{F\d+\}/);
});

test("concentration: the largest position and sector above the watch lines", () => {
  const out = concentrationCandidates(inputs(), new FactBook("F"), ids());
  const top = out.find((c) => c.tickers.length === 1 && c.tickers[0] === "NVDA")!;
  assert.equal(top.facts.find((f) => f.id === top.key)!.value, 0.5);
  const sector = out.find((c) => c.draft.title.startsWith("Information Technology"))!;
  assert.ok(sector, "the three chip makers are 85% of the portfolio");
  assert.equal(sector.facts.find((f) => f.id === sector.key)!.value, 0.85);
});

test("news: a high-impact story in the last 7 days; old and low-move stories left out", () => {
  const story = (ticker: string, daysAgo: number, impact: "high" | "mid", abnormal: number | null) => ({ storyId: `s${ticker}${daysAgo}`, ticker, headline: `${ticker} signs $8.5 billion deal`, url: "https://example.com", publisher: "Wire", eventType: "deal", impact, whatIsNew: null, abnormal, atMs: NOW - daysAgo * DAY });
  const stories = [story("NVDA", 2, "high", 0.04), story("AMD", 10, "high", 0.1), story("INTC", 1, "mid", 0.01)];
  const filings = [{ ticker: "INTC", form: "8-K", items: ["7.01"], headline: "Reg FD", url: "https://sec.gov/x", publishedMs: NOW - DAY }];
  const out = newsCandidates(inputs({ stories, filings }), new FactBook("F"), ids());
  assert.deepEqual(
    out.map((c) => c.tickers[0]),
    ["NVDA"],
  );
  assert.deepEqual(out[0]!.quotes, ["NVDA signs $8.5 billion deal"]);
  const material = newsCandidates(inputs({ filings: [{ ...filings[0]!, items: ["5.02"] }] }), new FactBook("F"), ids());
  assert.equal(material.length, 1, "an 8-K item 5.02 is material");
});

test("computeCandidates: notable first, fact ids unique across candidates", () => {
  const all = computeCandidates(inputs({ edges: [edge("NVDA", "TSM", "supplier", "critical"), edge("AMD", "TSM", "supplier", "important")], series: { NVDA: series(0.5), AMD: series(0.2), INTC: series(-0.1), VOO: series(0.1), SPY: series(0.1) } }));
  const factIds = all.flatMap((c) => c.facts.map((f) => f.id));
  assert.equal(new Set(factIds).size, factIds.length);
  const firstQuiet = all.findIndex((c) => !c.notable);
  if (firstQuiet >= 0) assert.ok(all.slice(firstQuiet).every((c) => !c.notable));
});

/* ------------------------------------------------------------------ the number check */

const cands = computeCandidates(inputs({ edges: [edge("NVDA", "TSM", "supplier", "critical"), edge("AMD", "TSM", "supplier", "important")], stories: [{ storyId: "s1", ticker: "NVDA", headline: "Nvidia shares jump nearly 12% after ruling", url: null, publisher: "Wire", eventType: "legal", impact: "high", whatIsNew: null, abnormal: 0.05, atMs: NOW - DAY }] }));
const overlap = cands.find((c) => c.kind === "overlap")!;
const news = cands.find((c) => c.kind === "news")!;
const [n, w] = [overlap.facts[0]!.id, overlap.facts[1]!.id];

test("number check: text that cites only this finding's facts passes", () => {
  assert.deepEqual(checkWritten({ candidate: overlap.id, title: `{${n}} of your chip makers rely on TSMC`, body: `NVDA and AMD both name TSMC as a key supplier; together they are {${w}} of what you hold.` }, overlap), []);
});

test("number check: a figure the model wrote itself, or another finding's fact, is refused", () => {
  assert.ok(checkWritten({ candidate: overlap.id, title: "Two of your chip makers rely on TSMC", body: "Together they are 70% of your portfolio." }, overlap).some((p) => /figures without a fact/.test(p)));
  const foreign = news.facts[0]!.id;
  assert.ok(checkWritten({ candidate: overlap.id, title: `{${n}} rely on TSMC`, body: `They are {${foreign}} of it.` }, overlap).some((p) => /not a fact of this finding/.test(p)));
  assert.ok(checkWritten({ candidate: overlap.id, title: `{${n}} rely on TSMC`, body: "They are {F999} of it." }, overlap).length > 0);
  assert.ok(checkWritten({ candidate: overlap.id, title: `{${n}} rely on TSMC`, body: `They are {${w}} points of it.` }, overlap).some((p) => /unit or sign/.test(p)), "a unit after a token doubles the fact's own");
  assert.ok(checkWritten({ candidate: overlap.id, title: `{${n}} rely on TSMC`, body: `They are -{${w}} of it.` }, overlap).some((p) => /unit or sign/.test(p)));
});

test("number check: index names with digits are names, not figures", () => {
  assert.deepEqual(checkWritten({ candidate: overlap.id, title: `{${n}} rely on TSMC`, body: `They are {${w}} of it, more than the BIST 100 or the S&P 500 would hold.` }, overlap), []);
});

test("number check: a headline quoted word for word may carry its own figures", () => {
  assert.deepEqual(checkWritten({ candidate: news.id, title: "A court ruling moved NVDA this week", body: `"Nvidia shares jump nearly 12% after ruling"` }, news), []);
  assert.ok(checkWritten({ candidate: news.id, title: "A court ruling moved NVDA", body: `"Nvidia shares jump nearly 15% after ruling"` }, news).length > 0, "a misquote is not the source");
});

test("advice and price direction are refused", () => {
  assert.ok(adviceProblems("You may want to trim NVDA.").length > 0);
  assert.ok(adviceProblems("Consider selling some of it.").length > 0);
  assert.ok(adviceProblems("The stock could rally after the report.").length > 0);
  assert.ok(adviceProblems("NVDA is likely to outperform.").length > 0);
  assert.deepEqual(adviceProblems("Your holdings outperformed the S&P 500 over the past year."), []);
  assert.deepEqual(adviceProblems("Falcon expects a move of about 7% either way."), []);
  assert.ok(checkWritten({ candidate: overlap.id, title: `{${n}} rely on TSMC`, body: "You should diversify." }, overlap).length > 0);
});

/* ------------------------------------------------------------------ assembling the card */

test("assemble: model text that fails is shown in code's wording, and the lineage says why", () => {
  const written = parseWritten({ findings: [{ candidate: overlap.id, title: "Two rely on TSMC", body: "They are 70% of it." }, { candidate: news.id, title: "A ruling moved NVDA", body: `"Nvidia shares jump nearly 12% after ruling"` }, { candidate: "c99", title: "x", body: "y" }] });
  const { findings, byModel } = assemble(cands, written, "claude-sonnet-5-5");
  assert.equal(findings.length, 2, "an unknown candidate is dropped");
  assert.equal(byModel, 1);
  const o = findings.find((f) => f.id === overlap.id)!;
  assert.match(o.title, /^2 of your companies depend on Taiwan Semiconductor Manufacturing$/);
  assert.ok(o.lineage.checks.some((c) => /failed a check/.test(c.text)));
  assert.equal(o.key.value, "2");
  assert.ok(findings.every((f) => !/\{F\d+\}/.test(`${f.title} ${f.body}`)), "fact tokens are rendered");
});

test("assemble: at most three, no padding, nothing notable means no findings", () => {
  const many = parseWritten({ findings: cands.filter((c) => c.notable).map((c) => ({ candidate: c.id, title: c.draft.title, body: c.draft.body })) });
  assert.ok(assemble(cands, many, "m").findings.length <= 3);
  const quiet = computeCandidates(inputs({ brief: { ...brief, positions: [pos("AAPL", 1000), pos("MSFT", 1000), pos("JNJ", 1000), pos("XOM", 1000), pos("VOO", 1000, "etf"), pos("BND", 1000, "etf"), pos("KO", 1000), pos("PG", 1000)] } }));
  assert.equal(quiet.filter((c) => c.notable).length, 0);
  const look = firstLookOf({ candidates: quiet, written: null, model: null, costUsd: 0, question: null, morningNote: "07:45", nowMs: NOW });
  assert.equal(look.findings.length, 0);
  assert.equal(nothingLine(look.morningNote), "Nothing surprising yet. Your first morning note arrives tomorrow at 07:45.");
});

test("the prompt carries facts and settings, never amounts", () => {
  const p = userPrompt(cands.filter((c) => c.notable), ["Benchmark: S&P 500"]);
  assert.match(p, /F\d+ {2}/);
  assert.doesNotMatch(p, /\$5,000|5000|Robinhood|Main/);
});

test("question about the largest holding, the chat prompt, and the setup fields", () => {
  assert.deepEqual(questionFor(brief), { ticker: "NVDA", text: "NVDA is 50.0% of your portfolio. Why do you hold it? I'll watch for what matters to you." });
  const look = firstLookOf({ candidates: cands, written: null, model: null, costUsd: 0, question: questionFor(brief), morningNote: "16:30", nowMs: NOW });
  const prompt = chatPrompt(look, "AI demand for years.");
  assert.match(prompt, /Falcon asked: NVDA is 50.0%/);
  assert.match(prompt, /My answer: AI demand for years\./);
  assert.deepEqual(lookSetupOf({ investing: { benchmark: "bist100", currency: "TRY" }, notes: { morningNote: "08:15" } }), { benchmark: "bist100", currency: "TRY", morningNote: "08:15" });
  assert.deepEqual(lookSetupOf(null), { benchmark: "sp500", currency: "USD", morningNote: "16:30" });
});

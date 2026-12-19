// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/portfolio-summary.test.ts
// No network, no database, no model (the writer is never called here).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProcessedStory } from "./brief.ts";
import {
  DEFAULT_SETUP,
  FX_SYMBOL,
  HARD_BUILDS_PER_DAY,
  MAX_BUILDS_PER_DAY,
  MAX_HOLDINGS,
  SUMMARY_PROMPT_VERSION,
  assembleSummary,
  benchmarkMove,
  buildSummaryFacts,
  fillParts,
  holdingsSignature,
  inCurrency,
  modelView,
  moveText,
  partsText,
  pct,
  periodOf,
  pickHoldings,
  portfolioMove,
  recordOf,
  sectionProblems,
  setupOf,
  shouldBuild,
  staleSections,
  storyNote,
  upcoming,
  wordingOf,
  type PriceMove,
  type SummaryHolding,
  type SummaryInputs,
  type SummaryRecord,
  type SummarySetup,
} from "./portfolio-summary.ts";

const SAT = Date.parse("2026-12-19T15:00:00Z");
const TUE_OPEN = Date.parse("2026-12-15T16:00:00Z");
const mv = (start: number, end: number): PriceMove => ({ start, end, endMs: Date.parse("2026-12-18T21:00:00Z"), source: "close" });

const HOLDINGS: SummaryHolding[] = [
  { ticker: "NVDA", name: "NVIDIA", kind: "stock", value: 30_000, currency: "USD" },
  { ticker: "AMZN", name: "Amazon", kind: "stock", value: 20_000, currency: "USD" },
  { ticker: "MSFT", name: "Microsoft", kind: "stock", value: 40_000, currency: "USD" },
  { ticker: "VOO", name: "Vanguard S&P 500 ETF", kind: "etf", value: 10_000, currency: "USD" },
];

function inputs(over: Partial<SummaryInputs> = {}, setup: Partial<SummarySetup> = {}): SummaryInputs {
  return {
    nowMs: SAT,
    period: periodOf(SAT),
    setup: { ...DEFAULT_SETUP, ...setup },
    holdings: HOLDINGS,
    moves: {
      NVDA: mv(100, 110), // +10%
      AMZN: mv(100, 99), // -1%
      MSFT: mv(100, 100.5), // +0.5%
      VOO: mv(100, 102),
      XLK: mv(100, 98), // NVDA's and MSFT's sector fund fell
      XLY: mv(100, 102), // AMZN's rose
      "^GSPC": mv(100, 103.3),
      [FX_SYMBOL]: mv(40, 41), // the dollar +2.5% against the lira
    },
    etfOf: { NVDA: "XLK", MSFT: "XLK", AMZN: "XLY", VOO: "SPY" },
    stories: [],
    calendar: [],
    ...over,
  };
}

const story = (over: Partial<ProcessedStory>): ProcessedStory => ({
  storyId: "news:1",
  finishedAtMs: Date.parse("2026-12-17T22:00:00Z"),
  eventAtMs: Date.parse("2026-12-17T21:05:00Z"),
  headline: "Micron Q1 results",
  primary: "NVDA",
  primaryName: "NVIDIA",
  eventType: "earnings_result",
  whatIsNew: "Revenue of $63.6 billion",
  verdict: "beat",
  followUp: null,
  sessionsSinceNews: 1,
  moves: {},
  returns: {},
  etf: "XLK",
  affected: [],
  impact: "high",
  facts: [],
  consensus: { epsActual: 39.93, epsEstimate: 38.44 },
  ...over,
});

/* ------------------------------------------------------------------ period */

test("periodOf: a Saturday is the week, Friday's close against the Friday before", () => {
  const p = periodOf(SAT);
  assert.equal(p.kind, "week");
  assert.equal(p.session, "2026-12-18");
  assert.equal(p.base, "2026-12-11");
  assert.equal(p.dayKey, "weekend:2026-12-21");
});

test("periodOf: during the session it is today so far; one day key for the whole trading day", () => {
  const p = periodOf(TUE_OPEN);
  assert.deepEqual([p.kind, p.open, p.session, p.base], ["day", true, "2026-12-15", "2026-12-14"]);
  assert.equal(periodOf(Date.parse("2026-12-15T13:00:00Z")).dayKey, p.dayKey); // pre-market, same day
  assert.equal(periodOf(Date.parse("2026-12-15T13:00:00Z")).session, "2026-12-14"); // before the open: yesterday's session
  assert.equal(periodOf(Date.parse("2026-12-15T13:00:00Z")).base, "2026-12-11"); // ...from Friday's close
});

/* ------------------------------------------------------------------ numbers */

test("inCurrency: dollar returns into lira and back, with USD/TRY's move", () => {
  assert.equal(inCurrency(0.1, "USD", "USD", null), 0.1);
  assert.ok(Math.abs(inCurrency(0.1, "USD", "TRY", 0.025)! - (1.1 * 1.025 - 1)) < 1e-12);
  assert.ok(Math.abs(inCurrency(0.1, "TRY", "USD", 0.025)! - (1.1 / 1.025 - 1)) < 1e-12);
  assert.equal(inCurrency(0.1, "USD", "TRY", null), null);
  assert.equal(inCurrency(0.1, "EUR", "USD", 0.01), null);
});

test("portfolioMove: weighted by value at the start, every holding priced", () => {
  const pm = portfolioMove(inputs())!;
  // Start values: 30000/1.1, 20000/0.99, 40000/1.005, 10000/1.02.
  const starts = [30_000 / 1.1, 20_000 / 0.99, 40_000 / 1.005, 10_000 / 1.02];
  const want = (30_000 + 20_000 + 40_000 + 10_000) / starts.reduce((s, x) => s + x, 0) - 1;
  assert.ok(Math.abs(pm.r - want) < 1e-12, `${pm.r} vs ${want}`);
  assert.equal(pm.covered, 1);
  assert.equal(pm.priced[0]!.ticker, "MSFT"); // largest first
  assert.ok(Math.abs(pm.priced.reduce((s, h) => s + h.weight, 0) - 1) < 1e-12);
});

test("portfolioMove: in lira the dollar's move is part of it; unpriced holdings lower the coverage", () => {
  const usd = portfolioMove(inputs())!;
  const tr = portfolioMove(inputs({}, { currency: "TRY" }))!;
  assert.ok(Math.abs(tr.r - ((1 + usd.r) * 1.025 - 1)) < 1e-9);
  const missing = portfolioMove(inputs({ moves: { ...inputs().moves, MSFT: undefined } }))!;
  assert.ok(Math.abs(missing.covered - 0.6) < 1e-12);
  assert.equal(portfolioMove(inputs({ moves: {} })), null);
});

test("benchmarkMove: the S&P 500 in lira, USD cash, and no inflation series", () => {
  assert.ok(Math.abs(benchmarkMove(inputs())!.r - 0.033) < 1e-9);
  assert.ok(Math.abs(benchmarkMove(inputs({}, { currency: "TRY" }))!.r - (1.033 * 1.025 - 1)) < 1e-9);
  assert.equal(benchmarkMove(inputs({}, { benchmark: "usd_cash" }))!.r, 0);
  assert.ok(Math.abs(benchmarkMove(inputs({}, { benchmark: "usd_cash", currency: "TRY" }))!.r - 0.025) < 1e-12);
  assert.equal(benchmarkMove(inputs({}, { benchmark: "try_inflation", currency: "TRY" })), null);
});

test("formats: English and Turkish percents and moves", () => {
  assert.equal(pct(0.0212, "en"), "2.1%");
  assert.equal(pct(-0.0212, "tr"), "%2,1");
  assert.equal(moveText(0.021, "en"), "rose 2.1%");
  assert.equal(moveText(-0.004, "tr"), "%0,4 düştü");
  assert.equal(moveText(0.0001, "en"), "was flat");
});

/* ------------------------------------------------------------------ selection */

test("pickHoldings: moved or had news, biggest pull first, at most four", () => {
  const items = pickHoldings(inputs(), portfolioMove(inputs()));
  // NVDA +10% (pull about 2.9 points) leads; AMZN -1% and MSFT +0.5% stay under both thresholds for a week; VOO +2% too.
  assert.deepEqual(items.map((h) => h.ticker), ["NVDA"]);
  const withNews = pickHoldings(inputs({ stories: [story({ primary: "AMZN", storyId: "news:2" })] }), portfolioMove(inputs()));
  assert.deepEqual(withNews.map((h) => h.ticker), ["NVDA", "AMZN"]);
  const many = Array.from({ length: 8 }, (_, i) => ({ ticker: `T${String.fromCharCode(65 + i)}`, name: null, kind: "stock", value: 1000 * (i + 1), currency: "USD" }));
  const moves = Object.fromEntries(many.map((h) => [h.ticker, mv(100, 90)]));
  assert.equal(pickHoldings(inputs({ holdings: many, moves }), portfolioMove(inputs({ holdings: many, moves }))).length, MAX_HOLDINGS);
});

test("storyNote: profit against the estimate from the stored consensus; low impact chatter is left out", () => {
  const n = storyNote("NVDA", [story({})], periodOf(SAT).fromMs, SAT)!;
  assert.equal(n.profit, "above");
  assert.equal(storyNote("NVDA", [story({ eventType: "analyst_rating", impact: "low" })], periodOf(SAT).fromMs, SAT), null);
  // Before the period: not this week's news.
  assert.equal(storyNote("NVDA", [story({ eventAtMs: Date.parse("2026-12-01T12:00:00Z") })], periodOf(SAT).fromMs, SAT), null);
});

test("upcoming: held names in the next 7 days, the straddle's move first, nothing for others", () => {
  const cal = [
    { type: "earnings", ticker: "NVDA", title: "NVDA earnings", date: "2026-12-22", details: { time: "after_close", expectedMove: { expected: 0.05, straddleImplied: 0.081 } } },
    { type: "earnings", ticker: "ORCL", title: "ORCL earnings", date: "2026-12-22", details: {} },
    { type: "earnings", ticker: "AMZN", title: "AMZN earnings", date: "2027-01-30", details: {} },
  ];
  const u = upcoming(inputs({ calendar: cal }))!;
  assert.deepEqual(u.map((e) => [e.ticker, e.options, e.falcon]), [["NVDA", 0.081, 0.05]]);
  assert.equal(upcoming(inputs({ calendar: null })), null);
});

/* ------------------------------------------------------------------ facts and templates */

test("buildSummaryFacts: the template reads like the spec, every number filled by code", () => {
  const cal = [{ type: "earnings", ticker: "NVDA", title: "", date: "2026-12-22", details: { time: "after_close", expectedMove: { straddleImplied: 0.081 } } }];
  const f = buildSummaryFacts(inputs({ calendar: cal }));
  const s = assembleSummary(f, null, { model: null, setupSaved: true });
  const text = s.lines.map((l) => partsText(l.parts));
  assert.equal(text[0], "Your portfolio rose 3.0% this week. The S&P 500 rose 3.3%, so you trailed it.");
  assert.match(text[1]!, /^NVDA rose 10\.0%\. There was no company news; similar companies fell over the same days\. It accounts for most of your portfolio's move\. It is one of your largest holdings\.$/);
  assert.equal(text[2], "NVDA reports results on Tuesday after the market closes; traders are betting on a move of around 8%, up or down.");
  // Every figure carries a source.
  for (const l of s.lines) for (const p of l.parts) if (/\d/.test(p.text) && p.bold) assert.ok(p.source, `no source on "${p.text}"`);
  assert.equal(s.written, "template");
});

test("buildSummaryFacts: Turkish, lira, nothing scheduled, and no inflation series", () => {
  const f = buildSummaryFacts(inputs({}, { language: "tr", currency: "TRY", benchmark: "try_inflation" }));
  const s = assembleSummary(f, null, { model: null, setupSaved: true });
  const text = s.lines.map((l) => partsText(l.parts));
  assert.match(text[0]!, /^Portföyün TL bazında bu hafta %5,6 yükseldi\. Falcon'da henüz günlük bir TL enflasyonu verisi yok/);
  assert.equal(text.at(-1), "Önümüzdeki hafta hisselerin için planlanmış bir şey yok.");
  assert.equal(s.heading, "Günlük özet");
});

test("buildSummaryFacts: nothing moved and no news says so plainly", () => {
  const flat = Object.fromEntries(Object.keys(inputs().moves).map((k) => [k, mv(100, 100.2)]));
  const s = assembleSummary(buildSummaryFacts(inputs({ moves: flat })), null, { model: null, setupSaved: true });
  assert.ok(s.lines.some((l) => l.kind === "quiet" && partsText(l.parts) === "Nothing notable happened to your holdings this week: no big moves and no company news."));
  assert.ok(!s.lines.some((l) => l.kind === "holding" || l.kind === "context"));
});

test("buildSummaryFacts: an earnings beat that fell says what that usually means", () => {
  const moves = { ...inputs().moves, NVDA: mv(100, 92) };
  const f = buildSummaryFacts(inputs({ moves, stories: [story({})] }));
  const nv = assembleSummary(f, null, { model: null, setupSaved: true }).lines.find((l) => l.ticker === "NVDA")!;
  assert.equal(partsText(nv.parts), "NVDA fell 8.0% after its quarterly results. Profit beat what analysts expected. A fall after a beat usually means the outlook disappointed. Similar companies also fell, but by less. It accounts for most of your portfolio's move. It is one of your largest holdings.");
  assert.equal(nv.storyId, "news:1");
});

test("modelView: no digit reaches the model", () => {
  const f = buildSummaryFacts(inputs({ stories: [story({})], calendar: [{ type: "earnings", ticker: "NVDA", title: "", date: "2026-12-22", details: { expectedMove: { straddleImplied: 0.081 } } }] }, { currency: "TRY" }));
  const view = JSON.stringify(modelView(f));
  const withoutExamples = JSON.stringify(modelView(f), (k, v) => (k === "example" || k === "max_sentences" || k === "max_words" ? undefined : v));
  assert.doesNotMatch(withoutExamples, /\d/);
  assert.match(view, /\{h_nvda_move\}/);
});

/* ------------------------------------------------------------------ the check */

const SEC = { allowed: ["h_nvda_move", "h_nvda_weight"], required: ["h_nvda_move", "h_nvda_weight"], mustName: ["NVDA"], maxSentences: 4, maxWords: 60 };

test("sectionProblems: a clean section passes", () => {
  assert.deepEqual(sectionProblems("NVDA {h_nvda_move} this week. It is {h_nvda_weight}, so it shaped your week.", SEC, "en", false), []);
  assert.deepEqual(sectionProblems("NVDA bu hafta {h_nvda_move}. Bu hisse {h_nvda_weight}.", SEC, "tr", false), []);
});

test("sectionProblems: numbers the model was not given are rejected", () => {
  assert.ok(sectionProblems("NVDA {h_nvda_move}, about 30% of {h_nvda_weight}.", SEC, "en", false).some((p) => p.includes("digit")));
  assert.ok(sectionProblems("NVDA {h_nvda_move}, double the market. It is {h_nvda_weight}.", SEC, "en", false).some((p) => p.includes("number word")));
  assert.ok(sectionProblems("NVDA {h_nvda_move}, piyasanın iki katı. Bu hisse {h_nvda_weight}.", SEC, "tr", false).some((p) => p.includes("number word")));
});

test("sectionProblems: missing or invented placeholders, direction and advice words, jargon", () => {
  assert.ok(sectionProblems("NVDA {h_nvda_move}.", SEC, "en", false).includes("missing {h_nvda_weight}"));
  assert.ok(sectionProblems("NVDA {h_nvda_move} {h_nvda_pe}. {h_nvda_weight}.", SEC, "en", false).some((p) => p.includes("unknown placeholder")));
  assert.ok(sectionProblems("NVDA soared: {h_nvda_move}. It is {h_nvda_weight}.", SEC, "en", false).some((p) => p.includes("comparison")));
  assert.ok(sectionProblems("NVDA {h_nvda_move} ve piyasayı geride bıraktı. Bu hisse {h_nvda_weight}.", SEC, "tr", false).some((p) => p.includes("direction")));
  assert.ok(sectionProblems("NVDA {h_nvda_move}. It is {h_nvda_weight}; you should hold it.", SEC, "en", false).some((p) => p.includes("advice")));
  assert.ok(sectionProblems("NVDA {h_nvda_move} after EPS news. It is {h_nvda_weight}.", SEC, "en", false).some((p) => p.includes("jargon")));
  assert.deepEqual(sectionProblems("NVDA {h_nvda_move} after EPS (profit per share) news. It is {h_nvda_weight}.", SEC, "en", true), []);
  assert.ok(sectionProblems("Shares {h_nvda_move}. It is {h_nvda_weight}.", SEC, "en", false).includes("does not name NVDA"));
  assert.ok(sectionProblems("NVDA {h_nvda_move} — a big week. It is {h_nvda_weight}.", SEC, "en", false).some((p) => p.includes("dash")));
});

test("wordingOf and assembleSummary: a rejected section falls back to its template, kept wording refills fresh numbers", () => {
  const f = buildSummaryFacts(inputs());
  const { wording, problems } = wordingOf(f, {
    sections: [
      { key: "perf", text: "Your portfolio {port_move} {period}, and {bench} {bench_move}, {verdict}." },
      { key: "NVDA", text: "NVDA {h_nvda_move} by 10 points. It is {h_nvda_weight}." },
    ],
  });
  assert.ok(wording.perf);
  assert.ok(!wording.NVDA);
  assert.ok(problems.some((p) => p.startsWith("NVDA:")));
  const s = assembleSummary(f, wording, { model: "claude-haiku-5-5", setupSaved: true, problems });
  assert.equal(partsText(s.lines[0]!.parts), "Your portfolio rose 3.0% this week, and the S&P 500 rose 3.3%, so you trailed it.");
  assert.equal(s.lines[0]!.written, "model");
  assert.equal(s.lines[1]!.written, "template");
  assert.equal(s.written, "mixed");
  // Same shape, new numbers: the kept wording is reused.
  const later = buildSummaryFacts(inputs({ moves: { ...inputs().moves, NVDA: mv(100, 110.2), "^GSPC": mv(100, 103.4) } }));
  assert.equal(staleSections(later, wording).find((x) => x.key === "perf"), undefined);
  assert.match(partsText(assembleSummary(later, wording, { model: "m", setupSaved: true }).lines[0]!.parts), /^Your portfolio rose 3\.\d% this week, and the S&P 500 rose 3\.4%/);
  // The S&P turning down changes the shape: the perf wording no longer fits.
  const turned = buildSummaryFacts(inputs({ moves: { ...inputs().moves, "^GSPC": mv(100, 99) } }));
  assert.ok(staleSections(turned, wording).some((x) => x.key === "perf"));
});

test("fillParts: a value that starts a sentence is capitalized (Turkish İ too)", () => {
  const parts = fillParts("{a}. {b}.", { a: { text: "iyi" }, b: { text: "similar companies rose" } }, "tr");
  assert.equal(partsText(parts), "İyi. Similar companies rose.");
});

/* ------------------------------------------------------------------ cost control */

const rec = (over: Partial<SummaryRecord>): SummaryRecord => ({ v: 1, prompt: SUMMARY_PROMPT_VERSION, day: "day:2026-12-15", lang: "en", holdings: "A:10", builds: 1, costUsd: 0.001, model: "m", at: "", wording: {}, ...over });

test("shouldBuild: one paid build a trading day, one more when the shape changes, more only for new holdings", () => {
  const ctx = { day: "day:2026-12-15", lang: "en", holdings: "A:10", stale: 1, writer: true };
  assert.equal(shouldBuild(null, ctx), true);
  assert.equal(shouldBuild(rec({}), { ...ctx, stale: 0 }), false);
  assert.equal(shouldBuild(rec({}), { ...ctx, writer: false }), false);
  assert.equal(shouldBuild(rec({ builds: 1 }), ctx), true);
  assert.equal(shouldBuild(rec({ builds: MAX_BUILDS_PER_DAY }), ctx), false);
  assert.equal(shouldBuild(rec({ builds: MAX_BUILDS_PER_DAY }), { ...ctx, holdings: "A:5,B:5" }), true);
  assert.equal(shouldBuild(rec({ builds: HARD_BUILDS_PER_DAY }), { ...ctx, holdings: "A:5,B:5" }), false);
  assert.equal(shouldBuild(rec({ builds: HARD_BUILDS_PER_DAY }), { ...ctx, day: "day:2026-12-16" }), true);
  assert.equal(shouldBuild(rec({ builds: HARD_BUILDS_PER_DAY }), { ...ctx, lang: "tr" }), true);
});

test("recordOf and holdingsSignature", () => {
  assert.equal(recordOf(null), null);
  assert.equal(recordOf({ v: 2 }), null);
  assert.equal(recordOf(rec({}))!.builds, 1);
  assert.equal(holdingsSignature(HOLDINGS), holdingsSignature([...HOLDINGS].reverse()));
  assert.notEqual(holdingsSignature(HOLDINGS), holdingsSignature(HOLDINGS.slice(1)));
});

test("setupOf: the saved setup, defaults otherwise", () => {
  assert.deepEqual(setupOf(undefined), { setup: DEFAULT_SETUP, saved: false });
  const s = setupOf({ investing: { benchmark: "bist100", currency: "TRY" }, watching: { explainTerms: true }, notes: { language: "tr" } });
  assert.deepEqual(s, { setup: { benchmark: "bist100", currency: "TRY", explainTerms: true, language: "tr" }, saved: true });
});

test("buildSummaryFacts: a fund that moved gets no company-news or sector line", () => {
  const moves = { ...inputs().moves, VOO: mv(100, 110) };
  const s = assembleSummary(buildSummaryFacts(inputs({ moves })), null, { model: null, setupSaved: true });
  const voo = s.lines.find((l) => l.ticker === "VOO")!;
  assert.match(partsText(voo.parts), /^VOO rose 10\.0%\. It is (a sizable|a small) part of your portfolio\.$/);
});

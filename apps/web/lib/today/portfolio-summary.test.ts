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
  explainsMove,
  fillParts,
  holdingsSignature,
  inCurrency,
  keyTerms,
  modelView,
  money,
  moveCheck,
  moveText,
  newsSentence,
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
  weightNote,
  wordingOf,
  type HoldingStory,
  type PricedHolding,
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

const story = (over: Partial<HoldingStory>): HoldingStory => ({
  storyId: "news:1",
  finishedAtMs: Date.parse("2026-12-17T22:00:00Z"),
  eventAtMs: Date.parse("2026-12-17T21:05:00Z"),
  headline: "Micron Q1 results",
  primary: "NVDA",
  primaryName: "NVIDIA",
  eventType: "earnings_result",
  whatIsNew: "NVIDIA reported record data center sales for the quarter.",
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

test("formats: English and Turkish percents, moves and money", () => {
  assert.equal(pct(0.0212, "en"), "2.1%");
  assert.equal(pct(-0.0212, "tr"), "%2,1");
  assert.equal(moveText(0.021, "en"), "rose 2.1%");
  assert.equal(moveText(-0.004, "tr"), "%0,4 düştü");
  assert.equal(moveText(0.0001, "en"), "was flat");
  assert.equal(money(27.3, "USD", "en"), "$27");
  assert.equal(money(-4.5, "USD", "en"), "$4.50");
  assert.equal(money(1150, "TRY", "tr"), "₺1.150");
  assert.equal(moveText(0.015, "en", { value: 27.3, currency: "USD" }), "rose 1.5% ($27)");
  assert.equal(moveText(-0.003, "en", { value: -5.2, currency: "USD" }), "fell 0.3% ($5.20)");
  assert.equal(moveText(0.015, "tr", { value: 1150, currency: "TRY" }), "%1,5 (₺1.150) yükseldi");
  assert.equal(moveText(0.0001, "en", { value: 1, currency: "USD" }), "was flat");
});

/* ------------------------------------------------------------------ selection */

test("pickHoldings: every holding considered, notable or news first by pull, the rest named, at most four", () => {
  const pick = pickHoldings(inputs(), portfolioMove(inputs()));
  // NVDA +10% leads; without price history a week's move is notable from 4%: AMZN -1%, MSFT +0.5% and VOO +2% are the rest.
  assert.deepEqual(pick.items.map((h) => h.ticker), ["NVDA"]);
  assert.deepEqual(pick.rest, ["MSFT", "AMZN", "VOO"]);
  assert.equal(pick.items[0]!.newsCase, "no_clear_reason");
  // Material news with a small move: a line that tells the news (no cause claimed).
  const withNews = pickHoldings(inputs({ stories: [story({ primary: "AMZN", storyId: "news:2", eventType: "product_launch", impact: "mid", whatIsNew: "Amazon opened its first drone delivery hub in Texas." })] }), portfolioMove(inputs()));
  assert.deepEqual(withNews.items.map((h) => [h.ticker, h.newsCase]), [["NVDA", "no_clear_reason"], ["AMZN", "small_move"]]);
  const many = Array.from({ length: 8 }, (_, i) => ({ ticker: `T${String.fromCharCode(65 + i)}`, name: null, kind: "stock", value: 1000 * (i + 1), currency: "USD" }));
  const moves = Object.fromEntries(many.map((h) => [h.ticker, mv(100, 90)]));
  const big = pickHoldings(inputs({ holdings: many, moves }), portfolioMove(inputs({ holdings: many, moves })));
  assert.equal(big.items.length, MAX_HOLDINGS);
  assert.equal(big.cut.length, 4);
});

const volMove = (start: number, end: number, vol: number, days?: number[]): PriceMove => ({
  ...mv(start, end),
  vol,
  ...(days ? { days: days.map((r, i) => ({ date: `2026-12-${14 + i}`, r })) } : {}),
});

test("moveCheck: notable for the holding's own usual move; a big day the week hides", () => {
  // AAPL-like: usual daily move 1.4%, the week -0.3%: not notable.
  assert.equal(moveCheck(-0.0026, volMove(100, 99.74, 0.0139), "week").notable, false);
  // VOOG-like: +5.2% against a usual week of about 4.4%: under 1.25 usual moves.
  const voog = moveCheck(0.0523, volMove(100, 105.23, 0.0196), "week");
  assert.equal(voog.notable, false);
  assert.ok(Math.abs(voog.typical! - 0.0196 * Math.sqrt(5)) < 1e-12);
  // A quiet stock's 3% week is notable; a volatile one's is not; 10% always is.
  assert.equal(moveCheck(0.03, volMove(100, 103, 0.008), "week").notable, true);
  assert.equal(moveCheck(0.03, volMove(100, 103, 0.03), "week").notable, false);
  assert.equal(moveCheck(0.1, volMove(100, 110, 0.06), "week").notable, true);
  // Without history: the fixed floor.
  assert.equal(moveCheck(0.03, mv(100, 103), "week").notable, false);
  assert.equal(moveCheck(0.025, mv(100, 102.5), "day").notable, true);
  // MP-like: the week -0.3%, Friday +5.8%: the day is told.
  const mp = moveCheck(-0.0034, volMove(100, 99.66, 0.0389, [-0.035, -0.024, -0.02, 0.021, 0.058]), "week");
  assert.equal(mp.notable, false);
  assert.deepEqual(mp.day, { date: "2026-12-18", r: 0.058 });
  // A big day inside a bigger week is not told apart.
  assert.equal(moveCheck(0.0523, volMove(100, 105.23, 0.0196, [-0.014, -0.012, 0.017, 0.045, 0.015]), "week").day, null);
});

test("weightNote: only a clearly largest holding, or a small one that carried the move", () => {
  const ph = (ticker: string, weight: number): PricedHolding => ({ ticker, name: null, kind: "stock", value: weight * 1000, weight, move: 0, moveCcy: 0, pull: 0, gain: 0, symbol: ticker });
  const even = [ph("AAPL", 0.285), ph("XAR", 0.27), ph("VOOG", 0.243), ph("MP", 0.202)];
  for (const h of even) assert.equal(weightNote(h, even, true), null);
  const lopsided = [ph("A", 0.5), ph("B", 0.3), ph("C", 0.2)];
  assert.equal(weightNote(lopsided[0]!, lopsided, false), "largest");
  assert.equal(weightNote(lopsided[1]!, lopsided, false), null);
  assert.equal(weightNote(ph("A", 0.3), [ph("A", 0.3), ph("B", 0.18), ph("C", 0.52 - 0.18)].slice(0, 2), false), "largest"); // 1.5x the next
  const tiny = [ph("A", 0.6), ph("B", 0.37), ph("C", 0.03)];
  assert.equal(weightNote(tiny[2]!, tiny, true), "small");
  assert.equal(weightNote(tiny[2]!, tiny, false), null);
});

test("explainsMove and newsSentence: the news only explains a move that went its way", () => {
  assert.equal(explainsMove({ reaction: 0.0106, eventType: "product_launch", impact: "mid" }, -0.03), false);
  assert.equal(explainsMove({ reaction: -0.02, eventType: "product_launch", impact: "mid" }, -0.03), true);
  assert.equal(explainsMove({ reaction: -0.002, eventType: "product_launch", impact: "mid" }, -0.03), false);
  assert.equal(explainsMove({ reaction: null, eventType: "product_launch", impact: "mid" }, -0.03), false);
  assert.equal(explainsMove({ reaction: null, eventType: "earnings_result", impact: "mid" }, -0.03), true);
  assert.equal(newsSentence("Apple is reportedly halting new Vision Pro hardware development.", null), "Apple is reportedly halting new Vision Pro hardware development");
  // A line about the stock's own move or in finance shorthand is not shown; the summary's first sentence stands in.
  assert.equal(newsSentence("Shares slipped 2.4% after hours as the CFO spoke.", "Nike said China is its main drag. More text."), "Nike said China is its main drag");
  assert.equal(newsSentence("Toro beat Q4 EPS consensus.", null), null);
  assert.equal(newsSentence(null, "This item is a commentary of an older deal."), null);
  assert.deepEqual(keyTerms("Apple is reportedly halting new Vision Pro hardware development", ["AAPL", "Apple Inc."]), ["Vision", "Pro"]);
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
  assert.equal(text[0], "Your portfolio rose 3.0% ($2,920) this week. The S&P 500 rose 3.3%, so you trailed it.");
  assert.equal(text[1], "NVDA rose 10.0% ($2,727) with no clear reason in the news; similar companies fell over the same days. That was most of your portfolio's gain.");
  assert.equal(text[2], "Nothing notable in MSFT, AMZN and VOO.");
  assert.equal(text[3], "NVDA reports results on Tuesday after the market closes; traders are betting on a move of around 8%, up or down.");
  assert.deepEqual(s.chips.map((c) => c.id), ["earnings", "mover-NVDA", "benchmark"]);
  // Every figure carries a source.
  for (const l of s.lines) for (const p of l.parts) if (/\d/.test(p.text) && p.bold) assert.ok(p.source, `no source on "${p.text}"`);
  assert.equal(s.written, "template");
});

test("buildSummaryFacts: Turkish, lira, nothing scheduled, and no inflation series", () => {
  const f = buildSummaryFacts(inputs({}, { language: "tr", currency: "TRY", benchmark: "try_inflation" }));
  const s = assembleSummary(f, null, { model: null, setupSaved: true });
  const text = s.lines.map((l) => partsText(l.parts));
  assert.match(text[0]!, /^Portföyün TL bazında bu hafta %5,6 \(₺[\d.]+\) yükseldi\. Falcon'da henüz günlük bir TL enflasyonu verisi yok/);
  assert.equal(text.at(-1), "Önümüzdeki hafta pozisyonların için planlanmış bir şey yok.");
  assert.ok(text.includes("MSFT, AMZN ve VOO tarafında kayda değer bir şey yok."));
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
  assert.equal(partsText(nv.parts), "NVDA fell 8.0% ($2,609) after news that NVIDIA reported record data center sales for the quarter. Profit beat what analysts expected. A fall after a beat usually means the outlook disappointed. Similar companies also fell, but by less. That was most of your portfolio's loss.");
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
  assert.equal(partsText(s.lines[0]!.parts), "Your portfolio rose 3.0% ($2,920) this week, and the S&P 500 rose 3.3%, so you trailed it.");
  assert.equal(s.lines[0]!.written, "model");
  assert.equal(s.lines[1]!.written, "template");
  assert.equal(s.written, "mixed");
  // Same shape, new numbers: the kept wording is reused.
  const later = buildSummaryFacts(inputs({ moves: { ...inputs().moves, NVDA: mv(100, 110.2), "^GSPC": mv(100, 103.4) } }));
  assert.equal(staleSections(later, wording).find((x) => x.key === "perf"), undefined);
  assert.match(partsText(assembleSummary(later, wording, { model: "m", setupSaved: true }).lines[0]!.parts), /^Your portfolio rose 3\.\d% \(\$[\d,]+\) this week, and the S&P 500 rose 3\.4%/);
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
  assert.match(partsText(voo.parts), /^VOO rose 10\.0% \(\$909\)\.$/);
});

/* ------------------------------------------------------------------ a real-shaped portfolio */

// The member's feedback case (Dec 11 to Dec 18): AAPL, MP, XAR, VOOG all between 20% and 28%.
const MINE: SummaryHolding[] = [
  { ticker: "AAPL", name: "Apple Inc.", kind: "stock", value: 513, currency: "USD" },
  { ticker: "XAR", name: "SPDR S&P Aerospace & Defense ETF", kind: "etf", value: 486, currency: "USD" },
  { ticker: "VOOG", name: "Vanguard S&P 500 Growth ETF", kind: "etf", value: 437, currency: "USD" },
  { ticker: "MP", name: "MP Materials Corp.", kind: "stock", value: 364, currency: "USD" },
];
const visionPro = story({
  storyId: "news:144732956",
  primary: "AAPL",
  primaryName: "Apple",
  headline: "Apple (AAPL) Is Scaling Back Vision Pro Development",
  eventType: "product_launch",
  impact: "mid",
  whatIsNew: "Apple is reportedly halting new Vision Pro hardware development and reallocating those engineers to other internal projects.",
  consensus: null,
  moves: { AAPL: 0.0106 },
  eventAtMs: Date.parse("2026-12-18T19:11:35Z"),
  finishedAtMs: Date.parse("2026-12-19T07:08:01Z"),
});
function mine(over: Partial<SummaryInputs> = {}, setup: Partial<SummarySetup> = {}): SummaryInputs {
  return inputs({
    holdings: MINE,
    moves: {
      AAPL: volMove(338.65, 337.76, 0.0139, [-0.018, -0.015, -0.003, 0.007, 0.027]),
      MP: volMove(35.23, 35.11, 0.0389, [-0.035, -0.024, -0.02, 0.021, 0.058]),
      XAR: volMove(232.17, 235.72, 0.022, [-0.004, -0.018, -0.012, 0.024, 0.026]),
      VOOG: volMove(73.43, 77.27, 0.0196, [-0.014, -0.012, 0.017, 0.045, 0.015]),
      XLK: mv(156.07, 168.27),
      XLB: mv(49.86, 48.96),
      "^GSPC": mv(7066.17, 7301.33),
      [FX_SYMBOL]: mv(40, 41),
    },
    etfOf: { AAPL: "XLK", MP: "XLB", XAR: "XLI", VOOG: "SPY" },
    stories: [visionPro],
    calendar: [{ type: "earnings", ticker: "PAYX", title: "PAYX earnings", date: "2026-12-22", details: {} }],
    ...over,
  }, setup);
}

test("the member's portfolio: money, the news itself, MP's Friday, XAR in one line, no weight lines", () => {
  const s = assembleSummary(buildSummaryFacts(mine()), null, { model: null, setupSaved: true });
  const text = s.lines.map((l) => partsText(l.parts));
  assert.deepEqual(text, [
    "Your portfolio rose 1.5% ($26) this week. The S&P 500 rose 3.3%, so you trailed it.",
    "VOOG rose 5.2% ($22), most of your portfolio's gain.",
    "AAPL fell 0.3% ($1.35); similar companies rose over the same days. The news on it: Apple is reportedly halting new Vision Pro hardware development and reallocating those engineers to other internal projects.",
    "MP fell 0.3% ($1.24) this week; on Friday alone it rose 5.8%, with no clear reason in the news.",
    "Nothing notable in XAR.",
    "Nothing is scheduled for your holdings next week.",
  ]);
  assert.equal(s.lines.find((l) => l.ticker === "AAPL")!.storyId, "news:144732956");
  assert.ok(!text.some((t) => /largest|one of your/.test(t)));
  // PAYX is not held: no chip names it; the chips are the portfolio's own.
  assert.deepEqual(s.chips.map((c) => c.label), ["What moved VOOG", "How did I do vs the S&P 500"]);
  assert.ok(!JSON.stringify(s.chips).includes("PAYX"));
});

test("the member's portfolio in Turkish", () => {
  const s = assembleSummary(buildSummaryFacts(mine({}, { language: "tr" })), null, { model: null, setupSaved: true });
  const text = s.lines.map((l) => partsText(l.parts));
  assert.equal(text[0], "Portföyün bu hafta %1,5 ($26) yükseldi. S&P 500 aynı dönemde %3,3 yükseldi, yani onun gerisinde kaldın.");
  assert.equal(text[1], "VOOG %5,2 ($22) yükseldi; portföyündeki kazancın çoğu buradan geldi.");
  assert.match(text[2]!, /^AAPL %0,3 \(\$1,35\) düştü; benzer şirketler ise yükseldi\. Hakkındaki haber: "Apple is reportedly halting/);
  assert.equal(text[3], "MP bu hafta %0,3 ($1,24) düştü; Cuma günü tek başına %5,8 yükseldi, haberlerde bunu açıklayan net bir neden yok.");
  assert.equal(text[4], "XAR tarafında kayda değer bir şey yok.");
  assert.deepEqual(s.chips.map((c) => c.label), ["VOOG neden hareket etti", "S&P 500 karşısında nasıl gittim"]);
});

test("chips: a held name reporting in the next 7 days comes first", () => {
  const cal = [
    { type: "earnings", ticker: "PAYX", title: "", date: "2026-12-22", details: {} },
    { type: "earnings", ticker: "MP", title: "", date: "2026-12-23", details: { time: "before_open" } },
  ];
  const s = assembleSummary(buildSummaryFacts(mine({ calendar: cal })), null, { model: null, setupSaved: true });
  assert.deepEqual(s.chips.map((c) => c.label), ["Earnings ahead: MP", "What moved VOOG", "How did I do vs the S&P 500"]);
  assert.match(s.chips[0]!.prompt, /MP \(Wed Dec 23\)/);
  assert.ok(s.lines.some((l) => l.kind === "next" && /^MP reports results on Wednesday/.test(partsText(l.parts))));
});

test("sectionProblems: a holding with news must say what the news was", () => {
  const f = buildSummaryFacts(mine());
  const aapl = f.sections.find((s) => s.key === "AAPL")!;
  assert.deepEqual(aapl.mentionAny, ["Vision", "Pro"]);
  assert.deepEqual(sectionProblems("AAPL {h_aapl_move}. The news on it: {h_aapl_news}.", aapl, "en", false), []);
  assert.deepEqual(sectionProblems("AAPL {h_aapl_move}, a quiet week even with a report that Apple is pausing work on new Vision Pro headsets.", aapl, "en", false), []);
  assert.ok(sectionProblems("AAPL {h_aapl_move} after some product news.", aapl, "en", false).includes("does not say what the news was"));
  // Turkish: the news in Turkish words, never the English quote's placeholder (the model does not get it).
  const aaplTr = buildSummaryFacts(mine({}, { language: "tr" })).sections.find((s) => s.key === "AAPL")!;
  assert.deepEqual(sectionProblems("AAPL {h_aapl_move}. Apple'ın yeni Vision Pro donanım çalışmalarını durdurduğu haberi geldi.", aaplTr, "tr", false), []);
  assert.ok(sectionProblems("AAPL {h_aapl_move}. Haber: {h_aapl_news}.", aaplTr, "tr", false).some((p) => p.includes("unknown placeholder")));
  assert.ok(!JSON.stringify(modelView(buildSummaryFacts(mine({}, { language: "tr" })))).includes("{h_aapl_news}"));
  // MP's line has to keep "no clear reason" and its Friday.
  const mp = f.sections.find((s) => s.key === "MP")!;
  assert.ok(sectionProblems("MP {h_mp_move} {period}.", mp, "en", false).includes("missing {h_mp_noreason}"));
});

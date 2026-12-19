// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/meet.test.ts
// Meet Falcon's text with every input made up here and the model stood in for: no network, nothing paid.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answeredLine,
  buildMeetRecord,
  cleanMeetHoldings,
  greetingLine,
  introParagraphs,
  lookThrough,
  meetHoldingsOf,
  meetParagraphs,
  meetQuestion,
  meetRecordOf,
  NO_FACTS,
  numberWord,
  positionsKey,
  shareWords,
  stoodLine,
  type MeetFacts,
  type MeetHolding,
} from "./meet.ts";
import { checkStory, cleanPhrase, phraseProblems } from "./meet-check.ts";
import { briefOf, extrasOf, plainNews, profileOf, roundFigures, storyPossible, storyPrompt, summaryOf } from "./meet-server.ts";
import type { Candidate, StoryInput } from "../first-look/candidates.ts";

const NOW = Date.parse("2026-12-19T15:00:00Z");

/**
 * The member's own portfolio shape (AAPL 1.58, MP 10.76, XAR 2.15, VOOG 5.9
 * shares) at Yahoo's prices of 2026-12-19 (AAPL 337.76, MP 35.11, XAR 235.72,
 * VOOG 77.27), and the Wio import's results since cost (AAPL +32.60 on a
 * 532.32 value, MP -120.28 on 377.72).
 */
function memberHoldings(): MeetHolding[] {
  const rows = [
    { ticker: "AAPL", name: "Apple Inc.", kind: "stock", value: 1.58 * 337.76, gain: 32.6, at: 532.32 },
    { ticker: "MP", name: "MP Materials Corp", kind: "stock", value: 10.76 * 35.11, gain: -120.28, at: 377.72 },
    { ticker: "XAR", name: "SPDR S&P Aerospace & Defense ETF", kind: "etf", value: 2.15 * 235.72, gain: null, at: null },
    { ticker: "VOOG", name: "Vanguard S&P 500 Growth ETF", kind: "etf", value: 5.9 * 77.27, gain: null, at: null },
  ];
  const total = rows.reduce((s, r) => s + r.value, 0);
  return meetHoldingsOf(
    rows.map((r) => ({ ticker: r.ticker, symbol: r.ticker, name: r.name, kind: r.kind, value: r.value, weight: (r.value / total) * 100, unrealizedPct: r.gain !== null && r.at !== null ? (r.gain / (r.at - r.gain)) * 100 : null })),
  );
}

/** VOOG's top holdings as Yahoo gave them on 2026-12-19 (weight in the fund, percent). */
const VOOG_TOP = [
  { symbol: "NVDA", pct: 11.16 },
  { symbol: "MSFT", pct: 10.94 },
  { symbol: "AAPL", pct: 7.81 },
  { symbol: "GOOGL", pct: 5.24 },
];

test("the member's portfolio reads like the example", () => {
  const holdings = memberHoldings();
  const facts: MeetFacts = {
    ...NO_FACTS,
    // What the model would name; checked as the route checks it.
    story: (() => {
      const s = checkStory({ tickers: ["MP", "XAR"], phrase: "US defense spending and the rare earth fight with China" }, holdings);
      assert.ok(!("problems" in s), JSON.stringify(s));
      return s;
    })(),
    funds: { VOOG: VOOG_TOP },
  };
  const record = buildMeetRecord({ holdings, facts, model: "claude-sonnet", costUsd: 0.01, nowMs: NOW });
  assert.equal(record.story, "model");
  assert.deepEqual(meetParagraphs("Kuzey", record), [
    "Hi Kuzey, I'm Falcon, your analyst.",
    "From now on I'll watch your portfolio every day: the filings, the news and the earnings behind every stock you own. I'll write to you here before the market opens, and whenever something important happens.",
    "I also keep my own paper version of your portfolio. When my research points somewhere, I'll trade that version, not yours, and tell you why. Treat those trades as ideas to look into, not advice. The decisions on your real money are always yours.",
    "I already went through your four positions. Two things stood out.",
    "XAR and MP are almost half your portfolio, and they ride on the same story: US defense spending and the rare earth fight with China. If that story turns, they will likely fall together.",
    // 28.5% + 24.3% x 7.81% = 30.4%: Yahoo's VOOG has less Apple than the example assumed (31%).
    "Your Apple exposure is also bigger than it looks. AAPL is 28.5% on its own, but VOOG holds Apple too, so you're closer to 30%.",
    "MP is your biggest loss so far, down 24% from what you paid. Why did you buy it? Once I know your reason, I'll watch for anything that supports it or breaks it.",
  ]);
  assert.equal(record.question?.ticker, "MP");
  assert.equal(record.key, "AAPL,MP,VOOG,XAR");
});

test("without the model's story: code's sector rule, else the look-through alone", () => {
  const h: MeetHolding[] = [
    { ticker: "NVDA", name: "NVIDIA Corporation", kind: "stock", weight: 30, sinceCost: 40 },
    { ticker: "AMD", name: "Advanced Micro Devices, Inc.", kind: "stock", weight: 20, sinceCost: 5 },
    { ticker: "VOO", name: "Vanguard S&P 500 ETF", kind: "etf", weight: 50, sinceCost: null },
  ];
  const facts: MeetFacts = { ...NO_FACTS, sectors: { NVDA: "Technology", AMD: "Technology" }, funds: { VOO: [{ symbol: "NVDA", pct: 7.5 }, { symbol: "AMD", pct: 0.6 }] } };
  const r = buildMeetRecord({ holdings: h, facts, model: null, costUsd: 0, nowMs: NOW });
  assert.equal(r.story, "code");
  assert.deepEqual(r.middle, [
    "I already went through your three positions. Two things stood out.",
    "NVDA and AMD are half your portfolio, and they are all in one sector, Technology. If that sector turns, they will likely fall together.",
    "Your NVIDIA exposure is also bigger than it looks. NVDA is 30.0% on its own, but VOO holds NVIDIA too, so you're closer to 34%.",
  ]);
  // No loss: the largest position, with its weight.
  assert.equal(r.question?.text, "VOO is your largest position, 50.0% of your portfolio. Why did you buy it? Once I know your reason, I'll watch for anything that supports it or breaks it.");
});

test("code's other findings fill the room; nothing found says so", () => {
  const h: MeetHolding[] = [
    { ticker: "KO", name: "Coca-Cola", kind: "stock", weight: 20, sinceCost: null },
    { ticker: "JNJ", name: "Johnson & Johnson", kind: "stock", weight: 20, sinceCost: null },
  ];
  const extras: MeetFacts["extras"] = [
    { kind: "event", text: "KO reports earnings on Tue, Jan 5.", weightOf: "KO" },
    { kind: "return", text: "x" },
    { kind: "return", text: "y" },
  ];
  const one = buildMeetRecord({ holdings: h, facts: { ...NO_FACTS, extras }, model: null, costUsd: 0, nowMs: NOW });
  assert.deepEqual(one.middle, ["I already went through your two positions. Two things stood out.", "KO reports earnings on Tue, Jan 5. KO is 20.0% of your portfolio.", "x"]);
  const none = buildMeetRecord({ holdings: h, facts: NO_FACTS, model: null, costUsd: 0, nowMs: NOW });
  assert.deepEqual(none.middle, ["I already went through your two positions. Nothing stood out yet. I'll tell you here when something does."]);
  assert.equal(none.story, "none");
});

test("look-through only when it adds a point or more", () => {
  const h: MeetHolding[] = [
    { ticker: "AAPL", name: "Apple Inc.", kind: "stock", weight: 50, sinceCost: null },
    { ticker: "VOOG", name: "", kind: "etf", weight: 10, sinceCost: null },
  ];
  assert.equal(lookThrough(h, { VOOG: [{ symbol: "AAPL", pct: 9 }] }), null);
  const l = lookThrough(h, { VOOG: [{ symbol: "AAPL", pct: 12 }] });
  assert.equal(l?.total, 51.2);
});

test("the question: biggest loss first, a single position, none", () => {
  const h = (ticker: string, weight: number, sinceCost: number | null): MeetHolding => ({ ticker, name: "", kind: "stock", weight, sinceCost });
  assert.match(meetQuestion([h("A", 50, -10), h("B", 30, -30.4)])!.text, /^B is your biggest loss so far, down 30% from what you paid\./);
  // A small loss is not the strongest question: the largest position is.
  assert.match(meetQuestion([h("A", 50, 6), h("B", 30, -4)])!.text, /^A is your largest position, 50\.0% of your portfolio\./);
  assert.match(meetQuestion([h("A", 50, -0.2)])!.text, /^A is your only position\. Why did you buy it\?/);
  assert.equal(meetQuestion([]), null);
});

test("words and the greeting", () => {
  assert.equal(greetingLine(null), "Hi, I'm Falcon, your analyst.");
  assert.equal(greetingLine("  Kuzey "), "Hi Kuzey, I'm Falcon, your analyst.");
  assert.equal(numberWord(4), "four");
  assert.equal(numberWord(14), "14");
  assert.equal(shareWords(47.2), "almost half");
  assert.equal(shareWords(41), "41% of");
  assert.equal(shareWords(37), "more than a third of");
});

test("the intro for a member with no portfolio", () => {
  const p = introParagraphs("Kuzey");
  assert.equal(p[0], "Hi Kuzey, I'm Falcon, your analyst.");
  assert.match(p[1]!, /^Once your portfolio is connected, I'll watch it every day: the filings, the news and the earnings behind every stock you own\./);
  assert.match(p[3]!, /start from scratch with a paper portfolio\.$/);
  assert.equal(introParagraphs(null)[0], "Hi, I'm Falcon, your analyst.");
});

test("every fixed and built sentence keeps to the copy rules", () => {
  const record = buildMeetRecord({ holdings: memberHoldings(), facts: { ...NO_FACTS, funds: { VOOG: VOOG_TOP } }, model: null, costUsd: 0, nowMs: NOW });
  const text = [...meetParagraphs("Kuzey", record), ...introParagraphs("Kuzey"), answeredLine("MP")].join("\n");
  assert.doesNotMatch(text, /[\u2014\u2013\u00b7]|\bAI\b|\$|\bsell\b|price target/);
});

test("the story phrase checks", () => {
  assert.deepEqual(phraseProblems("US defense spending and the rare earth fight with China"), []);
  assert.ok(phraseProblems("the 2026 defense budget").includes("a digit"));
  assert.ok(phraseProblems("half of the chip market").includes("a number in words"));
  assert.ok(phraseProblems("defense spending \u2014 and rare earths").length > 0);
  assert.ok(phraseProblems("a reason to buy defense stocks").some((p) => p.startsWith("advice")));
  assert.ok(phraseProblems("your exposure to chips").includes("a pronoun"));
  assert.ok(phraseProblems("demand for data center chips for AI models").length === 0);
  assert.equal(cleanPhrase("Demand for data center chips."), "demand for data center chips");
  assert.equal(cleanPhrase("US defense spending"), "US defense spending");
  // The model's own answer for the member's portfolio (2026-12-19): a name of two words keeps its capital.
  assert.equal(cleanPhrase("United States government defense spending and domestic rare earth magnet supply"), "United States government defense spending and domestic rare earth magnet supply");
  assert.equal(cleanPhrase("Federal Reserve rate cuts"), "Federal Reserve rate cuts");
  // The model's answer of 2026-12-19 (second run): "Department of Defense" keeps its capital.
  assert.equal(cleanPhrase("Department of Defense demand and supply chains for rare earth magnets"), "Department of Defense demand and supply chains for rare earth magnets");
  assert.equal(cleanPhrase("Demand of data centers"), "demand of data centers");
  const h = memberHoldings();
  assert.ok("problems" in checkStory({ tickers: ["MP"], phrase: "rare earth supply" }, h));
  assert.ok("problems" in checkStory({ tickers: ["MP", "TSLA"], phrase: "rare earth supply" }, h));
  // AAPL and MP: 48.6%, two held tickers: passes the share and ticker rules.
  assert.ok(!("problems" in checkStory({ tickers: ["aapl", "MP"], phrase: "trade relations between the US and China" }, h)));
});

test("records: kept shape, positions key, the browser's holdings", () => {
  const r = buildMeetRecord({ holdings: memberHoldings(), facts: NO_FACTS, model: null, costUsd: 0, nowMs: NOW });
  assert.deepEqual(meetRecordOf(JSON.parse(JSON.stringify(r))), r);
  assert.equal(meetRecordOf({ version: 1, key: "A", middle: [] }), null);
  assert.equal(meetRecordOf(null), null);
  assert.equal(positionsKey([{ ticker: "BRK-B" }, { ticker: "AAPL" }, { ticker: "BRK.B" }]), "AAPL,BRK.B");
  const clean = cleanMeetHoldings([
    { ticker: "aapl", name: "Apple", kind: "stock", weight: 20, sinceCost: 5, value: 999 },
    { ticker: "AAPL", weight: 10 },
    { ticker: "BAD TICKER", weight: 10 },
    { ticker: "SPY", kind: "etf", weight: 0 },
    { ticker: "X", kind: "option", weight: 5 },
  ]);
  assert.deepEqual(clean, [{ ticker: "AAPL", name: "Apple", kind: "stock", weight: 20, sinceCost: 5 }]);
  assert.ok(!("value" in clean[0]!));
});

test("server helpers: profiles, the brief, the prompt", () => {
  const p = profileOf({ topHoldings: { holdings: [{ symbol: "BRK-B", holdingPercent: { raw: 0.032 } }, { symbol: "X", holdingPercent: { raw: 3 } }] }, fundProfile: { categoryName: "Large Growth" } });
  assert.deepEqual(p.top, [{ symbol: "BRK.B", pct: 3.2 }]);
  assert.equal(p.category, "Large Growth");
  // "Corp., together" does not end a sentence.
  assert.equal(summaryOf("MP Materials Corp., together with its subsidiaries, produces rare earth materials. It operates in two segments."), "MP Materials Corp., together with its subsidiaries, produces rare earth materials. It operates in two segments.");
  assert.equal(summaryOf(""), null);
  const h = memberHoldings();
  const brief = briefOf(h, NOW);
  // Weights stand in for values: no amount reaches the first-look loaders.
  assert.ok(brief.positions.every((x) => x.value! <= 100));
  const prompt = storyPrompt(h, { MP: { sector: "Basic Materials", industry: "Other Industrial Metals & Mining", category: null, top: [], summary: "MP Materials Corp. produces rare earth materials." } }, [
    { storyId: "s", ticker: "MP", headline: "MP Materials signs a deal", url: null, publisher: null, eventType: "deal", impact: "high", whatIsNew: null, abnormal: null, atMs: NOW },
  ]);
  assert.match(prompt, /- XAR \(SPDR S&P Aerospace & Defense ETF\), etf, 27\.0% of the portfolio/);
  assert.match(prompt, /industry Other Industrial Metals & Mining/);
  assert.match(prompt, /- MP: "MP Materials signs a deal"/);
  assert.doesNotMatch(prompt, /\$|377|532/);
  assert.equal(storyPossible(h), true);
  assert.equal(storyPossible([{ ticker: "A", name: "", kind: "stock", weight: 90, sinceCost: null }]), false);
});

/* ------------------------------------------------------------------ the owner's review of 2026-12-19 */

/** A news candidate as lib/first-look/candidates.ts builds it (only what extrasOf reads matters). */
function newsCandidate(ticker: string, headline: string): Candidate {
  return {
    id: "c1",
    kind: "news",
    tickers: [ticker],
    score: 0.9,
    notable: true,
    facts: [],
    key: "F1",
    draft: { title: `News on ${ticker} this week`, body: `"${headline}" ${ticker} is {F1} of your portfolio.` },
    sources: [{ kind: "story", label: headline, asOf: new Date(NOW).toISOString() }],
    quotes: [headline],
    analysis: [],
    test: "",
  };
}
const story = (ticker: string, headline: string, whatIsNew: string | null, abnormal: number | null): StoryInput => ({ storyId: "s", ticker, headline, url: null, publisher: null, eventType: "deal", impact: "high", whatIsNew, abnormal, atMs: NOW });
const QUALCOMM = "Qualcomm Is the Real Loser in Apple\u2019s $8.5 Billion Micron Deal \u201cFor Its Own 5G Modems\u201d";

test("the count line always matches the findings shown", () => {
  assert.equal(stoodLine(0), "Nothing stood out yet. I'll tell you here when something does.");
  assert.equal(stoodLine(1), "One thing stood out.");
  assert.equal(stoodLine(2), "Two things stood out.");
  const h = memberHoldings();
  const withStory = { ...NO_FACTS, story: checkStory({ tickers: ["MP", "XAR"], phrase: "US defense spending and the rare earth fight with China" }, h) as { tickers: string[]; phrase: string } };
  for (const facts of [NO_FACTS, withStory, { ...withStory, funds: { VOOG: VOOG_TOP } }, { ...NO_FACTS, funds: { VOOG: VOOG_TOP }, extras: [{ kind: "return" as const, text: "x" }, { kind: "return" as const, text: "y" }] }]) {
    const r = buildMeetRecord({ holdings: h, facts, model: null, costUsd: 0, nowMs: NOW });
    const shown = r.middle.length - 1;
    assert.match(r.middle[0]!, new RegExp(shown === 0 ? "Nothing stood out" : `${["One thing", "Two things"][shown - 1]} stood out\\.$`));
  }
});

test("the shared theme outranks a news line, and news fills the room last", () => {
  const h = memberHoldings();
  const theme = checkStory({ tickers: ["MP", "XAR"], phrase: "US defense spending and the rare earth fight with China" }, h) as { tickers: string[]; phrase: string };
  const news = { kind: "news" as const, text: "This week's news on AAPL: Apple is scaling back Vision Pro work.", weightOf: "AAPL" };
  // Theme, look-through and news: the news line is the one left out.
  const full = buildMeetRecord({ holdings: h, facts: { ...NO_FACTS, story: theme, funds: { VOOG: VOOG_TOP }, extras: [news] }, model: null, costUsd: 0, nowMs: NOW });
  assert.match(full.middle[1]!, /^XAR and MP are almost half your portfolio, and they ride on the same story/);
  assert.match(full.middle[2]!, /^Your Apple exposure is also bigger/);
  assert.equal(full.middle.length, 3);
  // Theme and news: theme first.
  const two = buildMeetRecord({ holdings: h, facts: { ...NO_FACTS, story: theme, extras: [news] }, model: null, costUsd: 0, nowMs: NOW });
  assert.match(two.middle[1]!, /ride on the same story/);
  assert.match(two.middle[2]!, /^This week's news on AAPL/);
  // Offered news first, an event after it: the event comes first.
  const order = buildMeetRecord({ holdings: h, facts: { ...NO_FACTS, extras: [news, { kind: "event", text: "MP reports earnings on Thu, Feb 26.", weightOf: "MP" }] }, model: null, costUsd: 0, nowMs: NOW });
  assert.match(order.middle[1]!, /^MP reports earnings/);
});

test("news is told in Falcon's words: no pasted headline, no jargon, rounded figures", () => {
  const sectors = { AAPL: "Technology" };
  // No "what is new" line: the story is left out rather than its headline pasted.
  assert.deepEqual(extrasOf([newsCandidate("AAPL", QUALCOMM)], [story("AAPL", QUALCOMM, null, -0.0763)], sectors), []);
  const what = "Apple is reportedly halting new Vision Pro hardware development and moving those engineers to other projects.";
  const [x] = extrasOf([newsCandidate("AAPL", "Apple (AAPL) Is Scaling Back Vision Pro Development")], [story("AAPL", "Apple (AAPL) Is Scaling Back Vision Pro Development", what, -0.0763)], sectors);
  assert.equal(x?.text, `This week's news on AAPL: ${what} Since then AAPL has done about 8% worse than other Technology stocks.`);
  assert.equal(x?.weightOf, "AAPL");
  assert.doesNotMatch(x!.text, /["\u201c\u201d]|trailed|its sector by|\d\.\d/);
  // A line with figures or quotes is the news processing model's wording, not code's: left out.
  assert.equal(plainNews("Apple agreed to an $8.5 billion deal with Micron."), null);
  assert.equal(plainNews('Apple called it "a reset" of Vision Pro.'), null);
  assert.equal(roundFigures("ahead by 7.63% and 12.34 points, 0.45% priced"), "ahead by 8% and 12 points, 0.5% priced");
});

test("a holding's weight is said once in the whole post", () => {
  const h = memberHoldings().map((x) => ({ ...x, sinceCost: x.ticker === "MP" ? -5 : x.sinceCost }));
  const facts: MeetFacts = { ...NO_FACTS, funds: { VOOG: VOOG_TOP }, extras: [{ kind: "news", text: "This week's news on AAPL: Apple is scaling back Vision Pro work.", weightOf: "AAPL" }] };
  const r = buildMeetRecord({ holdings: h, facts, model: null, costUsd: 0, nowMs: NOW });
  const text = meetParagraphs("Kuzey", r).join("\n");
  assert.equal(text.match(/28\.5%/g)?.length, 1, text);
  assert.equal(r.middle[2], "This week's news on AAPL: Apple is scaling back Vision Pro work.");
  // No big loss: the question goes to the largest position, its weight already given.
  assert.equal(r.question?.ticker, "AAPL");
  assert.match(r.question!.text, /^AAPL is your largest position\. Why did you buy it\?/);
});

test("the question goes to the big loser, not the largest position", () => {
  const r = buildMeetRecord({ holdings: memberHoldings(), facts: { ...NO_FACTS, funds: { VOOG: VOOG_TOP } }, model: null, costUsd: 0, nowMs: NOW });
  assert.equal(memberHoldings()[0]!.ticker, "AAPL");
  assert.equal(r.question?.ticker, "MP");
  assert.match(r.question!.text, /^MP is your biggest loss so far, down 24% from what you paid\./);
});

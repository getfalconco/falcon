import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildStories, eventTime, headlineNumbers, measureAt, nyDay, nyDayBounds, prefilterRule, primaryTicker, storiesOnDay, storyCounts, urlKey, type SourceRow } from "../src/analysis/classify/stories.ts";
import { classifyLive, classifyNews, estimateClassification, contexts, impactRuleAdjuster, planClassification, withCurrentPrefilter } from "../src/analysis/classify/run.ts";
import { clickbaitRule } from "../src/shared/relevance.ts";
import { indexGraph, indexNames, namedTickers, storyContext } from "../src/analysis/classify/context.ts";
import {
  accountProblem,
  classifyStory,
  filterTickers,
  messageParams,
  normalizeSummary,
  summaryProblems,
  SYSTEM_PROMPT,
  PROMPT_VERSION,
  userPrompt,
  validateAnswer,
  ZERO_USAGE,
  type Classifier,
  type ClassifierAnswer,
} from "../src/analysis/classify/classify.ts";
import { holdReturn, measureClassification, splitFactor, windowSessions, type OutcomeRow } from "../src/analysis/score/measure.ts";
import { SpendGuard } from "../src/shared/spend.ts";
import { withinBudget } from "../src/shared/anthropic.ts";
import type { DayBar } from "../src/analysis/score/types.ts";

const row = (id: number, headline: string, publishedAt: string, extra: Partial<SourceRow> = {}): SourceRow => ({
  table: "news_items",
  id,
  symbols: ["MRVL"],
  headline,
  summary: "",
  source: "Yahoo",
  url: `https://finnhub.io/api/news?id=${id}`,
  publishedAt,
  ...extra,
});

describe("pre-filter", () => {
  it("names the clickbait rule group, and leaves company news alone", () => {
    assert.equal(clickbaitRule("Diana Shipping: 3 Key Takeaways for Long-Term Investors"), "listicle");
    assert.equal(clickbaitRule("HCSG Stock Rallies 11% in 3 Months: Key Takeaways for Investors"), "listicle");
    assert.equal(clickbaitRule("Better Buy: Nvidia vs. Broadcom"), "comparison");
    assert.equal(clickbaitRule("5 Stocks to Buy in December"), "listicle");
    assert.equal(clickbaitRule("Targa Resources Rides Growth Momentum: Is It Time to Stay Invested?"), "buy_teaser");
    assert.equal(clickbaitRule("Buy, Sell Or Hold Marvell Stock At $141?"), "buy_teaser");
    assert.equal(clickbaitRule("6 Big Funds Sold Marvell Last Quarter. Should You Follow Them Before Earnings?"), "buy_teaser");
    assert.equal(clickbaitRule("A $600,000 Portfolio in Realty Income Pays $30,000 a Year"), "income_teaser");
    assert.equal(clickbaitRule("Dividend Stocks Yielding Over 6% for a Rate Cut"), "income_teaser");
    assert.equal(clickbaitRule("12 Big Funds Bought Costco Last Quarter, While 7 Sold. Who's Right?"), "whos_right");
    assert.equal(clickbaitRule("Here's How Much a $1000 Investment in Coherent Made 10 Years Ago Would Be Worth Today"), "what_if");
    assert.equal(clickbaitRule("I'm 62 With $1.2 Million Saved. Can I Retire Next Year?"), "personal_finance");
    assert.equal(clickbaitRule("Most Active US Stocks by Volume on November 27, 2026"), "roundup");
    for (const h of [
      "Marvell Technology, Inc. Reports Third Quarter of Fiscal Year 2027 Financial Results",
      "Summit Insights downgrades Marvell, sees risk from shift to co-packaged optics",
      "Is Nvidia's China Ban Real? Commerce Department Clarifies Rules",
      "PHINIA CFO CHRIS GROPP TO RETIRE; GORDON MUIR APPOINTED AS SUCCESSOR",
    ]) {
      assert.equal(clickbaitRule(h), null, h);
    }
  });

  it("valuation-opinion templates are labeled by rule; activist and deal news is not", () => {
    for (const h of [
      "Roche Holding (SWX:ROP) Could Be 53% Below Fair Value As Lupus Approval Lands",
      "Multi Price Push Might Change The Case For Investing In Dollar Tree (DLTR)",
      "Akamai (AKAM) Stock May Be 14% Undervalued On New AI Security Launch",
      "Is Trane Technologies (TT) Undervalued On Its Cancoil Acquisition?",
      "Are Investors Undervaluing Methanex (MEOH) Right Now?",
      "Alibaba (BABA) Stock Sees Fair Value Cut As Analysts Weigh AI Cloud And Export Rules",
      "Did Earnings Beat Just Shift Marathon Petroleum's (MPC) Investment Narrative?",
      "Will Plex Client Win Change Rockwell Automation (ROK) Narrative",
      "Biogen (BIIB) Reports Strong Lupus Trial Results, Is The Valuation Already Priced In?",
      "IDT (IDT) Earnings And Dividend Put Valuation Back In Focus",
      "Repligen (NASDAQ:RGEN): Strong Growth Meets a High-Quality Technical Setup",
      "ONTO Innovation Inc (NYSE:ONTO): Affordable Growth With a Reasonable Valuation",
    ]) {
      assert.equal(clickbaitRule(h), "valuation_opinion", h);
    }
    assert.equal(clickbaitRule("A $100 Billion Reason to Buy Palantir Stock Now"), "buy_teaser");
    for (const h of [
      "Elliott says Phillips 66 is undervalued, seeks board seats",
      "Waymo eyes $140 billion valuation in $500 million employee share sale",
      "MRNA Stock In Spotlight: Deutsche Bank Downgrades Moderna To Sell, Sees Limited Upside At Current Valuation",
      "Intel Stocks Slide 6.39% as Chip Rout Meets a Stretched Valuation",
      "Roche wins FDA approval for Gazyva in lupus",
    ]) {
      assert.equal(clickbaitRule(h), null, h);
    }
  });

  it("a stored story gets the clickbait rules added since it was built", () => {
    const base = buildStories([row(1, "Multi Price Push Might Change The Case For Investing In Dollar Tree (DLTR)", "2026-12-05T12:00:00Z")]).stories[0]!;
    const stored = { ...base, prefilter: null };
    assert.equal(withCurrentPrefilter(stored).prefilter, "valuation_opinion");
    const filing = { ...stored, kind: "filing" as const };
    assert.equal(withCurrentPrefilter(filing).prefilter, null);
  });

  it("filings are never clickbait; articles are", () => {
    assert.equal(prefilterRule({ table: "news_filings", headline: "XYZ 8-K: 5 Stocks to Buy" }), null);
    assert.equal(prefilterRule({ table: "news_items", headline: "5 Stocks to Buy" }), "listicle");
  });

  it("pre-filtered stories are kept, counted per rule and not sent to the model", () => {
    const { stories, counts } = buildStories([
      row(1, "Better Buy: Nvidia vs. Broadcom", "2026-11-23T14:00:00Z"),
      row(2, "Marvell Raises Outlook", "2026-11-23T15:00:00Z"),
      row(3, "Buy, Sell Or Hold Marvell Stock At $141?", "2026-11-23T16:00:00Z"),
    ]);
    assert.equal(stories.length, 3);
    assert.deepEqual(counts.byRule, { comparison: 1, buy_teaser: 1 });
    assert.equal(counts.toModel, 1);
  });
});

describe("dedupe", () => {
  it("links the same headline (case, spacing, quotes) and the same URL; keeps the first row's text", () => {
    const { stories, counts } = buildStories([
      row(2, "Marvell  beats Q3 estimates", "2026-12-01T21:30:00Z"),
      row(1, "Marvell beats Q3 estimates", "2026-12-01T21:20:00Z", { source: "Benzinga" }),
      row(3, "Different headline, same link", "2026-12-01T22:00:00Z", { url: "https://finnhub.io/api/news?id=1" }),
    ]);
    assert.equal(stories.length, 1);
    assert.equal(stories[0]!.id, "news:1");
    assert.equal(stories[0]!.source, "Benzinga");
    assert.deepEqual(stories[0]!.sources.map((s) => [s.id, s.match]), [[1, "first"], [2, "exact"], [3, "exact"]]);
    assert.equal(counts.exactDuplicates, 2);
  });

  it("near duplicates need high word overlap, the same numbers and a shared ticker", () => {
    const near = buildStories([
      row(1, "Hyster-Yale Prices Upsized $135 Million Convertible Senior Notes Offering", "2026-11-23T12:00:00Z", { symbols: ["HY"] }),
      row(2, "Hyster-Yale, Inc. Prices Upsized $135 Million Convertible Senior Notes Offering", "2026-11-23T13:00:00Z", { symbols: ["HY"] }),
    ]);
    assert.equal(near.stories.length, 1);
    assert.equal(near.stories[0]!.sources[1]!.match, "near");
    // Two analysts, one target: two events.
    const analysts = buildStories([
      row(1, "TD Cowen Maintains Buy on Agilent Technologies, Raises Price Target to $205", "2026-11-23T12:00:00Z", { symbols: ["A"] }),
      row(2, "Stifel Maintains Buy on Agilent Technologies, Raises Price Target to $205", "2026-11-23T13:00:00Z", { symbols: ["A"] }),
    ]);
    assert.equal(analysts.stories.length, 2);
    // Different numbers: two events.
    const days = buildStories([
      row(1, "Allison Transmission (ALSN) Recently Broke Out Above the 200-Day Moving Average", "2026-11-23T12:00:00Z", { symbols: ["ALSN"] }),
      row(2, "Allison Transmission (ALSN) Recently Broke Out Above the 20-Day Moving Average", "2026-11-23T13:00:00Z", { symbols: ["ALSN"] }),
    ]);
    assert.equal(days.stories.length, 2);
    // No shared ticker, or too far apart: two stories.
    assert.equal(buildStories([row(1, "Same words here for test", "2026-11-23T12:00:00Z", { symbols: ["AAA"] }), row(2, "Same words here for test", "2026-11-23T13:00:00Z", { symbols: ["BBB"] })]).stories.length, 2);
    assert.equal(buildStories([row(1, "Marvell beats Q3 estimates", "2026-11-20T12:00:00Z"), row(2, "Marvell beats Q3 estimates", "2026-11-25T12:00:00Z")]).stories.length, 2);
    assert.equal(headlineNumbers("Up 5.9% to $1,200 in Q3."), "1200|3|5.9");
  });

  it("filings and articles never merge, and filings merge only by id", () => {
    const { stories } = buildStories([
      row(1, "MRVL 8-K: Results of Operations", "2026-12-01T21:06:11Z", { table: "news_filings", source: "SEC EDGAR" }),
      row(2, "MRVL 8-K: Results of Operations", "2026-12-01T21:07:00Z", { table: "news_filings", source: "SEC EDGAR" }),
      row(3, "MRVL 8-K: Results of Operations", "2026-12-01T21:08:00Z"),
    ]);
    assert.equal(stories.length, 3);
  });

  it("a new row joins a stored story (live runs) as a link", () => {
    const { stories, links } = buildStories([row(5, "Marvell beats Q3 estimates", "2026-12-01T22:00:00Z")], [
      { id: "news:1", kind: "news", headline: "Marvell beats Q3 estimates", url: "https://x.test/1", symbols: ["MRVL"], publishedAt: "2026-12-01T21:20:00Z" },
    ]);
    assert.equal(stories.length, 0);
    assert.deepEqual(links.map((l) => [l.storyId, l.source.id]), [["news:1", 5]]);
  });

  it("URL keys keep the query (Finnhub links differ only there)", () => {
    assert.notEqual(urlKey("https://finnhub.io/api/news?id=a"), urlKey("https://finnhub.io/api/news?id=b"));
    assert.equal(urlKey("https://www.example.com/a/"), urlKey("http://example.com/a#x"));
  });
});

describe("timestamps", () => {
  it("event_at: acceptance for filings, publisher time for articles; measurement uses the earlier", () => {
    assert.deepEqual(eventTime({ table: "news_filings", publishedAt: "2026-12-01T21:06:11.000Z", enriched: true }), { eventAt: "2026-12-01T21:06:11.000Z", basis: "sec_acceptance" });
    assert.equal(eventTime({ table: "news_filings", publishedAt: "2026-12-01T21:06:11.000Z", enriched: false }).basis, "sec_feed");
    assert.deepEqual(eventTime({ table: "news_items", publishedAt: "2026-12-01T21:05:00.000Z" }), { eventAt: "2026-12-01T21:05:00.000Z", basis: "published_at" });
    assert.equal(measureAt({ eventAt: "2026-12-01T21:06:11.000Z", publishedAt: "2026-12-01T21:20:00.000Z" }), "2026-12-01T21:06:11.000Z");
    assert.equal(measureAt({ eventAt: "2026-12-01T22:00:00.000Z", publishedAt: "2026-12-01T21:20:00.000Z" }), "2026-12-01T21:20:00.000Z");
  });

  it("a story's published_at is its earliest source", () => {
    const { stories } = buildStories([row(2, "Marvell beats", "2026-12-01T21:30:00Z"), row(1, "Marvell beats", "2026-12-01T21:20:00Z")]);
    assert.equal(stories[0]!.publishedAt, "2026-12-01T21:20:00Z");
    assert.equal(stories[0]!.eventAt, "2026-12-01T21:20:00Z");
  });
});

describe("abnormal-return windows", () => {
  it("t is the first open after measure_at; 1 session is t's open to t's close, 5 sessions end four sessions later", () => {
    // Tuesday 2026-12-01 16:05 New York (after the close): t = Wednesday Dec 2.
    assert.deepEqual(windowSessions("2026-12-01T21:05:00Z", 1, "2026-12-31"), { entry: "2026-12-02", exit: "2026-12-02" });
    assert.deepEqual(windowSessions("2026-12-01T21:05:00Z", 5, "2026-12-31"), { entry: "2026-12-02", exit: "2026-12-08" });
    // 09:00 New York, before the open: t is the same day.
    assert.deepEqual(windowSessions("2026-11-23T14:00:00Z", 1, "2026-12-31"), { entry: "2026-11-23", exit: "2026-11-23" });
    // 09:30 exactly is not "after" the open: t is the next session.
    assert.equal(windowSessions("2026-11-23T14:30:00Z", 1, "2026-12-31")!.entry, "2026-11-24");
    // Over Thanksgiving (Nov 26 closed): Nov 24, 25, 27, 30, Dec 1.
    assert.deepEqual(windowSessions("2026-11-24T01:00:00Z", 5, "2026-12-31"), { entry: "2026-11-24", exit: "2026-12-01" });
    // Saturday: t is Monday.
    assert.equal(windowSessions("2026-11-28T15:00:00Z", 1, "2026-12-31")!.entry, "2026-11-30");
    // Not complete yet: no window.
    assert.equal(windowSessions("2026-12-01T21:05:00Z", 1, "2026-12-01"), null);
  });

  it("returns: open to close, splits between entry and exit, AR = stock minus sector ETF", () => {
    const bars = (xs: Array<[string, number, number]>) => new Map<string, DayBar>(xs.map(([date, open, close]) => [date, { date, open, close }]));
    const stock = bars([["2026-11-23", 100, 110], ["2026-11-24", 110, 108], ["2026-11-25", 54, 55], ["2026-11-27", 55, 56], ["2026-11-30", 56, 57]]);
    assert.ok(Math.abs(holdReturn(stock, "2026-11-23", "2026-11-23")! - 0.1) < 1e-12);
    // A 2-for-1 split on Nov 25: the exit close times 2 compares with the entry open.
    const f = splitFactor([{ ticker: "X", date: "2026-11-25", ratio: 2 }], "X", "2026-11-23", "2026-11-30");
    assert.equal(f, 2);
    assert.ok(Math.abs(holdReturn(stock, "2026-11-23", "2026-11-30", f)! - 0.14) < 1e-12);
    assert.equal(holdReturn(stock, "2026-11-23", "2026-12-01"), null);
    const etf = bars([["2026-11-23", 200, 202], ["2026-11-30", 200, 204]]);
    const rows = measureClassification({
      storyId: "news:1",
      measureAt: "2026-11-23T14:00:00Z",
      affected: [
        { ticker: "X", role: "primary", direction: "positive", channel: "demand" },
        { ticker: "Y", role: "peer", direction: "negative", channel: "sentiment" },
      ],
      lastDate: "2026-11-30",
      stockBars: new Map([["X", stock]]),
      etfBars: new Map([["XLK", etf]]),
      splits: [{ ticker: "X", date: "2026-11-25", ratio: 2 }],
      listings: [],
      sectorOf: () => "Information Technology",
    });
    const one = rows.find((r: OutcomeRow) => r.ticker === "X" && r.window === 1)!;
    assert.equal(one.etf, "XLK");
    assert.ok(Math.abs(one.abnormalReturn! - (0.1 - 0.01)) < 1e-12);
    // Five sessions from Nov 23 end Nov 30 (Thanksgiving skipped).
    const five = rows.find((r) => r.ticker === "X" && r.window === 5)!;
    assert.equal(five.exitDate, "2026-11-30");
    assert.ok(Math.abs(five.abnormalReturn! - (0.14 - 0.02)) < 1e-12);
    assert.equal(rows.find((r) => r.ticker === "Y")!.status, "no_prices");
  });

  it("a listing cut and an unknown sector (SPY) are recorded", () => {
    const rows = measureClassification({
      storyId: "s",
      measureAt: "2026-11-23T14:00:00Z",
      affected: [{ ticker: "Z", role: "primary", direction: "positive", channel: "demand" }],
      lastDate: "2026-11-30",
      stockBars: new Map(),
      etfBars: new Map(),
      splits: [],
      listings: [{ ticker: "Z", listedFrom: "2026-11-25", status: "cut" }],
      sectorOf: () => null,
    });
    assert.equal(rows[0]!.status, "listing_cut");
    assert.equal(rows[0]!.etf, "SPY");
  });
});

describe("schema validation and retry", () => {
  const good = {
    summary: "Marvell reported third-quarter results and raised its fiscal 2028 outlook to more than $22 billion.",
    event_type: "earnings_result",
    affected: [{ ticker: "MRVL", role: "primary", direction: "positive", channel: "demand" }],
    impact: "high",
    confidence: "high",
  };
  const text = ["Marvell raises FY28 outlook", "Marvell raised its fiscal 2028 revenue outlook to more than $22 billion after third-quarter results."];

  it("accepts a valid answer and rejects bad enums, extra fields and bad summaries", () => {
    assert.equal(validateAnswer(good, text).ok, true);
    const bad = (patch: Record<string, unknown>) => validateAnswer({ ...good, ...patch }, text);
    assert.equal(bad({ impact: "huge" }).ok, false);
    assert.equal(bad({ event_type: "earnings" }).ok, false);
    assert.equal(bad({ extra: 1 }).ok, false);
    assert.equal(bad({ affected: [{ ticker: "MRVL", role: "boss", direction: "positive", channel: "demand" }] }).ok, false);
    assert.equal(validateAnswer("not json", text).ok, false);
  });

  it("summaries: one sentence, no dashes or emoji, no invented numbers", () => {
    assert.deepEqual(summaryProblems("Marvell Technology, Inc. raised its outlook.", text), []);
    assert.ok(summaryProblems("Marvell raised its outlook — shares fell.", text).some((p) => p.includes("dash")));
    assert.ok(summaryProblems("Marvell raised its outlook – shares fell.", text).some((p) => p.includes("dash")));
    assert.ok(summaryProblems("Marvell raised its outlook \u{1F680}.", text).some((p) => p.includes("emoji")));
    assert.ok(summaryProblems("Marvell raised its outlook. Shares fell.", text).some((p) => p.includes("one sentence")));
    assert.ok(summaryProblems("Marvell raised its outlook to $25 billion.", text).some((p) => p.includes("25")));
    assert.ok(summaryProblems("Summary: Marvell raised its outlook.", text).some((p) => p.includes("label")));
    // Abbreviations, initials and company suffixes do not end a sentence.
    for (const one of [
      "Sen. John Kennedy said Congress may act against Nvidia.",
      "Rep. Debbie Dingell sold a Coca-Cola stake.",
      "Methode will hold its call at 10:00 a.m. Eastern Time on Dec. 9.",
      "Shares of e.l.f. Beauty rose after the report.",
      "Brookfield will present at the Goldman Sachs U.S. Financial Services Conference.",
      "CN Energy Group. Inc. filed a prospectus supplement.",
      "Royal Philips N.V. reported results.",
    ])
      assert.ok(!summaryProblems(one, [one]).some((p) => p.includes("one sentence")), one);
  });

  it("format-only slips are repaired, not failed: the first sentence is kept", () => {
    const two = "Marvell raised its fiscal 2028 outlook to more than $22 billion. Shares rose after hours.";
    assert.equal(normalizeSummary(two), "Marvell raised its fiscal 2028 outlook to more than $22 billion.");
    const answer = validateAnswer({ ...good, summary: two }, text);
    assert.ok(answer.ok);
    assert.equal(answer.ok && answer.value.summary, "Marvell raised its fiscal 2028 outlook to more than $22 billion.");
    // Line breaks, a leading label and a numeric range dash.
    assert.equal(normalizeSummary("Summary: Marvell raised\nits outlook."), "Marvell raised its outlook.");
    assert.equal(normalizeSummary("Rep. William Keating sold an Amazon stake worth $15,001–$50,000."), "Rep. William Keating sold an Amazon stake worth $15,001 to $50,000.");
    assert.equal(normalizeSummary("Revenue grew 5%—7% in the quarter, the company said."), "Revenue grew 5% to 7% in the quarter, the company said.");
    // A first sentence too short to stand alone keeps the failure.
    assert.equal(normalizeSummary("Marvell rose. Shares rose after it raised its outlook."), "Marvell rose. Shares rose after it raised its outlook.");
    assert.ok(!validateAnswer({ ...good, summary: "Marvell rose. Shares rose after it raised its outlook." }, text).ok);
  });

  it("copy rules still hold after the repair", () => {
    const failsWith = (summary: string, word: string) => {
      const r = validateAnswer({ ...good, summary }, text);
      assert.ok(!r.ok && r.errors.some((e) => e.includes(word)), summary);
    };
    failsWith("Marvell raised its outlook — shares fell after hours.", "dash");
    failsWith("Marvell raised its fiscal 2028 outlook \u{1F680}. Shares rose.", "emoji");
    // The kept first sentence is checked like any summary.
    failsWith("Marvell raised its fiscal 2028 outlook to $25 billion. Shares rose.", "25");
  });

  const story = { id: "news:1", kind: "news" as const, headline: text[0]!, body: text[1]!, source: "Yahoo", url: "", form: "", items: [], symbols: ["MRVL"], eventAt: "2026-12-01T21:05:00Z", eventAtBasis: "published_at" as const, publishedAt: "2026-12-01T21:05:00Z", prefilter: null, sources: [], primary: "MRVL" };
  const context = { primary: "MRVL", tagged: ["MRVL"], named: [], graph: [], grounded: new Set(["MRVL"]), textual: new Set(["MRVL"]), misnamed: new Set<string>(), names: new Map() };
  const fake = (answers: Array<Partial<ClassifierAnswer> | Error>): Classifier & { calls: Array<string | undefined> } => {
    const calls: Array<string | undefined> = [];
    return {
      model: "test-model",
      promptVersion: "test-v1",
      calls,
      async call(_user, retry) {
        calls.push(retry);
        const a = answers.shift();
        if (a instanceof Error) throw a;
        return { json: undefined, stopReason: "end_turn", usage: { ...ZERO_USAGE, inputTokens: 10, costUsd: 0.001 }, ...a };
      },
    };
  };

  it("retries an invalid answer once with the problems listed, then succeeds", async () => {
    const c = fake([{ json: { ...good, summary: "Marvell soared — big." } }, { json: good }]);
    const rec = await classifyStory(story, { classifier: c, universe: new Set(["MRVL"]), context });
    assert.equal(rec.status, "ok");
    assert.equal(rec.attempts, 2);
    assert.equal(c.calls[0], undefined);
    assert.match(c.calls[1]!, /rejected: .*dash/);
    assert.ok(Math.abs(rec.usage.costUsd - 0.002) < 1e-12);
  });

  it("two invalid answers (or errors, refusals, cut-offs) are stored as failed", async () => {
    const rec = await classifyStory(story, { classifier: fake([{ json: undefined }, { stopReason: "refusal", json: good }]), universe: new Set(["MRVL"]), context });
    assert.equal(rec.status, "failed");
    assert.equal(rec.label, null);
    assert.match(rec.error!, /declined/);
    const err = await classifyStory(story, { classifier: fake([new Error("overloaded"), { stopReason: "max_tokens", json: good }]), universe: new Set(["MRVL"]), context });
    assert.equal(err.status, "failed");
    assert.match(err.error!, /cut off/);
  });

  const credit = new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}');

  it("accountProblem: no credit or a refused key stops everything; rate limits and bad answers do not", () => {
    assert.match(accountProblem(`request failed: ${credit.message}`)!, /credit balance too low/);
    assert.match(accountProblem('request failed: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')!, /key was refused/);
    assert.match(accountProblem('request failed: 403 {"type":"error","error":{"type":"permission_error"}}')!, /403/);
    assert.equal(accountProblem('request failed: 429 {"type":"error","error":{"type":"rate_limit_error"}}'), null);
    assert.equal(accountProblem("request failed: 529 overloaded"), null);
    assert.equal(accountProblem("the answer was not valid JSON"), null);
    assert.equal(accountProblem(undefined), null);
  });

  it("classifyLive stops at the first account refusal instead of calling for every story", async () => {
    const stories = Array.from({ length: 40 }, (_, i) => ({ ...story, id: `news:${i + 1}` }));
    let calls = 0;
    const broke: Classifier = { model: "test-model", promptVersion: "test-v1", async call() { calls++; throw credit; } };
    const written: unknown[] = [];
    const universe = { tickers: new Set(["MRVL"]), names: new Map([["MRVL", "Marvell Technology"]]) };
    const ctx = { graph: indexGraph({ edges: [] }), names: indexNames(universe.names, universe.tickers) };
    const res = await classifyLive(stories, { classifier: broke, universe, ctx, guard: new SpendGuard(1), concurrency: 4, onLabel: (r) => written.push(r) });
    assert.match(res.halted!, /credit balance too low/);
    assert.equal(res.records.length, 0);
    assert.equal(written.length, 0, "an unanswered story is not a label");
    // Each of the 4 workers stops after its first story (2 attempts each), not 40 stories x 2.
    assert.ok(calls <= 8, `calls ${calls}`);
  });

  it("classifyLive keeps going past an outage that is not the account", async () => {
    const stories = Array.from({ length: 6 }, (_, i) => ({ ...story, id: `news:${i + 1}` }));
    let calls = 0;
    const flaky: Classifier = { model: "test-model", promptVersion: "test-v1", async call() { calls++; throw new Error("529 overloaded"); } };
    const universe = { tickers: new Set(["MRVL"]), names: new Map([["MRVL", "Marvell Technology"]]) };
    const ctx = { graph: indexGraph({ edges: [] }), names: indexNames(universe.names, universe.tickers) };
    const res = await classifyLive(stories, { classifier: flaky, universe, ctx, guard: new SpendGuard(1), concurrency: 2 });
    assert.equal(res.halted, null);
    assert.equal(calls, 12);
  });

  it("a pre-filtered story gets impact none without a call", async () => {
    const c = fake([]);
    const rec = await classifyStory({ ...story, prefilter: "listicle" }, { classifier: c, universe: new Set(), context });
    assert.equal(rec.status, "prefiltered");
    assert.equal(rec.label!.impact, "none");
    assert.equal(c.calls.length, 0);
  });

  it("the request: static cached system prompt, structured output, the copy rules spelled out", () => {
    const p = messageParams("hello");
    assert.equal(p.model, "claude-haiku-5-5");
    assert.deepEqual((p.system as Array<{ cache_control?: unknown }>)[0]!.cache_control, { type: "ephemeral" });
    assert.equal(p.output_config?.format?.type, "json_schema");
    assert.match(SYSTEM_PROMPT, /never use an em dash or an en dash/);
    assert.match(SYSTEM_PROMPT, /no emojis/);
    assert.ok(!/—|–/.test(SYSTEM_PROMPT));
  });

  it("news-v1.1 caps opinion pieces, ties earnings labels to a new release, and keeps foreign listings apart", () => {
    assert.equal(PROMPT_VERSION, "news-v1.1");
    assert.match(SYSTEM_PROMPT, /Opinion, valuation-model and commentary pieces are none or low, never mid or high/);
    assert.match(SYSTEM_PROMPT, /A piece that discusses results already out .* is not earnings_result/);
    assert.match(SYSTEM_PROMPT, /Roche Holding \(SWX:ROP\) is not ROP, which is Roper Technologies/);
  });
});

describe("ticker filtering and context", () => {
  it("drops tickers outside the universe or outside the text and graph, and duplicates", () => {
    const { kept, dropped } = filterTickers(
      [
        { ticker: "MRVL", role: "primary", direction: "negative", channel: "capital" },
        { ticker: "LITE", role: "primary", direction: "unclear", channel: "capital" },
        { ticker: "FAKE", role: "peer", direction: "negative", channel: "sentiment" },
        { ticker: "AVGO", role: "competitor", direction: "positive", channel: "competition" },
        { ticker: "BRK-B", role: "other", direction: "unclear", channel: "other" },
        { ticker: "MRVL", role: "peer", direction: "negative", channel: "capital" },
        { ticker: "FTNT", role: "customer", direction: "unclear", channel: "demand" },
        { ticker: "CRDO", role: "competitor", direction: "positive", channel: "competition" },
      ],
      new Set(["MRVL", "LITE", "AVGO", "BRK.B", "FTNT", "CRDO"]),
      new Set(["MRVL", "LITE", "BRK.B", "FTNT", "CRDO"]),
      new Set(["MRVL", "LITE", "BRK.B"]),
    );
    // A graph-only link stays with a direction, goes without one.
    assert.deepEqual(kept.map((a) => a.ticker), ["MRVL", "LITE", "BRK.B", "CRDO"]);
    assert.deepEqual(dropped, [
      { ticker: "FAKE", reason: "not_in_universe" },
      { ticker: "AVGO", reason: "not_in_text_or_graph" },
      { ticker: "MRVL", reason: "duplicate" },
      { ticker: "FTNT", reason: "graph_link_without_direction" },
    ]);
  });

  it("finds companies named in the text and the primary's graph links", () => {
    const names = new Map([
      ["MRVL", "Marvell Technology, Inc."],
      ["AAOI", "APPLIED OPTOELECTRONICS, INC."],
      ["COHR", "COHERENT CORP."],
      ["ALAB", "Astera Labs, Inc."],
    ]);
    const idx = indexNames(names, new Set(names.keys()));
    const text = "Astera Labs, Coherent and Applied Optoelectronics fell as Marvell (NASDAQ: MRVL) earnings hit networking stocks.";
    assert.deepEqual(namedTickers(text, idx), ["ALAB", "COHR", "AAOI", "MRVL"]);
    assert.deepEqual(namedTickers("The pipeline (TXSE: ALAB) rose.", idx), ["ALAB"]);
    const graph = indexGraph({ names: { ALAB: "Astera Labs", MRVL: "Marvell" }, edges: [{ from: "ALAB", to: "MRVL", category: "competitor", tier: "marginal" }, { from: "FTNT", to: "MRVL", category: "supplier", tier: "critical" }] });
    const ctx = storyContext({ headline: "Marvell results", body: "", symbols: ["MRVL"], primary: "MRVL" }, graph, idx);
    // FTNT buys from MRVL (MRVL is FTNT's supplier): seen from MRVL, FTNT is a customer; critical first.
    assert.deepEqual(ctx.graph.map((l) => [l.ticker, l.relation]), [["FTNT", "customer"], ["ALAB", "competitor"]]);
    assert.ok(ctx.grounded.has("FTNT") && ctx.grounded.has("ALAB") && !ctx.grounded.has("COHR"));
    const prompt = userPrompt({ kind: "news", headline: "Marvell results", body: "", source: "Yahoo", form: "", items: [], publishedAt: "2026-12-01T21:05:00Z" }, ctx);
    assert.match(prompt, /FTNT \(\w+\) is a customer of MRVL|FTNT is a customer of MRVL/);
  });

  it("Roche Holding (SWX:ROP) is not ROP (Roper Technologies): out of the context, dropped from the answer", () => {
    const names = new Map([
      ["ROP", "ROPER TECHNOLOGIES INC"],
      ["SHOP", "Shopify Inc."],
    ]);
    const idx = indexNames(names, new Set(names.keys()));
    const graph = indexGraph({ edges: [] });
    const story = {
      headline: "Roche Holding (SWX:ROP) Could Be 53% Below Fair Value As Lupus Approval Lands",
      body: "Roche Holding (SWX:ROP) has drawn fresh investor attention after the US FDA approved Gazyva.",
      symbols: ["ROP"],
      primary: "ROP",
    };
    const ctx = storyContext(story, graph, idx);
    assert.equal(ctx.primary, null);
    assert.deepEqual(ctx.tagged, []);
    assert.ok(ctx.misnamed.has("ROP") && !ctx.grounded.has("ROP"));
    assert.doesNotMatch(userPrompt({ kind: "news", source: "Yahoo", form: "", items: [], publishedAt: "2026-12-05T12:00:00Z", ...story }, ctx), /ROP \(ROPER/);
    const { kept, dropped } = filterTickers([{ ticker: "ROP", role: "primary", direction: "positive", channel: "regulation" }], new Set(["ROP"]), ctx.grounded, ctx.textual, ctx.misnamed);
    assert.deepEqual(kept, []);
    assert.deepEqual(dropped, [{ ticker: "ROP", reason: "listing_mismatch" }]);
    // The same company on its home exchange stays: Shopify (TSX:SHOP) is SHOP.
    const shop = storyContext({ headline: "Shopify (TSX:SHOP) Adds AI Agents", body: "", symbols: ["SHOP"], primary: "SHOP" }, graph, idx);
    assert.equal(shop.primary, "SHOP");
    assert.equal(shop.misnamed.size, 0);
  });

  it("a renamed company written under its former or new name keeps its ticker (FENC, NN, FOCL)", () => {
    const names = new Map([
      ["FENC", "FENNEC PHARMACEUTICALS INC."],
      ["NN", "NEXTNAV INC."],
      ["FOCL", "EDAP TMS SA"],
    ]);
    const idx = indexNames(names, new Set(names.keys()));
    const graph = indexGraph({ edges: [] });
    for (const [t, headline] of [
      ["FENC", "Here's Why Momentum in Adherex Technologies (FENC) Should Keep going"],
      ["NN", "Wall Street Analysts Predict an 189.62% Upside in Spartacus Acquisition (NN): Here's What You Should Know"],
      ["FOCL", "FocalTherics (FOCL) Moves to Buy: Rationale Behind the Upgrade"],
    ] as const) {
      const ctx = storyContext({ headline, body: "", symbols: [t], primary: t }, graph, idx);
      assert.equal(ctx.primary, t, headline);
      assert.equal(ctx.misnamed.size, 0, headline);
      const { kept } = filterTickers([{ ticker: t, role: "primary", direction: "positive", channel: "other" }], new Set([t]), ctx.grounded, ctx.textual, ctx.misnamed);
      assert.equal(kept.length, 1, headline);
    }
  });

  it("the code-chosen primary: a filing's filer, else the first ticker the headline names", () => {
    const names = new Map([["MRVL", "Marvell Technology, Inc."], ["LITE", "Lumentum Holdings Inc."]]);
    assert.equal(primaryTicker({ kind: "filing", headline: "LITE 425: Merger communication", body: "", symbols: ["LITE", "MRVL"] }, names), "LITE");
    assert.equal(primaryTicker({ kind: "news", headline: "Lumentum slides as Marvell deal weighs", body: "", symbols: ["MRVL", "LITE"] }, names), "LITE");
    assert.equal(primaryTicker({ kind: "news", headline: "Chip stocks slide", body: "Marvell fell 5%.", symbols: ["LITE", "MRVL"] }, names), "MRVL");
    assert.equal(primaryTicker({ kind: "news", headline: "x", body: "", symbols: [] }, names), null);
  });
});

describe("New York day", () => {
  it("New York days run midnight to midnight local time, across daylight saving changes", () => {
    assert.deepEqual(nyDayBounds("2026-12-02"), { start: "2026-12-02T05:00:00.000Z", end: "2026-12-03T05:00:00.000Z" });
    assert.deepEqual(nyDayBounds("2026-03-08"), { start: "2026-03-08T05:00:00.000Z", end: "2026-03-09T04:00:00.000Z" });
    assert.equal(nyDay("2026-12-02T04:59:59Z"), "2026-12-01");
    assert.equal(nyDay("2026-12-02T05:00:00Z"), "2026-12-02");
    assert.throws(() => nyDayBounds("12/02/2026"));
  });

  it("a story belongs to the day of its earliest timestamp, so a repeat of an earlier story stays out", () => {
    const built = buildStories([
      row(1, "Marvell beats on data center demand", "2026-12-02T04:30:00Z"),
      row(2, "Marvell beats on data center demand", "2026-12-02T06:00:00Z"),
      row(3, "Marvell guides above the Street", "2026-12-02T21:00:00Z"),
      row(4, "Marvell shares extend gains", "2026-12-03T05:10:00Z"),
    ]);
    const day = storiesOnDay(built.stories, "2026-12-02");
    assert.deepEqual(day.map((s) => s.id), ["news:3"]);
    assert.deepEqual(storyCounts(built.stories), { ...built.counts });
    assert.equal(storyCounts(day).rows, 1);
  });
});

describe("classifyNews", () => {
  const universe = { tickers: new Set(["MRVL", "NVDA"]), names: new Map([["MRVL", "Marvell Technology, Inc."], ["NVDA", "NVIDIA CORP"]]) };
  const article = (id: number, headline: string, minutes: number) => ({ id, symbols: ["MRVL"], headline, summary: "", source: "Yahoo", url: `https://example.com/${id}`, publishedAt: new Date(Date.parse("2026-12-02T21:05:00Z") + minutes * 60_000).toISOString() });
  const articles = [
    article(1, "Marvell Technology, Inc. Reports Third Quarter of Fiscal Year 2027 Financial Results", 0),
    article(2, "Marvell Technology, Inc. reports third quarter of fiscal year 2027 financial results", 5),
    article(3, "5 Stocks to Buy in December", 10),
    article(4, "Marvell raises its fourth quarter revenue outlook", 15),
  ];
  const answer = { summary: "Marvell reported quarterly results.", event_type: "earnings_result", affected: [{ ticker: "MRVL", role: "primary", direction: "positive", channel: "demand" }], impact: "high", confidence: "high" };
  /** A model that costs `usd` a call and spends it from the guard. */
  const paid = (usd: number, calls: { n: number }) => (guard: SpendGuard): Classifier => ({
    model: "test-model",
    promptVersion: "test-v1",
    call: () => withinBudget(guard, "one label", usd, async () => (calls.n++, { value: { json: answer, stopReason: "end_turn", usage: { ...ZERO_USAGE, inputTokens: 1, costUsd: usd } }, costUsd: usd })),
  });

  it("labels each story once, and `previous` keeps the next run from paying again", async () => {
    const calls = { n: 0 };
    const first = await classifyNews(articles, [], { universe, env: {}, maxUsd: 1, classifier: paid(0.01, calls) });
    assert.equal(first.stories.length, 3);
    assert.equal(calls.n, 2, "the duplicate joins its story and the listicle is labeled by rule");
    assert.equal(first.labels.length, 3);
    assert.ok(Math.abs(first.costUsd - 0.02) < 1e-9);
    const second = await classifyNews(articles, [], { universe, env: {}, maxUsd: 1, classifier: paid(0.01, calls), previous: first.next });
    assert.equal(calls.n, 2);
    assert.equal(second.stories.length, 0);
  });

  it("stops before maxUsd is passed, and spends nothing without a budget", async () => {
    const calls = { n: 0 };
    const r = await classifyNews(articles, [], { universe, env: {}, maxUsd: 0.015, classifier: paid(0.01, calls), concurrency: 1 });
    assert.equal(calls.n, 1);
    assert.equal(r.stoppedBy, "budget");
    assert.ok(r.costUsd <= 0.015);
    assert.equal(r.next.known.length, r.labels.length, "the story left out is a story again next time");
    const none = await classifyNews(articles, [], { universe, env: {}, maxUsd: 0, classifier: paid(0.01, calls) });
    assert.equal(calls.n, 1);
    assert.equal(none.costUsd, 0);
  });

  it("the plan prices the stories without a call", () => {
    const p = planClassification(articles, [], { universe });
    assert.equal(p.estimate.toModel, 2);
    assert.ok(p.estimate.expectedUsd > 0 && p.estimate.worstUsd > p.estimate.expectedUsd);
    assert.deepEqual(estimateClassification([], contexts(universe)), { toModel: 0, expectedUsd: 0, worstUsd: 0 });
  });

  it("the impact rule keeps the first high of a company and day, from inputs alone", () => {
    const highs = {};
    const adjust = impactRuleAdjuster(new Map([["MRVL", [{ date: "2026-12-02", time: "after_close" }]]]), highs, new Map([["MRVL", 90]]));
    const [a, b] = planClassification(articles, [], { universe }).stories.filter((s) => !s.prefilter);
    const rec = (storyId: string) => ({ storyId, model: "m", promptVersion: "p", status: "ok" as const, label: answer as never, dropped: [], attempts: 1, usage: { ...ZERO_USAGE }, createdAt: "2026-12-03T00:00:00Z" });
    assert.equal(adjust(a!, rec(a!.id)).label!.impact, "high");
    const later = adjust(b!, rec(b!.id));
    assert.equal(later.label!.impact, "mid");
    assert.equal(later.modelImpact, "high");
    assert.match(later.impactRule!, /repeat/);
    assert.deepEqual(Object.keys(highs), ["MRVL|2026-12-03"]);
  });
});

describe("withinBudget", () => {
  const http = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
  it("gives back what an answer did not use, and all of a refused request", async () => {
    const g = new SpendGuard(1);
    await withinBudget(g, "x", 0.5, async () => ({ value: 1, costUsd: 0.1 }));
    assert.ok(Math.abs(g.spentUsd - 0.1) < 1e-9);
    await assert.rejects(withinBudget(g, "x", 0.5, async () => { throw http(400); }));
    assert.ok(Math.abs(g.spentUsd - 0.1) < 1e-9);
    let n = 0;
    await withinBudget(g, "x", 0.5, async () => { if (n++ < 2) throw http(529); return { value: 1, costUsd: 0.1 }; }, 1);
    assert.equal(n, 3);
    assert.ok(Math.abs(g.spentUsd - 0.2) < 1e-9);
  });
  it("keeps the price of a request whose connection dropped, and never sends one that does not fit", async () => {
    const g = new SpendGuard(1);
    await assert.rejects(withinBudget(g, "x", 0.6, async () => { throw new Error("socket hang up"); }));
    assert.equal(g.spentUsd, 0.6);
    let sent = false;
    await assert.rejects(withinBudget(g, "x", 0.6, async () => { sent = true; return { value: 1, costUsd: 0 }; }), /refused/);
    assert.equal(sent, false);
  });
});

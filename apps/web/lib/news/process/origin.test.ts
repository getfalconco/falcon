// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/origin.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { decideOrigin, inText, parseOriginAnswer, priorCandidates, stillNew, storySimilarity, type Anchor, type OriginAnswer } from "./origin.ts";
import { claimsAllowed } from "./claims.ts";
import { sessionsSince } from "./market.ts";
import { MARKET_CLOSED_TEXT, briefLines, marketClosedSinceNews, pricedIn } from "./summary.ts";
import { rateSensitivity, RATE_MACRO } from "./watch.ts";
import { capAllows, planAuto, runAuto, type AutoCandidate } from "./auto.ts";
import { pickReleaseLink, plainCompany, newsroomPages } from "./release.ts";
import { FileProcessStore, resetFileStory } from "./store.ts";
import { resultProblems, type ProcessResult } from "./types.ts";

// ---------------------------------------------------------------- step zero: the follow-up rules

const filing8k: Anchor = { id: "a1", kind: "filing", at: "2026-12-01T21:05:15Z", title: "NTAP 8-K: Results of Operations", url: "https://www.sec.gov/x", storyId: "filing:1", ref: { kind: "filing", id: 1 }, form: "8-K", items: ["2.02", "9.01"] };
const answer = (over: Partial<OriginAnswer> = {}): OriginAnswer => ({ label: "recap", original_record: "a1", original_date: "2026-12-01", original_event: "second quarter results", date_quote: "", new_developments: [], reason: "Retells the results.", ...over });
const item = { kind: "news" as const, itemAt: "2026-12-06T12:12:04Z", text: "NetApp raised its outlook after reporting a record quarter.", anchors: [filing8k] };

test("step zero: a recap of an event more than 24 hours old is a follow-up, timed from the named record", () => {
  const c = decideOrigin({ ...item, answer: answer() });
  assert.equal(c.decision, "follow_up");
  assert.equal(c.originalAt, filing8k.at);
  assert.equal(c.originalBasis, "filing");
  assert.equal(c.anchor?.storyId, "filing:1");
  assert.ok(c.ageHours! > 100);
  assert.equal(decideOrigin({ ...item, answer: answer({ label: "commentary" }) }).decision, "follow_up");
  assert.equal(decideOrigin({ ...item, answer: answer({ label: "follow_up" }) }).decision, "follow_up");
});

test("step zero: a new development inside an old story is a new event (conservative)", () => {
  const c = decideOrigin({ ...item, answer: answer({ new_developments: ["new fiscal 2028 revenue target given at the investor day"] }) });
  assert.equal(c.decision, "new_event");
  assert.match(c.rule, /new development/);
});

test("step zero: an original event within 24 hours is the news itself", () => {
  const c = decideOrigin({ ...item, itemAt: "2026-12-02T01:00:00Z", answer: answer() });
  assert.equal(c.decision, "new_event");
  assert.match(c.rule, /within 24 hours/);
  assert.equal(c.originalAt, filing8k.at);
});

test("step zero: an ungrounded original event stays a new event; a dated quote in the text grounds it", () => {
  // The model names no record and gives no quote.
  assert.equal(decideOrigin({ ...item, answer: answer({ original_record: "" }) }).decision, "new_event");
  // A record id that is not in the list, or not before the item, does not count.
  assert.equal(decideOrigin({ ...item, answer: answer({ original_record: "a9" }) }).decision, "new_event");
  // A quote that is not in the text does not count.
  assert.equal(decideOrigin({ ...item, answer: answer({ original_record: "", original_date: "2026-11-12", date_quote: "at its November 12 meeting" }) }).decision, "new_event");
  const text = "Musk outlined the plans at its November 12 meeting with shareholders.";
  const c = decideOrigin({ ...item, text, answer: answer({ original_record: "", original_date: "2026-11-12", date_quote: "at its November 12 meeting" }) });
  assert.equal(c.decision, "follow_up");
  assert.equal(c.originalBasis, "text");
  assert.equal(c.originalAt, "2026-11-12T05:00:00.000Z");
});

test("step zero: new, unclear, a failed check and filings are processed as new events", () => {
  assert.equal(decideOrigin({ ...item, answer: answer({ label: "new_event" }) }).decision, "new_event");
  assert.equal(decideOrigin({ ...item, answer: answer({ label: "unclear" }) }).decision, "new_event");
  const failed = decideOrigin({ ...item, answer: null, failed: "timeout" });
  assert.equal(failed.decision, "new_event");
  assert.equal(failed.label, "failed");
  const filing = decideOrigin({ ...item, kind: "filing", answer: answer() });
  assert.equal(filing.decision, "new_event");
  assert.equal(filing.label, "skipped");
});

test("step zero: developments an earlier record reported more than a day before are not new", () => {
  const records = [
    { id: "r1", at: "2026-11-27T05:17:16Z", title: "Tesla Seeks To Acquire German Supplier EMAG", detail: "", storyId: null },
    { id: "r2", at: "2026-12-06T02:00:00Z", title: "Tesla said something last night", detail: "", storyId: null },
  ];
  const map = new Map([
    [0, records[0]!],
    [1, records[1]!],
    [2, null],
  ]);
  const r = stillNew(["talks to acquire EMAG", "a new remark", "a brand new approval"], map, "2026-12-06T11:09:09Z");
  assert.deepEqual(r.kept, ["a new remark", "a brand new approval"]);
  assert.deepEqual(r.known.map((k) => k.text), ["talks to acquire EMAG"]);
});

test("step zero: candidate records for a development favour rare words", () => {
  const records = [
    { at: "2026-12-03T00:00:00Z", title: "Tesla merger talks with SpaceX reported", detail: "" },
    { at: "2026-11-27T00:00:00Z", title: "Tesla Seeks To Acquire German Supplier EMAG", detail: "" },
    ...Array.from({ length: 60 }, (_, i) => ({ at: "2026-11-20T00:00:00Z", title: `Tesla talks report number ${i}`, detail: "reported" })),
  ];
  const picked = priorCandidates("reported talks to acquire EMAG for actuator tooling", records);
  assert.equal(picked[0], 1);
});

test("step zero: answers are parsed strictly; similarity and quotes", () => {
  assert.equal(parseOriginAnswer({ label: "maybe" }), null);
  const a = parseOriginAnswer({ label: "recap", original_record: "a1", original_date: "Dec 1", original_event: "x", date_quote: "", new_developments: ["", "y"], reason: "r" })!;
  assert.equal(a.original_date, "");
  assert.deepEqual(a.new_developments, ["y"]);
  assert.ok(storySimilarity("NetApp raises revenue outlook", "NetApp revenue outlook raised again") > 0.2);
  assert.ok(inText("record   quarter", "after reporting a record quarter."));
});

// ---------------------------------------------------------------- claims guard

test("claims: never when processing is more than 24 hours after the event", () => {
  assert.equal(claimsAllowed("2026-12-01T21:05:00Z", "2026-12-02T15:00:00Z").ok, true);
  const late = claimsAllowed("2026-12-01T21:05:00Z", "2026-12-07T08:00:00Z");
  assert.equal(late.ok, false);
  assert.match(late.reason, /more than 24/);
});

test("result checks: a follow-up makes no claims and has no facts", () => {
  const r = {
    v: 1,
    storyId: "news:1",
    processedAt: "2026-12-07T08:00:00Z",
    model: "claude-haiku-5-5",
    promptVersion: "process-v1.1",
    story: { kind: "news", headline: "h", url: "u", publisher: "Yahoo", publishedAt: "2026-12-06T12:00:00Z", eventAt: "2026-12-06T12:00:00Z", primary: "NTAP", symbols: ["NTAP"] },
    eventType: "other",
    summary: "A follow-up.",
    followUp: { event: "results", at: "2026-12-01T21:05:15Z", basis: "filing", title: null, url: null, storyId: null, ref: null, ageHours: 110 },
    sources: [],
    facts: [],
    expectations: { consensus: null, consensusNote: "n", priorGuidance: null, priorGuidanceNote: "n" },
    surprise: { verdict: "no_expectation", versusConsensus: "n", versusGuidance: "n", unverifiedNumbers: [] },
    affected: [],
    market: { asOf: "2026-12-04T21:00:00Z", note: "n", moves: [] },
    claims: [],
    watch: { catalysts: [], notes: [], note: "n" },
    method: { facts: "f", links: "l", market: "m", claims: "c" },
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.001 },
    timingsMs: {},
    warnings: [],
  } as unknown as ProcessResult;
  assert.deepEqual(resultProblems(r), []);
  const claim = { ticker: "NTAP", kind: "hypothesis", link: "primary", role: "primary", direction: "positive", windowSessions: 5, startsAfter: "x", etf: "XLK", statement: "s", linkN: null, linkHits: null };
  assert.match(resultProblems({ ...r, claims: [claim] } as unknown as ProcessResult).join(), /a follow-up makes no claims/);
});

// ---------------------------------------------------------------- market so far: closed since the news

test("market closed since the news: weekend and overnight give no session; news during a session counts it", () => {
  // Saturday 03:12 ET, processed Sunday: no session.
  assert.equal(sessionsSince(Date.parse("2026-12-05T08:12:10Z"), Date.parse("2026-12-06T13:00:00Z")), 0);
  // Monday after the close, processed before Tuesday's open: none.
  assert.equal(sessionsSince(Date.parse("2026-11-30T21:30:00Z"), Date.parse("2026-12-01T13:00:00Z")), 0);
  // Friday 10:00 ET (during the session), processed Saturday: Friday counts.
  assert.equal(sessionsSince(Date.parse("2026-12-04T15:00:00Z"), Date.parse("2026-12-05T15:00:00Z")), 1);
  // Tuesday after the close to the next Monday's open: Wed, Thu, Fri.
  assert.equal(sessionsSince(Date.parse("2026-12-01T21:05:00Z"), Date.parse("2026-12-07T08:00:00Z")), 3);
  assert.equal(marketClosedSinceNews({ sessionsSinceNews: 0 }), true);
  assert.equal(marketClosedSinceNews({ sessionsSinceNews: 2 }), false);
  // Older results without the field keep the table.
  assert.equal(marketClosedSinceNews({}), false);
  assert.equal(MARKET_CLOSED_TEXT, "The news came while the market was closed; no reaction yet.");
});

const move = (abnormal: number) => ({ ticker: "NTAP", etf: "XLK", refDate: "2026-12-01", refClose: 1, etfRefClose: 1, price: 1, etfPrice: 1, priceTime: null, basis: "close" as const, stockReturn: abnormal, etfReturn: 0, abnormalReturn: abnormal, status: "ok" as const });
const primary = (direction: "positive" | "negative" | "unclear") => ({ ticker: "NTAP", name: null, link: "primary" as const, role: "primary" as const, direction, channel: "demand" as const, reason: "r", graph: null, history: null, evidence: null });

test("the brief: priced in from the measured move, never from the model", () => {
  const story = { kind: "news" as const, headline: "h", url: "u", publisher: "p", publishedAt: "x", eventAt: "x", primary: "NTAP", symbols: ["NTAP"] };
  assert.match(pricedIn({ story, affected: [primary("positive")], market: { asOf: "x", sessionsSinceNews: 0, note: "", moves: [move(0.05)] } }), /not traded since the news/);
  assert.match(pricedIn({ story, affected: [primary("positive")], market: { asOf: "x", sessionsSinceNews: 2, note: "", moves: [move(0.05)] } }), /At least partly priced in: NTAP \+5\.0% vs its sector \(XLK\)/);
  assert.match(pricedIn({ story, affected: [primary("positive")], market: { asOf: "x", sessionsSinceNews: 2, note: "", moves: [move(-0.03)] } }), /against the expected direction/);
  assert.match(pricedIn({ story, affected: [primary("unclear")], market: { asOf: "x", sessionsSinceNews: 2, note: "", moves: [move(0.004)] } }), /Little reaction/);
  const lines = briefLines({ summary: "First. Second.", brief: { whatIsNew: "New.", surprise: "Beat." }, surprise: { verdict: "above", versusConsensus: "c", versusGuidance: "g", unverifiedNumbers: [] }, story, affected: [primary("positive")], market: { asOf: "x", sessionsSinceNews: 0, note: "", moves: [] } } as unknown as ProcessResult);
  assert.deepEqual(lines.map((l) => l.label), ["What is new", "The surprise", "Affected"]);
  assert.equal(lines[0]!.text, "New.");
});

// ---------------------------------------------------------------- what to watch: FOMC and CPI only when rate-sensitive

test("what to watch: macro releases only for rate- or inflation-sensitive companies", () => {
  assert.match(rateSensitivity(6021, "")!, /bank/);
  assert.match(rateSensitivity(6798, "")!, /REIT/);
  assert.match(rateSensitivity(4911, "")!, /utility/);
  assert.match(rateSensitivity(1531, "")!, /homebuilder/);
  assert.equal(rateSensitivity(3572, "NetApp raises its outlook"), null);
  assert.match(rateSensitivity(3572, "Storage maker warns higher interest rates slow orders")!, /interest rates/);
  assert.ok(RATE_MACRO.test("FOMC rate decision") && RATE_MACRO.test("CPI inflation report") && !RATE_MACRO.test("Jobs report (Employment Situation)"));
});

// ---------------------------------------------------------------- paywalled articles: the company's release

test("press release: the newsroom link by headline words and date; company names cleaned", () => {
  const html = `<a href="/about">About Cardinal Health and its many businesses</a>
    <a href="https://newsroom.cardinalhealth.com/2026-10-20-Cardinal-Health-certified-as-a-Great-Place-to-Work-R-across-six-regions">Cardinal Health certified as a Great Place to Work across six regions</a>
    <a href="https://newsroom.cardinalhealth.com/2026-10-16-Cardinal-Health-and-Eli-Lilly-launch-study">Cardinal Health and Eli Lilly launch study to improve IBD care</a>`;
  const pick = pickReleaseLink(html, "https://newsroom.cardinalhealth.com/", { headline: "Cardinal Health Certified As A Great Place To Work", company: "Cardinal Health", day: "2026-10-20", ownSite: true });
  assert.match(pick!.url, /2026-10-20-Cardinal-Health-certified/);
  assert.equal(pickReleaseLink(html, "https://newsroom.cardinalhealth.com/", { headline: "Cardinal Health Launches Second Buyback", company: "Cardinal Health", day: "2026-12-06", ownSite: true }), null);
  // A wire's page needs the company's name in the link.
  assert.equal(pickReleaseLink(`<a href="https://wire.example/a">Great Place to Work certification across six regions announced</a>`, "https://wire.example/", { headline: "Cardinal Health Certified As A Great Place To Work", company: "Cardinal Health", day: "2026-10-20", ownSite: false }), null);
  assert.equal(plainCompany("CARDINAL HEALTH INC"), "Cardinal Health");
  assert.equal(plainCompany("Brighthouse Financial, Inc."), "Brighthouse Financial");
  assert.equal(newsroomPages("https://www.cardinalhealth.com")[0], "https://newsroom.cardinalhealth.com/");
});

// ---------------------------------------------------------------- automatic processing

const cand = (over: Partial<AutoCandidate>): AutoCandidate => ({ storyId: "news:1", headline: "h", impact: "mid", earliestAt: "2026-12-07T12:00:00Z", classifiedAt: "2026-12-07T12:05:00Z", ...over });

test("auto: high impact only, after the cutover, never older than a day, newest first", () => {
  const hi = (over: Partial<AutoCandidate>) => cand({ impact: "high", ...over });
  const plan = planAuto(
    [
      hi({ storyId: "news:old-cutover", earliestAt: "2026-12-07T08:00:00Z" }),
      hi({ storyId: "news:reclassified", classifiedAt: "2026-12-07T08:30:00Z" }),
      hi({ storyId: "news:new", earliestAt: "2026-12-07T14:00:00Z" }),
      cand({ storyId: "news:mid", earliestAt: "2026-12-08T12:00:00Z", classifiedAt: "2026-12-08T12:05:00Z" }),
      hi({ storyId: "news:old", earliestAt: "2026-12-07T10:00:00Z" }),
      hi({ storyId: "news:stale", earliestAt: "2026-12-07T09:30:00Z", classifiedAt: "2026-12-08T12:00:00Z" }),
    ],
    { from: "2026-12-07T09:00:00Z", nowMs: Date.parse("2026-12-08T13:00:00Z"), perRun: 2 },
  );
  assert.deepEqual(plan.notAuto.map((c) => c.storyId), ["news:mid"]);
  assert.deepEqual(plan.beforeCutover.map((c) => c.storyId), ["news:old-cutover", "news:reclassified"]);
  assert.deepEqual(plan.tooOld.map((c) => c.storyId), ["news:old", "news:stale"]);
  assert.deepEqual(plan.queue.map((c) => c.storyId), ["news:new"]);
  const p2 = planAuto([hi({ storyId: "a" }), hi({ storyId: "b", earliestAt: "2026-12-07T11:00:00Z" }), hi({ storyId: "c", earliestAt: "2026-12-07T13:00:00Z" })], { from: "2026-12-07T09:00:00Z", nowMs: Date.parse("2026-12-07T14:00:00Z"), perRun: 2 });
  assert.deepEqual(p2.queue.map((c) => c.storyId), ["c", "a"]);
  assert.deepEqual(p2.overRun.map((c) => c.storyId), ["b"]);
});

test("auto: held stories never take a place in the run, so the newer ones behind them are reached; mid ones never run", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "news-process-auto-"));
  const store = new FileProcessStore(dir);
  const nowMs = Date.parse("2026-12-09T18:00:00Z");
  const highs = Array.from({ length: 5 }, (_, i) => cand({ storyId: `news:${10 + i}`, impact: "high", earliestAt: `2026-12-09T1${3 + i}:00:00Z`, classifiedAt: `2026-12-09T1${3 + i}:05:00Z` }));
  const later = Array.from({ length: 3 }, (_, i) => cand({ storyId: `news:${20 + i}`, impact: "high", earliestAt: `2026-12-09T1${i}:30:00Z`, classifiedAt: `2026-12-09T1${i}:35:00Z` }));
  const mids = [cand({ storyId: "news:30", earliestAt: "2026-12-09T17:00:00Z", classifiedAt: "2026-12-09T17:05:00Z" })];
  for (const h of highs) await store.claim({ storyId: h.storyId, sourceKey: `news_items:${h.storyId.slice(5)}`, userId: null, model: "m", promptVersion: "v", trigger: "auto" });
  // resolveKeys falls back to the story id when no source row is found.
  const pool = { query: async () => ({ rows: [] }) } as unknown as import("pg").Pool;
  const ran: string[] = [];
  const summary = await runAuto(
    { pool, store, now: () => nowMs, process: async (id) => (ran.push(id.slice(0, id.lastIndexOf("#"))), "skipped") },
    { from: "2026-12-07T09:00:00Z", cap: 40, perRun: 2, concurrency: 1, candidates: [...highs, ...later, ...mids] },
  );
  assert.equal(summary.alreadyHeld, 5);
  assert.deepEqual(ran, ["news:22", "news:21"]);
  assert.equal(summary.leftForNextRun, 1);
});

test("auto: the cap keeps a reserve for every story in flight", () => {
  assert.equal(capAllows(9, 0, 10, 0.25), true);
  assert.equal(capAllows(9.6, 1, 10, 0.25), false);
  assert.equal(capAllows(0, 0, 0, 0.25), false);
});

test("dev store: the reset sets a story aside (kept), so it can be processed again; spend by trigger", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "news-process-reset-"));
  const store = new FileProcessStore(dir);
  const { row } = await store.claim({ storyId: "news:7", sourceKey: "news_items:7", userId: null, model: "m", promptVersion: "v", trigger: "auto" });
  await store.start(row.id);
  await store.fail(row.id, "boom", { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.5 }, {});
  assert.equal(await store.spentLast24h("auto"), 0.5);
  assert.equal(await store.spentLast24h("manual"), 0);
  assert.equal((await store.find("news:7", "news_items:7"))?.trigger, "auto");
  assert.equal(resetFileStory(dir, "news:7"), true);
  assert.equal(await store.find("news:7", "news_items:7"), null);
  assert.ok(fs.readdirSync(dir).some((f) => /^news_7\.reset-.*\.json$/.test(f)));
  assert.equal(resetFileStory(dir, "news:7"), false);
});

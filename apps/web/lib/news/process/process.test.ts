// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/process.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CLAIM_RULE_VERSION, buildClaims, claimSupport } from "./claims.ts";
import { historyLabel, linksAsOf, measureLinkHistory, type PastEvent, type PitEdge } from "./links.ts";
import { moveSince, referenceSession } from "./market.ts";
import { checkAnswer } from "./prompt.ts";
import { CLAIM_SQL, FileProcessStore, PgProcessStore } from "./store.ts";
import { MIN_LINK_EVENTS, cleanCopy, copyProblems, resultProblems, type AffectedCompany, type ProcessResult } from "./types.ts";
import { askAnalyst, checkFact, quoteFound, sourceEntry, type Analyst } from "./run.ts";
import { nyseSessions } from "../../../../../packages/engine/src/study/abnormal.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "news-process-"));
const claimInput = (storyId = "news:1", sourceKey = "news_items:1") => ({ storyId, sourceKey, userId: null, model: "m", promptVersion: "v" });

// ---------------------------------------------------------------- the claim lock

test("file store: concurrent claims of one story create exactly one attempt", async () => {
  const store = new FileProcessStore(tmp());
  const results = await Promise.all(Array.from({ length: 8 }, () => store.claim(claimInput())));
  assert.equal(results.filter((r) => r.created).length, 1);
  assert.equal(new Set(results.map((r) => r.row.id)).size, 1);
  // A click on another row of the same story finds the same attempt.
  const again = await store.claim(claimInput("news:1", "news_items:2"));
  assert.equal(again.created, false);
  assert.equal(again.row.id, results[0]!.row.id);
});

test("file store: only one worker starts an attempt; a failed attempt is kept and a retry is a new row", async () => {
  const store = new FileProcessStore(tmp());
  const { row } = await store.claim(claimInput());
  const [a, b] = await Promise.all([store.start(row.id), store.start(row.id)]);
  assert.equal([a, b].filter(Boolean).length, 1);
  await store.fail(row.id, "boom", null, {});
  const failed = await store.find("news:1", "news_items:1");
  assert.equal(failed?.status, "failed");
  const retry = await store.claim(claimInput());
  assert.equal(retry.created, true);
  assert.equal(retry.row.attempt, 2);
  const live = await store.find("news:1", "news_items:1");
  assert.equal(live?.id, retry.row.id);
});

test("file store: a done attempt never changes", async () => {
  const store = new FileProcessStore(tmp());
  const { row } = await store.claim(claimInput());
  await store.start(row.id);
  const result = validResult();
  const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.1 };
  await store.finish(row.id, { result, usage, timings: {}, claims: [] });
  await assert.rejects(store.finish(row.id, { result: { ...result, summary: "other" }, usage, timings: {}, claims: [] }));
  await store.fail(row.id, "late failure", null, {});
  assert.equal(await store.start(row.id), null);
  const after = await store.find("news:1", "news_items:1");
  assert.equal(after?.status, "done");
  assert.equal(after?.result?.summary, result.summary);
  // Clicking again returns the stored result, not a new run.
  const click = await store.claim(claimInput());
  assert.equal(click.created, false);
  assert.equal(click.row.status, "done");
});

test("pg store: the claim is one insert ... on conflict do nothing, and a lost race returns the winner", async () => {
  assert.match(CLAIM_SQL, /on conflict do nothing/);
  const winner = { id: "7", story_id: "news:1", source_key: "news_items:1", attempt: 1, status: "running", result: null, error: null, cost_usd: 0, created_at: new Date(), started_at: new Date(), finished_at: null };
  const sqls: string[] = [];
  const pool = {
    async query(sql: string) {
      sqls.push(sql);
      if (/^insert into public\.news_processing/.test(sql.trim())) return { rows: [] };
      return { rows: [winner] };
    },
  };
  const store = new PgProcessStore(pool as never);
  const out = await store.claim(claimInput());
  assert.equal(out.created, false);
  assert.equal(out.row.id, "7");
  assert.equal(out.row.status, "running");
  assert.equal(sqls.length, 2);
});

test("migration: one live attempt per story, guarded transitions, no deletes", () => {
  const sql = fs.readFileSync(path.resolve(import.meta.dirname, "../../../supabase/migrations/20261209_news_processing.sql"), "utf8");
  assert.match(sql, /create unique index if not exists news_processing_live_story_idx on public\.news_processing \(story_id\) where status <> 'failed'/);
  assert.match(sql, /old\.status = 'pending' and new\.status in \('running', 'failed'\)/);
  assert.match(sql, /old\.status = 'running' and new\.status in \('done', 'failed'\)/);
  assert.doesNotMatch(sql, /old\.status = 'done' and/);
  for (const t of ["news_processing", "news_claims", "news_claim_outcomes"]) {
    assert.match(sql, new RegExp(`create trigger ${t}_no_delete before delete on public\\.${t}`));
    assert.match(sql, new RegExp(`create trigger ${t}_no_truncate before truncate on public\\.${t}`));
  }
  assert.match(sql, /create trigger news_claims_no_update before update on public\.news_claims/);
  assert.match(sql, /create trigger news_claim_outcomes_no_update before update on public\.news_claim_outcomes/);
  const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../../packages/engine/scripts/migrate.ts"), "utf8");
  assert.match(registry, /"20261209_news_processing\.sql"/);
});

// ---------------------------------------------------------------- measured links

const edges: PitEdge[] = [
  { from: "MRVL", to: "NVDA", category: "competitor", tier: "marginal", firstSeen: { filedAt: "2021-02-26" }, endedAt: null, basis: "history" },
  { from: "FTNT", to: "MRVL", category: "supplier", tier: "critical", firstSeen: { filedAt: "2026-02-25" }, endedAt: null, basis: "source" },
  { from: "MRVL", to: "OLD", category: "customer", tier: "important", firstSeen: { filedAt: "2018-01-01" }, endedAt: "2020-01-01", basis: "history" },
  { from: "MRVL", to: "LATE", category: "partner", tier: "important", firstSeen: { filedAt: "2027-01-01" }, endedAt: null, basis: "history" },
];

test("graph links are point in time, both directions", () => {
  const links = linksAsOf(edges, "MRVL", "2026-12-01");
  assert.deepEqual(
    links.map((l) => [l.ticker, l.relation]).sort(),
    [
      ["FTNT", "customer"],
      ["NVDA", "competitor"],
    ],
  );
  assert.deepEqual(
    linksAsOf(edges, "MRVL", "2019-06-01").map((l) => l.ticker),
    ["OLD"],
  );
});

/** n events on consecutive sessions from 2024-01-02, the primary moving +-, the linked stock moving `linked(i)`. */
function series(n: number, primarySign: (i: number) => number, linked: (i: number) => number) {
  const sessions = nyseSessions("2023-12-20", "2025-12-31");
  const stock = new Map<string, number>();
  const etf = new Map<string, number>();
  const events: PastEvent[] = [];
  let price = 100;
  for (const d of sessions) {
    stock.set(d, price);
    etf.set(d, 100);
  }
  for (let i = 0; i < n; i++) {
    // An event every 20 sessions: day 0 at index 10 + 20i; the move lands between the close before and d1.
    const at = 10 + 20 * i;
    const before = sessions[at - 1]!;
    const d1 = sessions[at + 1]!;
    stock.set(before, 100);
    stock.set(d1, 100 * (1 + linked(i)));
    events.push({ eventDate: sessions[at]!, filedDate: sessions[at - 1]!, primaryAbnormal: 0.05 * primarySign(i) });
  }
  return { sessions, stock, etf, events };
}

test("measured history: hit rate of the role's implied sign, n counted from first_seen on", () => {
  const s = series(14, (i) => (i % 2 ? -1 : 1), (i) => (i < 11 ? (i % 2 ? -0.03 : 0.03) : i % 2 ? 0.03 : -0.03));
  const supplier = measureLinkHistory({ events: s.events, link: { firstSeen: "2000-01-01", endedAt: null }, role: "supplier", eventKinds: ["earnings"], stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(supplier.status, "measured");
  assert.equal(supplier.n, 14);
  assert.equal(supplier.hits, 11);
  assert.equal(historyLabel(supplier), "14 events, 79%");
  // A competitor is expected to move against the primary: the same prices are 3 hits.
  const competitor = measureLinkHistory({ events: s.events, link: { firstSeen: "2000-01-01", endedAt: null }, role: "competitor", eventKinds: ["earnings"], stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(competitor.hits, 3);
  assert.equal(competitor.impliedSign, "opposite");
  // Point in time: a link first stated after the 6th event counts only the later ones, too few to measure.
  const late = measureLinkHistory({ events: s.events, link: { firstSeen: s.events[6]!.filedDate, endedAt: null }, role: "supplier", eventKinds: ["earnings"], stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(late.n, 8);
  assert.equal(late.status, "unmeasured");
  assert.ok(late.n < MIN_LINK_EVENTS);
  assert.equal(historyLabel(late), "unmeasured");
  // No stored history for this event type.
  const none = measureLinkHistory({ events: s.events, link: { firstSeen: "2000-01-01", endedAt: null }, role: "supplier", eventKinds: null, stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(none.status, "unmeasured");
  assert.equal(none.n, 0);
});

// ---------------------------------------------------------------- market so far

test("market so far: reference close before the news, stock minus ETF", () => {
  // After the close on Mon 2026-11-30: that close. During Tue's session: Monday's close. Saturday: Friday's.
  assert.equal(referenceSession(Date.parse("2026-11-30T21:05:00Z")), "2026-11-30");
  assert.equal(referenceSession(Date.parse("2026-12-01T15:00:00Z")), "2026-11-30");
  assert.equal(referenceSession(Date.parse("2026-12-05T15:00:00Z")), "2026-12-04");
  const m = moveSince({ ticker: "MRVL", etf: "XLK", refDate: "2026-12-01", refClose: 100, etfRefClose: 200, price: 95, etfPrice: 202, priceTime: "2026-12-02T17:00:00Z", marketOpen: true });
  assert.equal(m.basis, "intraday");
  assert.ok(Math.abs(m.stockReturn! - -0.05) < 1e-12);
  assert.ok(Math.abs(m.etfReturn! - 0.01) < 1e-12);
  assert.ok(Math.abs(m.abnormalReturn! - -0.06) < 1e-12);
  const split = moveSince({ ticker: "X", etf: "XLK", refDate: "2026-12-01", refClose: 100, etfRefClose: 200, price: 26, etfPrice: 200, priceTime: null, marketOpen: false, splitFactor: 4 });
  assert.equal(split.basis, "close");
  assert.ok(Math.abs(split.stockReturn! - 0.04) < 1e-12);
  assert.equal(moveSince({ ticker: "X", etf: "XLK", refDate: "2026-12-01", refClose: 100, etfRefClose: null, price: 101, etfPrice: 200, priceTime: null, marketOpen: false }).status, "no_etf");
  assert.equal(moveSince({ ticker: "X", etf: "XLK", refDate: "2026-12-01", refClose: 100, etfRefClose: 1, price: 1, etfPrice: 1, priceTime: null, marketOpen: false, listingCut: true }).status, "listing_cut");
  assert.equal(moveSince({ ticker: "X", etf: "XLK", refDate: null, refClose: null, etfRefClose: 1, price: 1, etfPrice: 1, priceTime: null, marketOpen: false }).abnormalReturn, null);
});

// ---------------------------------------------------------------- claims

const company = (over: Partial<AffectedCompany>): AffectedCompany => ({
  ticker: "LITE",
  name: null,
  link: "graph",
  role: "supplier",
  direction: "negative",
  channel: "demand",
  reason: "Demand falls.",
  graph: null,
  history: null,
  evidence: null,
  ...over,
});
const measured = { status: "measured" as const, n: 43, hits: 26, hitRate: 26 / 43, meanAligned: 0.01, impliedSign: "same" as const, eventKinds: ["earnings"], firstSeen: "2020-01-01" };

test("claims-v2: a claim needs n >= 10 and a Wilson 95% lower bound above 0.5 in the claimed direction; the rest are hypotheses; unclear gives neither", () => {
  // LITE is MRVL's supplier: it moves with MRVL. 30 of 43 past events went the implied way (Wilson low ~0.55).
  const strong = { ...measured, hits: 30, hitRate: 30 / 43 };
  const claims = buildClaims(
    [
      company({ ticker: "MRVL", link: "primary", role: "primary", direction: "positive" }),
      company({ ticker: "LITE", direction: "positive", history: strong }),
      company({ ticker: "ALAB", history: { ...measured, status: "unmeasured", n: 3, hits: 1, hitRate: 1 / 3 } }),
      company({ ticker: "AAOI", link: "candidate", role: "other" }),
      company({ ticker: "COHR", direction: "unclear", history: measured }),
    ],
    "2026-12-02T15:00:00Z",
    () => "XLK",
  );
  assert.deepEqual(
    claims.map((c) => [c.ticker, c.kind]),
    [
      ["MRVL", "hypothesis"],
      ["LITE", "claim"],
      ["ALAB", "hypothesis"],
      ["AAOI", "hypothesis"],
    ],
  );
  assert.equal(claims[1]!.statement, "LITE, positive vs its sector (XLK) over the next 5 sessions");
  assert.deepEqual([claims[1]!.linkN, claims[1]!.linkHits], [43, 30]);
  assert.equal(claims[1]!.linkMethod, `${CLAIM_RULE_VERSION}; historical_events pit v1`);
});

test("claims-v2: a measured link whose record goes against the direction stays a hypothesis (CDNS vs SNPS, 13 of 39)", () => {
  // CDNS is SNPS's competitor: implied opposite. 13 of 39 past events moved opposite to SNPS.
  const cdns = { ...measured, n: 39, hits: 13, hitRate: 13 / 39, impliedSign: "opposite" as const };
  const primary = company({ ticker: "SNPS", link: "primary", role: "primary", direction: "positive" });
  const against = buildClaims([primary, company({ ticker: "CDNS", role: "competitor", direction: "negative", history: cdns })], "2026-12-02T15:00:00Z", () => "XLK");
  assert.equal(against[1]!.kind, "hypothesis");
  assert.match(against[1]!.statement, /13 of 39 in this direction\) does not support this direction/);
  // The same record read the other way: CDNS positive with SNPS positive is 26 of 39 (Wilson low ~0.51 > 0.5).
  const along = buildClaims([primary, company({ ticker: "CDNS", role: "competitor", direction: "positive", history: cdns })], "2026-12-02T15:00:00Z", () => "XLK");
  assert.equal(along[1]!.kind, "claim");
  assert.equal(along[1]!.linkHits, 26);
  // No clear primary direction: the past-events record cannot back a claim.
  const noPrimary = buildClaims([company({ ticker: "CDNS", role: "competitor", direction: "positive", history: cdns })], "2026-12-02T15:00:00Z", () => "XLK");
  assert.equal(noPrimary[0]!.kind, "hypothesis");
  // n >= 10 alone is not enough: 6 of 10 has a Wilson low of ~0.31.
  const s = claimSupport(company({ direction: "positive", history: { ...measured, n: 10, hits: 6, hitRate: 0.6 } }), "positive");
  assert.equal(s[0]!.supports, false);
});

test("claims-v2: the scored record (news_link_stats) backs a claim on its own", () => {
  const scored = (n: number, hits: number) => ({ linkId: "MRVL>LITE:supplier", status: (n >= 10 ? "measured" : "unmeasured") as "measured" | "unmeasured", n, hits, hitRate: hits / n, wilsonLower: null, meanAbnormal: 0.01, meanAligned: 0.01, asOf: "2026-12-02T00:00:00Z" });
  const c = buildClaims([company({ direction: "negative", scored: scored(20, 16) })], "2026-12-02T15:00:00Z", () => "XLK");
  assert.equal(c[0]!.kind, "claim");
  assert.equal(c[0]!.linkMethod, `${CLAIM_RULE_VERSION}; news_link_stats v1`);
  assert.equal(buildClaims([company({ direction: "negative", scored: scored(9, 9) })], "2026-12-02T15:00:00Z", () => "XLK")[0]!.kind, "hypothesis");
  assert.equal(buildClaims([company({ direction: "negative", scored: scored(20, 12) })], "2026-12-02T15:00:00Z", () => "XLK")[0]!.kind, "hypothesis");
  // A related (non-graph) company never makes a claim, whatever its record.
  assert.equal(buildClaims([company({ link: "related", role: "peer", direction: "negative", scored: scored(40, 40) })], "2026-12-02T15:00:00Z", () => "XLK")[0]!.kind, "hypothesis");
});

// ---------------------------------------------------------------- checks and the result schema

test("facts are checked against their source text with the citation verifier", () => {
  const text = "Marvell reported net revenue of $3.155 billion for the third quarter, up 52% year over year.\n\nNon-GAAP diluted EPS was $1.11.";
  const entry = sourceEntry("s1", "8-K", text);
  assert.equal(checkFact({ label: "Q3 revenue", value: "$3.155 billion", source: "s1", quote: "net revenue of $3.155 billion for the third quarter" }, entry, text).status, "verified");
  assert.equal(checkFact({ label: "Q3 revenue", value: "$3.5 billion", source: "s1", quote: "net revenue of $3.5 billion" }, entry, text).status, "number_not_found");
  assert.equal(checkFact({ label: "EPS", value: "$1.11", source: "s1", quote: "EPS came to $1.11 a share" }, entry, text).status, "quote_not_found");
  assert.ok(quoteFound("Non-GAAP diluted EPS was $1.11", text));
  assert.ok(!quoteFound("EPS", text));
});

// The production failure (CAPN 8-K, process-v1.1): facts[2] was a named approval, not a number, and the whole run failed
// with "facts[2].value has no number". A text fact is kept and checked by its quote only.
test("CAPN 8-K: a non-numeric key fact (a named approval, a counterparty) does not fail the answer", async () => {
  const text =
    "On December 4, 2026, the Company entered into a License Agreement with Northwind Pharma AG. Under the agreement the Company will receive an upfront payment of $25.0 million. " +
    "The U.S. Food and Drug Administration granted Breakthrough Therapy designation to CAP-104 for the treatment of Duchenne muscular dystrophy.";
  const answer = {
    event_type: "fda_or_clinical",
    summary: "The company licensed CAP-104 to Northwind Pharma and received FDA Breakthrough Therapy designation.",
    what_is_new: "A license deal with an upfront payment and a new FDA designation.",
    surprise_line: "No expectation to compare with.",
    facts: [
      { kind: "number", label: "Upfront payment", value: "$25.0 million", source: "s1", quote: "the Company will receive an upfront payment of $25.0 million" },
      { kind: "text", label: "Licensing counterparty", value: "Northwind Pharma AG", source: "s1", quote: "entered into a License Agreement with Northwind Pharma AG" },
      // Marked number by mistake, as in production: kept as a text fact.
      { kind: "number", label: "FDA designation", value: "Breakthrough Therapy designation", source: "s1", quote: "The U.S. Food and Drug Administration granted Breakthrough Therapy designation to CAP-104" },
      { kind: "text", label: "Made-up approval", value: "full approval", source: "s1", quote: "The FDA granted full approval to CAP-104" },
    ],
    surprise: { verdict: "no_expectation", versus_consensus: "No consensus available.", versus_guidance: "No prior guidance available." },
    affected: [{ ticker: "CAPN", link_type: "primary", role: "primary", direction: "positive", channel: "capital", reason: "An upfront payment funds the program.", evidence_source: "", evidence_quote: "" }],
    watch_notes: [],
  };
  const c = checkAnswer(answer, new Set(["s1"]));
  assert.deepEqual(c.errors, []);
  assert.deepEqual(c.value?.facts.map((f) => f.kind), ["number", "text", "text", "text"]);

  // Through the analyst loop: one call, no retry, no failure.
  let calls = 0;
  const analyst: Analyst = async () => {
    calls++;
    return { json: answer, stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 } };
  };
  const asked = await askAnalyst(analyst, "story", new Set(["s1"]));
  assert.equal(calls, 1);
  assert.equal(asked.answer.facts.length, 4);

  // Checks: the number through the citation verifier, text facts by their quote only.
  const entry = sourceEntry("s1", "8-K", text);
  const checked = asked.answer.facts.map((f) => checkFact(f, entry, text));
  assert.deepEqual(checked.map((f) => [f.kind, f.status]), [["number", "verified"], ["text", "verified"], ["text", "verified"], ["text", "quote_not_found"]]);
  // A quote that is in the text but does not contain the value is not verified.
  assert.equal(checkFact({ kind: "text", label: "Counterparty", value: "Contoso Ltd", source: "s1", quote: "entered into a License Agreement with Northwind Pharma AG" }, entry, text).status, "quote_not_found");
  const r = validResult();
  r.facts = checked;
  assert.deepEqual(resultProblems(r), []);
});

test("model answers: unknown sources and copy rules are caught", () => {
  const base = {
    event_type: "earnings_result",
    summary: "Marvell reported record revenue.",
    what_is_new: "Record revenue.",
    surprise_line: "No expectation to compare with.",
    facts: [{ label: "Revenue", value: "$3.155 billion", source: "s1", quote: "q" }],
    surprise: { verdict: "in_line", versus_consensus: "No consensus available.", versus_guidance: "No prior guidance available." },
    affected: [{ ticker: "mrvl", link_type: "primary", role: "primary", direction: "positive", channel: "demand", reason: "Results.", evidence_source: "", evidence_quote: "" }],
    watch_notes: [],
  };
  const ok = checkAnswer(base, new Set(["s1"]));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value?.affected[0]!.ticker, "MRVL");
  // One fact citing an unknown source is left out with a note; the answer stands.
  const bad = checkAnswer({ ...base, facts: [{ ...base.facts[0], source: "s9" }] }, new Set(["s1"]));
  assert.deepEqual(bad.errors, []);
  assert.equal(bad.value?.facts.length, 0);
  assert.match(bad.dropped.join(), /not a source id/);
  // The core structure still fails.
  assert.match(checkAnswer({ ...base, facts: "none" }, new Set(["s1"])).errors.join(), /facts must be an array/);
  assert.match(checkAnswer({ ...base, affected: [{ ...base.affected[0], ticker: "not a ticker" }] }, new Set(["s1"])).errors.join(), /not a ticker/);
  assert.match(checkAnswer({ ...base, summary: "Revenue rose — a record." }, new Set(["s1"])).copy.join(), /em dash/);
  assert.equal(cleanCopy("Revenue rose — a record 🚀"), "Revenue rose, a record");
  assert.deepEqual(copyProblems("Plain text, no dashes."), []);
});

function validResult(): ProcessResult {
  return {
    v: 1,
    storyId: "news:1",
    processedAt: "2026-12-06T12:00:00Z",
    model: "claude-opus-5-5",
    promptVersion: "process-v1.0",
    story: { kind: "news", headline: "h", url: "https://x", publisher: "Yahoo", publishedAt: "2026-12-01T21:05:00Z", eventAt: "2026-12-01T21:05:00Z", primary: "MRVL", symbols: ["MRVL"] },
    eventType: "earnings_result",
    summary: "Marvell reported record revenue.",
    sources: [{ id: "s1", role: "primary", kind: "article", title: "t", url: "https://x", publishedAt: null, status: "full_text", chars: 10, truncated: false }],
    facts: [{ label: "Revenue", value: "$3.155 billion", source: "s1", quote: "q", status: "verified" }],
    expectations: { consensus: null, consensusNote: "No consensus available.", priorGuidance: null, priorGuidanceNote: "none" },
    surprise: { verdict: "no_expectation", versusConsensus: "No consensus available.", versusGuidance: "No prior guidance available.", unverifiedNumbers: [] },
    affected: [company({ ticker: "MRVL", link: "primary", role: "primary" }), company({ history: measured })],
    market: { asOf: "2026-12-04T21:00:00Z", note: "n", moves: [moveSince({ ticker: "MRVL", etf: "XLK", refDate: "2026-12-01", refClose: 100, etfRefClose: 100, price: 99, etfPrice: 100, priceTime: null, marketOpen: false })] },
    claims: buildClaims([company({ history: measured })], "2026-12-06T12:00:00Z", () => "XLK"),
    watch: { catalysts: [], notes: [], note: "n" },
    method: { facts: "f", links: "l", market: "m", claims: "c" },
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.1 },
    timingsMs: {},
    warnings: [],
  };
}

test("result schema: a built result passes; broken ones are named", () => {
  assert.deepEqual(resultProblems(validResult()), []);
  const r = validResult();
  assert.match(resultProblems({ ...r, summary: "Record — revenue." }).join(), /em dash/);
  assert.match(resultProblems({ ...r, affected: [company({ history: { ...measured, n: 4 } })] }).join(), /measured with fewer than/);
  assert.match(resultProblems({ ...r, claims: [{ ...r.claims[0]!, kind: "claim", linkN: 3 }] }).join(), /claim without a measured link/);
  assert.match(resultProblems({ ...r, eventType: "nope" }).join(), /eventType/);
  assert.match(resultProblems(null).join(), /not an object/);
});

// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/process.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CLAIM_RULE_VERSION, buildClaims, isStated, recordOf, withRuleDirections } from "./claims.ts";
import { historyLabel, learnedSign, linksAsOf, measureLinkHistory, type PastEvent, type PitEdge } from "./links.ts";
import { moveSince, referenceSession } from "./market.ts";
import { checkAnswer } from "./prompt.ts";
import { CLAIM_SQL, FIND_SQL, FileProcessStore, PgProcessStore, REPROCESS_SQL } from "./store.ts";
import { FIRST_FINISHED, NEWEST_DONE } from "./current.ts";
import { SAME_EVENT_SQL } from "./dedupe.ts";
import { MIN_LINK_EVENTS, cleanCopy, copyProblems, resultProblems, type AffectedCompany, type ProcessResult } from "./types.ts";
import { askAnalyst, checkFact, quoteFound, sourceEntry, tableScale, type Analyst } from "./run.ts";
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

// ---------------------------------------------------------------- reprocess (admin only, migration 20261223)

test("migration 20261223: a reprocess attempt is left out of the live index, one live reprocess per superseded attempt, supersedes never changes", () => {
  const sql = fs.readFileSync(path.resolve(import.meta.dirname, "../../../supabase/migrations/20261223_news_process_reprocess.sql"), "utf8");
  const code = sql.replace(/^--.*$/gm, "");
  assert.match(code, /add column if not exists supersedes bigint references public\.news_processing \(id\)/);
  assert.match(code, /create unique index news_processing_live_story_idx on public\.news_processing \(story_id\) where status <> 'failed' and supersedes is null/);
  assert.match(code, /create unique index if not exists news_processing_supersedes_live_idx on public\.news_processing \(supersedes\) where status <> 'failed' and supersedes is not null/);
  assert.match(code, /new\.supersedes is distinct from old\.supersedes/);
  assert.match(code, /old\.status = 'running' and new\.status in \('done', 'failed'\)/);
  assert.doesNotMatch(code, /old\.status = 'done' and/);
  // Additive: no row is rewritten or removed.
  assert.doesNotMatch(code, /\b(update|delete from|truncate|drop table|drop column)\b/i);
  const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../../packages/engine/scripts/migrate.ts"), "utf8");
  assert.match(registry, /"20261223_news_process_reprocess\.sql"/);
});

test("pg store: a reprocess supersedes the story's newest done attempt as a manual admin attempt, and the normal claim never does", async () => {
  assert.match(REPROCESS_SQL, /on conflict do nothing/);
  assert.match(REPROCESS_SQL, /where story_id = \$1 and status = 'done' order by attempt desc limit 1/);
  assert.match(REPROCESS_SQL, /null, \$2, \$3, 'manual', cur\.id/);
  assert.match(REPROCESS_SQL, /max\(attempt\) \+ 1/);
  assert.doesNotMatch(CLAIM_SQL, /supersedes/);
  const fresh = { id: "9", story_id: "news:1", source_key: "news_items:1", attempt: 2, status: "pending", trigger: "manual", result: null, error: null, cost_usd: 0, created_at: new Date(), started_at: null, finished_at: null };
  const calls: { sql: string; params: unknown[] }[] = [];
  let answer: unknown[] = [fresh];
  const pool = {
    async query(sql: string, params: unknown[]) {
      calls.push({ sql, params });
      return { rows: answer };
    },
  };
  const store = new PgProcessStore(pool as never);
  const row = await store.reprocess({ storyId: "news:1", model: "m", promptVersion: "v" });
  assert.equal(row?.id, "9");
  assert.equal(row?.attempt, 2);
  assert.equal(row?.trigger, "manual");
  assert.deepEqual(calls[0]!.params, ["news:1", "m", "v"]);
  assert.equal(calls[0]!.sql, REPROCESS_SQL);
  // Nothing to supersede, or a reprocess of the story is already live: no row.
  answer = [];
  assert.equal(await store.reprocess({ storyId: "news:1", model: "m", promptVersion: "v" }), null);
});

test("readers take the newest done attempt of each story; a reprocess keeps the story's first time in windows", () => {
  assert.equal(
    NEWEST_DONE("p"),
    "not exists (select 1 from public.news_processing newer where newer.story_id = p.story_id and newer.status = 'done' and newer.attempt > p.attempt)",
  );
  assert.match(FIRST_FINISHED("p"), /min\(earliest\.finished_at\) .* earliest\.status = 'done'\), p\.finished_at\)$/);
  assert.match(FIND_SQL, /order by \(status <> 'failed'\) desc, attempt desc/);
  assert.ok(SAME_EVENT_SQL.includes(NEWEST_DONE("p")));
  const src = (rel: string) => fs.readFileSync(path.resolve(import.meta.dirname, rel), "utf8");
  for (const rel of ["../../today/brief-server.ts", "../../today/portfolio-summary-server.ts", "../../first-look/server.ts"]) {
    const s = src(rel);
    assert.match(s, /where p\.status = 'done' and \$\{NEWEST_DONE\("p"\)\} and \$\{FIRST_FINISHED\("p"\)\} between \$1 and \$2/, rel);
    assert.match(s, /select p\.story_id, \$\{FIRST_FINISHED\("p"\)\} as finished_at,/, rel);
  }
  assert.match(src("./store.ts"), /where n\.status = 'done' and \$\{NEWEST_DONE\("n"\)\}`;/);
  assert.match(src("../../../../../packages/engine/src/cli/news-score.ts"), /join public\.news_processing n on n\.id = c\.processing_id\n {3}where \$\{NEWEST_DONE\("n"\)\}`;/);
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

test("measured history (claims-v3): same-direction share and the learned sign, n counted from first_seen on; no role in it", () => {
  // 11 of the first 11 events move with the primary, the last 3 against it: 11 of 14 the same way.
  const s = series(14, (i) => (i % 2 ? -1 : 1), (i) => (i < 11 ? (i % 2 ? -0.03 : 0.03) : i % 2 ? 0.03 : -0.03));
  const h = measureLinkHistory({ events: s.events, link: { firstSeen: "2000-01-01", endedAt: null }, eventKinds: ["earnings"], stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(h.status, "measured");
  assert.equal(h.basis, "same_direction");
  assert.equal(h.n, 14);
  assert.equal(h.hits, 11);
  assert.equal(historyLabel(h), "14 events, 79% same direction");
  // Wilson 95% low of 11 of 14 is ~0.52 > 0.5: the link moves with the primary.
  assert.equal(h.sign, "same");
  assert.ok(h.wilsonLower! > 0.5 && h.wilsonLower! < 0.53);
  // The mirror image (3 of 14 the same way) learns "opposite" from its own record.
  const m = series(14, (i) => (i % 2 ? -1 : 1), (i) => (i < 11 ? (i % 2 ? 0.03 : -0.03) : i % 2 ? -0.03 : 0.03));
  const mirror = measureLinkHistory({ events: m.events, link: { firstSeen: "2000-01-01", endedAt: null }, eventKinds: ["earnings"], stock: m.stock, etf: m.etf, sessions: m.sessions });
  assert.equal(mirror.hits, 3);
  assert.equal(mirror.sign, "opposite");
  // Point in time: a link first stated after the 6th event counts only the later ones, too few to measure or to learn a sign.
  const late = measureLinkHistory({ events: s.events, link: { firstSeen: s.events[6]!.filedDate, endedAt: null }, eventKinds: ["earnings"], stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(late.n, 8);
  assert.equal(late.status, "unmeasured");
  assert.equal(late.sign, null);
  assert.ok(late.n < MIN_LINK_EVENTS);
  assert.equal(historyLabel(late), "unmeasured");
  // No stored history for this event type.
  const none = measureLinkHistory({ events: s.events, link: { firstSeen: "2000-01-01", endedAt: null }, eventKinds: null, stock: s.stock, etf: s.etf, sessions: s.sessions });
  assert.equal(none.status, "unmeasured");
  assert.equal(none.n, 0);
});

test("learnedSign: Wilson 95% lower bound above 0.5 and n >= 10, either side; otherwise no sign", () => {
  assert.deepEqual(learnedSign(39, 26).sign, "same"); // SNPS > CDNS: 26 of 39 with SNPS, low ~0.51
  assert.deepEqual(learnedSign(39, 13).sign, "opposite"); // the mirror image
  assert.equal(learnedSign(39, 25).sign, null); // 25 of 39: low ~0.48
  assert.equal(learnedSign(10, 6).sign, null); // 6 of 10: low ~0.31
  assert.equal(learnedSign(9, 9).sign, null); // under 10 events, however one-sided
  assert.equal(learnedSign(10, 9).sign, "same"); // 9 of 10: low ~0.60
  assert.equal(learnedSign(0, 0).sign, null);
  assert.equal(learnedSign(0, 0).wilsonLower, null);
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
const measured = (n: number, same: number) => ({ status: (n >= MIN_LINK_EVENTS ? "measured" : "unmeasured") as "measured" | "unmeasured", basis: "same_direction" as const, n, hits: same, hitRate: same / n, meanAligned: 0.01, eventKinds: ["earnings"], firstSeen: "2020-01-01" });
const AT = "2026-12-02T15:00:00Z";
const directed = (list: AffectedCompany[]) => buildClaims(withRuleDirections(list), AT, () => "XLK");

test("claims-v3: a competitor is not assumed to move against the primary; SNPS > CDNS learns 'same' from 26 of 39 and makes a claim", () => {
  const snps = company({ ticker: "SNPS", link: "primary", role: "primary", direction: "positive" });
  // The model said negative (the old competitor-opposite intuition); the record says CDNS moves with SNPS.
  const cdns = company({ ticker: "CDNS", role: "competitor", direction: "negative", history: measured(39, 26) });
  const list = withRuleDirections([snps, cdns]);
  assert.equal(list[1]!.direction, "positive");
  assert.equal(list[1]!.modelDirection, "negative");
  assert.equal(list[1]!.directionBasis, "record");
  const claims = buildClaims(list, AT, () => "XLK");
  assert.deepEqual(claims.map((c) => [c.ticker, c.kind, c.direction]), [["SNPS", "hypothesis", "positive"], ["CDNS", "claim", "positive"]]);
  assert.deepEqual([claims[1]!.linkN, claims[1]!.linkHits], [39, 26]);
  assert.equal(claims[1]!.linkMethod, `${CLAIM_RULE_VERSION}; historical_events pit v1, learned sign`);
  assert.equal(claims[1]!.statement, "CDNS, positive vs its sector (XLK) over the next 5 sessions");
  // A supplier whose record says "opposite" moves against the primary, whatever its role suggests.
  const lite = directed([company({ ticker: "MRVL", link: "primary", role: "primary", direction: "negative" }), company({ ticker: "LITE", role: "supplier", direction: "negative", history: measured(40, 10) })]);
  assert.deepEqual([lite[1]!.kind, lite[1]!.direction], ["claim", "positive"]);
});

test("claims-v3: Wilson gating; without a supported sign the direction is unclear (no claim, no hypothesis)", () => {
  const primary = company({ ticker: "MRVL", link: "primary", role: "primary", direction: "positive" });
  const list = withRuleDirections([
    primary,
    company({ ticker: "A1", direction: "positive", history: measured(39, 25) }), // low ~0.48
    company({ ticker: "A2", direction: "positive", history: measured(10, 6) }), // low ~0.31
    company({ ticker: "A3", direction: "positive", history: measured(9, 9) }), // n under 10
    company({ ticker: "A4", direction: "positive", history: null }), // no record (e.g. an M&A story)
    company({ ticker: "A5", link: "related", role: "peer", direction: "positive", history: measured(30, 30) }), // a peer with a record: claim
    company({ ticker: "A6", link: "candidate", role: "other", direction: "positive" }), // a candidate, nothing stated
  ]);
  assert.deepEqual(list.map((x) => x.direction), ["positive", "unclear", "unclear", "unclear", "unclear", "positive", "unclear"]);
  const claims = buildClaims(list, AT, () => "XLK");
  assert.deepEqual(claims.map((c) => [c.ticker, c.kind]), [["MRVL", "hypothesis"], ["A5", "claim"]]);
  // No clear primary direction: a learned sign has nothing to apply to.
  const mixed = withRuleDirections([{ ...primary, direction: "mixed" }, company({ ticker: "CDNS", direction: "positive", history: measured(39, 26) })]);
  assert.equal(mixed[1]!.direction, "unclear");
  assert.deepEqual(buildClaims(mixed, AT, () => "XLK"), []);
  // Companies not run through the rule make nothing (conservative).
  assert.deepEqual(buildClaims([company({ ticker: "CDNS", direction: "positive", history: measured(39, 26) })], AT, () => "XLK"), []);
});

test("claims-v3: an effect stated in the story is a hypothesis ('stated in the story'), also against the record", () => {
  const primary = company({ ticker: "AVGO", link: "primary", role: "primary", direction: "positive" });
  const ev = { source: "s1", quote: "Acme lost the contract to Broadcom.", found: true };
  const stated = company({ ticker: "ACME", link: "candidate", role: "competitor", direction: "negative", evidence: ev, stated: true });
  const claims = directed([primary, stated]);
  assert.deepEqual(claims.map((c) => [c.ticker, c.kind, c.direction]), [["AVGO", "hypothesis", "positive"], ["ACME", "hypothesis", "negative"]]);
  assert.match(claims[1]!.statement, /hypothesis only: stated in the story\)$/);
  assert.equal(claims[1]!.linkMethod, `${CLAIM_RULE_VERSION}; stated in the story`);
  // Stated against a record that says "same": the story wins, as a hypothesis, and the record makes no claim.
  const against = directed([primary, { ...stated, link: "graph", history: measured(39, 26) }]);
  assert.deepEqual([against[1]!.kind, against[1]!.direction], ["hypothesis", "negative"]);
  assert.match(against[1]!.statement, /stated in the story; the link's record \(26 of 39 past events with the primary\) points the other way/);
  // Stated and the record agree: still a hypothesis (the statement decides; a claim needs the record alone).
  const agree = directed([primary, { ...stated, link: "graph", direction: "positive", history: measured(39, 26) }]);
  assert.equal(agree[1]!.kind, "hypothesis");
});

test("isStated: the model's flag counts only with a found quote that names the company and a clear direction", () => {
  const ev = { quote: "Acme lost the contract to Broadcom.", found: true };
  assert.equal(isStated({ flagged: true, direction: "negative", evidence: ev, namesCompany: true }), true);
  assert.equal(isStated({ flagged: false, direction: "negative", evidence: ev, namesCompany: true }), false);
  assert.equal(isStated({ flagged: true, direction: "negative", evidence: { ...ev, found: false }, namesCompany: true }), false);
  assert.equal(isStated({ flagged: true, direction: "negative", evidence: ev, namesCompany: false }), false);
  assert.equal(isStated({ flagged: true, direction: "mixed", evidence: ev, namesCompany: true }), false);
  assert.equal(isStated({ flagged: true, direction: "positive", evidence: null, namesCompany: true }), false);
});

test("claims-v3: results stored before it (role-implied hits) are read back as same-direction events", () => {
  // claims-v2 stored CDNS (competitor) as 13 role-implied hits of 39: 26 of 39 moved with SNPS.
  const old = { status: "measured" as const, n: 39, hits: 13, hitRate: 13 / 39, meanAligned: 0, impliedSign: "opposite" as const, eventKinds: ["earnings"], firstSeen: "2020-01-01" };
  const r = recordOf({ history: old });
  assert.deepEqual([r!.same, r!.sign], [26, "same"]);
  // The scored record no longer makes a claim on its own.
  const scored = { linkId: "MRVL>LITE:supplier", status: "measured" as const, n: 20, hits: 16, hitRate: 0.8, wilsonLower: 0.58, meanAbnormal: 0.01, meanAligned: 0.01, asOf: "2026-12-02T00:00:00Z" };
  assert.deepEqual(directed([company({ ticker: "MRVL", link: "primary", role: "primary", direction: "positive" }), company({ direction: "negative", scored })]).map((c) => c.ticker), ["MRVL"]);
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

test("an amount copied from a table gets the scale its heading declares (Toro Q4 net sales, news:144645361)", () => {
  const text = "SEGMENT RESULTS\n(Unaudited)\n(Dollars in millions)\nThree Months Ended\nNet sales $ 1,163.5 $ 1,170.2\nDiluted EPS $ 1.24 $ 1.06";
  const entry = sourceEntry("s1", "8-K", text);
  const sales = checkFact({ label: "Q4 net sales", value: "$ 1,163.5", source: "s1", quote: "Net sales $ 1,163.5 $ 1,170.2" }, entry, text);
  assert.equal(sales.value, "$1,163.5 million");
  assert.equal(sales.status, "verified");
  assert.match(sales.note ?? "", /in millions/);
  // Per-share figures and amounts that already carry a scale stay as written.
  assert.equal(checkFact({ label: "EPS", value: "$ 1.24", source: "s1", quote: "Diluted EPS $ 1.24 $ 1.06" }, entry, text).value, "$ 1.24");
  assert.deepEqual(tableScale("$1.2 billion", "revenue of $1.2 billion", text), { scale: null, ambiguous: false });
  // No declared scale: nothing added. Two scales: left unchecked.
  assert.deepEqual(tableScale("$ 1,163.5", "Net sales $ 1,163.5", "Net sales $ 1,163.5"), { scale: null, ambiguous: false });
  assert.deepEqual(tableScale("$ 1,163.5", "Net sales $ 1,163.5", "(in millions) ... (in thousands)"), { scale: null, ambiguous: true });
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
    affected: [company({ ticker: "MRVL", link: "primary", role: "primary" }), company({ history: measured(43, 30) })],
    market: { asOf: "2026-12-04T21:00:00Z", note: "n", moves: [moveSince({ ticker: "MRVL", etf: "XLK", refDate: "2026-12-01", refClose: 100, etfRefClose: 100, price: 99, etfPrice: 100, priceTime: null, marketOpen: false })] },
    claims: buildClaims(withRuleDirections([company({ ticker: "MRVL", link: "primary", role: "primary" }), company({ history: measured(43, 30) })]), "2026-12-06T12:00:00Z", () => "XLK"),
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
  assert.match(resultProblems({ ...r, affected: [company({ history: { ...measured(43, 30), n: 4 } })] }).join(), /measured with fewer than/);
  assert.match(resultProblems({ ...r, claims: [{ ...r.claims[0]!, kind: "claim", linkN: 3 }] }).join(), /claim without a measured link/);
  assert.match(resultProblems({ ...r, eventType: "nope" }).join(), /eventType/);
  assert.match(resultProblems(null).join(), /not an object/);
});

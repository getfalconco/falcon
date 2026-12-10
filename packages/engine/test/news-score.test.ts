import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GRACE_SESSIONS, anchorOf, correctTimes, isHit, scoreClaimWindow, windowOf, type ScoreInput } from "../src/news/claim-score.ts";
import { eventKeyOf, independent, linkIdOf, linkStats, pairKeyOf, promotionDecision, summarize, wilsonInterval, wilsonLower, type CandidateObservation } from "../src/news/link-learning.ts";
import { candidateFlagOf, issuerInfo, issuerRelation } from "../src/news/issuer.ts";
import { nyseSessions } from "../src/study/abnormal.ts";
import { wilson } from "../../backtest/src/stats.ts";
import type { DayBar } from "../src/news/store.ts";

// ---------------------------------------------------------------- windows (NYSE calendar)

test("window: 5 sessions from the first open strictly after the anchor", () => {
  // Tuesday 2026-12-08 15:00 UTC (10:00 ET): the open has passed, entry is Wednesday.
  assert.deepEqual(windowOf("2026-12-08T15:00:00Z", 5)?.sessions, ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"]);
  // 14:00 UTC is 09:00 ET: before the open, entry is the same day.
  assert.equal(windowOf("2026-12-08T14:00:00Z", 5)?.entry, "2026-12-08");
  // Exactly at the open is not strictly after it.
  assert.equal(windowOf("2026-12-08T14:30:00Z", 1)?.entry, "2026-12-09");
});

test("window: holidays are skipped and half days count as sessions", () => {
  // Christmas Eve 2026 is a half day (Thursday), Christmas a holiday.
  const w = windowOf("2026-12-23T22:00:00Z", 5)!;
  assert.deepEqual(w.sessions, ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  // Thanksgiving 2026-11-26 is skipped; the day after is a half day.
  assert.deepEqual(windowOf("2026-11-25T21:30:00Z", 2)!.sessions, ["2026-11-27", "2026-11-30"]);
});

test("anchor: processing time, unless the story came more than 24 hours after its event", () => {
  const p = "2026-12-08T15:00:00Z";
  assert.deepEqual(anchorOf({ startsAfter: p, processedAt: p, measuredFrom: "2026-12-08T12:00:00Z", eventAt: "2026-12-08T12:00:00Z" }), { kind: "processing", at: p });
  assert.deepEqual(anchorOf({ startsAfter: p, processedAt: p, measuredFrom: "2026-12-07T21:00:00Z", followUpAt: "2026-12-01T21:05:00Z" }), { kind: "original_event", at: "2026-12-01T21:05:00Z" });
  assert.deepEqual(anchorOf({ startsAfter: p, processedAt: p, measuredFrom: "2026-12-05T12:00:00Z" }), { kind: "original_event", at: "2026-12-05T12:00:00Z" });
  assert.deepEqual(anchorOf({ startsAfter: p, processedAt: p }), { kind: "unknown", at: null });
});

// ---------------------------------------------------------------- scoring

const days = nyseSessions("2026-12-01", "2026-12-31");
const bars = (f: (d: string) => [number, number] | null, only = days): Map<string, DayBar> => {
  const m = new Map<string, DayBar>();
  for (const d of only) {
    const v = f(d);
    if (v) m.set(d, { date: d, open: v[0], close: v[1] });
  }
  return m;
};
const anchor = { kind: "processing" as const, at: "2026-12-08T15:00:00Z" }; // window 12-09 .. 12-15
const base = (over: Partial<ScoreInput> = {}): ScoreInput => ({
  ticker: "LITE",
  etf: "XLK",
  direction: "negative",
  windowSessions: 5,
  anchor,
  lastDate: "2026-12-18",
  marketDays: new Set(days),
  stock: bars((d) => (d === "2026-12-09" ? [100, 99] : d === "2026-12-15" ? [96, 95] : [98, 98])),
  everPriced: true,
  etfBars: bars((d) => (d === "2026-12-09" ? [200, 201] : d === "2026-12-15" ? [202, 202] : [201, 201])),
  splits: [],
  listings: [],
  ...over,
});

test("score: entry open to exit close, minus the ETF; hit is the claimed sign", () => {
  const r = scoreClaimWindow(base());
  assert.equal(r.kind, "row");
  if (r.kind !== "row") return;
  assert.equal(r.row.status, "ok");
  assert.deepEqual([r.row.windowStart, r.row.windowEnd], ["2026-12-09", "2026-12-15"]);
  assert.ok(Math.abs(r.row.stockReturn! - -0.05) < 1e-12);
  assert.ok(Math.abs(r.row.etfReturn! - 0.01) < 1e-12);
  assert.ok(Math.abs(r.row.abnormalReturn! - -0.06) < 1e-12);
  assert.equal(r.row.hit, true);
  const up = scoreClaimWindow(base({ direction: "positive" }));
  assert.equal(up.kind === "row" && up.row.hit, false);
  assert.equal(isHit(0, "positive"), false);
  assert.equal(isHit(0, "negative"), false);
});

test("score: nothing while the window is open or the market's session is missing from the store", () => {
  assert.equal(scoreClaimWindow(base({ lastDate: "2026-12-14" })).kind, "pending");
  const gap = new Set(days.filter((d) => d !== "2026-12-11"));
  assert.equal(scoreClaimWindow(base({ marketDays: gap })).kind, "pending");
});

test("score: a split of the stock or the ETF inside the window excludes it", () => {
  const r = scoreClaimWindow(base({ splits: [{ ticker: "LITE", date: "2026-12-11", ratio: 2 }] }));
  assert.equal(r.kind === "row" && r.row.status, "split_in_window");
  const e = scoreClaimWindow(base({ splits: [{ ticker: "XLK", date: "2026-12-15", ratio: 2 }] }));
  assert.equal(e.kind === "row" && e.row.status, "split_in_window");
  // A split on the entry day is already in the entry open: scored.
  const onEntry = scoreClaimWindow(base({ splits: [{ ticker: "LITE", date: "2026-12-09", ratio: 2 }] }));
  assert.equal(onEntry.kind === "row" && onEntry.row.status, "ok");
});

test("score: listing cut, no prices, follow-up with unknown time", () => {
  const cut = scoreClaimWindow(base({ listings: [{ ticker: "LITE", listedFrom: "2026-12-10", status: "cut" }] }));
  assert.equal(cut.kind === "row" && cut.row.status, "listing_cut");
  const none = scoreClaimWindow(base({ everPriced: false, stock: new Map() }));
  assert.equal(none.kind === "row" && none.row.status, "no_prices");
  const unknown = scoreClaimWindow(base({ anchor: { kind: "unknown", at: null } }));
  assert.equal(unknown.kind === "row" && unknown.row.status, "original_time_unknown");
});

test("score: missing bars wait GRACE_SESSIONS, then halted, delisted or listed later", () => {
  const without = (skip: (d: string) => boolean) => bars((d) => (skip(d) ? null : [100, 100]));
  // Exit 12-15; lastDate 12-16 is 1 session later: still waiting.
  assert.equal(scoreClaimWindow(base({ lastDate: "2026-12-16", stock: without((d) => d === "2026-12-11") })).kind, "pending");
  assert.ok(GRACE_SESSIONS <= 3);
  const halted = scoreClaimWindow(base({ stock: without((d) => d === "2026-12-11") }));
  assert.equal(halted.kind === "row" && halted.row.status, "halted");
  const delisted = scoreClaimWindow(base({ stock: without((d) => d >= "2026-12-11") }));
  assert.equal(delisted.kind === "row" && delisted.row.status, "delisted");
  const later = scoreClaimWindow(base({ stock: without((d) => d < "2026-12-11") }));
  assert.equal(later.kind === "row" && later.row.status, "missing_price");
});

test("score: a missing ETF bar waits, then no_etf_prices", () => {
  const etf = bars(() => [200, 200], days.filter((d) => d !== "2026-12-15"));
  assert.equal(scoreClaimWindow(base({ lastDate: "2026-12-16", etfBars: etf })).kind, "pending");
  const r = scoreClaimWindow(base({ etfBars: etf }));
  assert.equal(r.kind === "row" && r.row.status, "no_etf_prices");
});

// ---------------------------------------------------------------- Wilson, dedup, stats, promotion

test("wilson: 95% bounds (z = 1.96), matching the backtest helper at that z", () => {
  const [lo, hi] = wilsonInterval(26, 39);
  assert.ok(Math.abs(lo - 0.5098) < 1e-3, String(lo));
  assert.ok(hi > 0.79 && hi < 0.81);
  assert.deepEqual(wilsonInterval(13, 39), wilson(13, 39, 1.96));
  assert.ok(wilsonLower(13, 39)! < 0.5);
  assert.equal(wilsonLower(0, 0), null);
  assert.equal(wilsonLower(10, 10)! > 0.69, true);
});

test("independence: overlapping windows of one link count once (the earliest, then the first processed)", () => {
  const k = linkIdOf("SNPS", "CDNS", "competitor");
  assert.equal(k, "SNPS>CDNS:competitor");
  assert.equal(linkIdOf("BRK-B", "AAPL", "customer"), "BRK.B>AAPL:customer");
  const w = (claimId: number, s: string, e: string, key = k) => ({ key, windowStart: s, windowEnd: e, claimId });
  // Seven stories about one SNPS event: windows start 12-09 or 12-10.
  const items = [w(7, "2026-12-10", "2026-12-16"), w(3, "2026-12-09", "2026-12-15"), w(5, "2026-12-09", "2026-12-15"), w(9, "2026-12-17", "2026-12-23"), w(4, "2026-12-09", "2026-12-15", "X>Y:supplier")];
  assert.deepEqual(independent(items).map((x) => x.claimId).sort(), [3, 4, 9]);
  // Rows already in the history block overlapping new ones.
  assert.deepEqual(independent([w(9, "2026-12-17", "2026-12-23")], [w(1, "2026-12-16", "2026-12-22")]), []);
  assert.equal(eventKeyOf("snps", "2026-12-09"), "SNPS|2026-12-09");
  assert.equal(pairKeyOf("AD", "TDS"), "AD>TDS");
});

test("link stats: point in time, one row per event, corrections replace, measured at 10", () => {
  const row = (i: number, hit: boolean, scoredAt: string, extra: object = {}) => ({ linkId: "A>B:supplier", eventKey: `A|e${i}`, direction: "positive" as const, abnormalReturn: hit ? 0.02 : -0.01, hit, scoredAt, ...extra });
  const rows = [...Array.from({ length: 10 }, (_, i) => row(i, i < 8, `2026-12-${String(10 + i).padStart(2, "0")}T22:45:00Z`)), row(0, false, "2026-12-25T22:45:00Z")];
  const before = linkStats(rows, "2026-12-15T00:00:00Z").get("A>B:supplier")!;
  assert.equal(before.n, 5);
  assert.equal(before.status, "unmeasured");
  const all = linkStats(rows, "2026-12-20T00:00:00Z").get("A>B:supplier")!;
  assert.deepEqual([all.n, all.hits, all.status], [10, 8, "measured"]);
  assert.ok(Math.abs(all.wilsonLower! - wilsonLower(8, 10)!) < 1e-12);
  // The correction of event 0 (scored later) replaces it once known.
  const corrected = linkStats(rows, "2026-12-26T00:00:00Z").get("A>B:supplier")!;
  assert.deepEqual([corrected.n, corrected.hits], [10, 7]);
  // A superseded row never counts.
  assert.equal(linkStats([row(0, true, "2026-12-10T22:45:00Z", { superseded: true })], "2026-12-26T00:00:00Z").size, 0);
  const s = summarize("x", [{ direction: "negative", abnormalReturn: -0.04, hit: true }, { direction: "positive", abnormalReturn: -0.02, hit: false }]);
  assert.ok(Math.abs(s.meanAbnormal! - -0.03) < 1e-12);
  assert.ok(Math.abs(s.meanAligned! - 0.01) < 1e-12);
});

test("promotion: >= 3 independent events, one graph role, >= 3 scored, every scored one a hit", () => {
  const o = (claimId: number, start: string, end: string, score: CandidateObservation["score"], role = "supplier"): CandidateObservation => ({ key: "BKV>SM", windowStart: start, windowEnd: end, claimId, role, direction: "positive", storyId: `s${claimId}`, score });
  const hit = { status: "ok", hit: true };
  // Three stories about one event: one independent event.
  assert.equal(promotionDecision([o(1, "2026-12-09", "2026-12-15", hit), o(2, "2026-12-09", "2026-12-15", hit), o(3, "2026-12-10", "2026-12-16", hit)]).promote, false);
  const three = [o(1, "2026-12-01", "2026-12-07", hit), o(2, "2026-12-09", "2026-12-15", hit), o(3, "2026-12-17", "2026-12-23", hit)];
  const yes = promotionDecision(three);
  assert.equal(yes.promote, true);
  assert.equal(yes.relation, "supplier");
  assert.equal(promotionDecision([...three.slice(0, 2), o(3, "2026-12-17", "2026-12-23", { status: "ok", hit: false })]).promote, false);
  assert.equal(promotionDecision([...three.slice(0, 2), o(3, "2026-12-17", "2026-12-23", null)]).promote, false);
  assert.equal(promotionDecision([...three.slice(0, 2), o(3, "2026-12-17", "2026-12-23", hit, "competitor")]).promote, false);
  assert.equal(promotionDecision(three.map((x) => ({ ...x, role: "other" }))).promote, false);
  // Excluded scores do not count toward the three.
  assert.equal(promotionDecision([...three.slice(0, 2), o(3, "2026-12-17", "2026-12-23", { status: "no_prices", hit: null })]).promote, false);
  // Link hygiene: a perfect record never promotes a pair of one issuer or a parent and its spin-off.
  const issuers = issuerInfo({ "107140": ["JOHN WILEY & SONS, INC.", ["WLY", "WLYB"]], "1048911": ["FEDEX CORP", ["FDX"]], "2082247": ["FedEx Freight Holding Company, Inc.", ["FDXF"]] });
  const same = promotionDecision(three, issuerRelation("WLY", "WLYB", issuers));
  assert.equal(same.promote, false);
  assert.match(same.reason, /^same issuer/);
  const spin = promotionDecision(three, issuerRelation("FDX", "FDXF", issuers));
  assert.equal(spin.promote, false);
  assert.match(spin.reason, /^corporate relation, kept out of ripple promotion/);
  assert.equal(promotionDecision(three, issuerRelation("BKV", "SM", issuers)).promote, true);
  // Same-issuer candidates are never written; spin-offs are kept but not promotable.
  assert.deepEqual(candidateFlagOf("WLY", "WLYB", issuers)?.action, "removed");
  assert.deepEqual(candidateFlagOf("FDX", "FDXF", issuers)?.action, "not_promotable");
  assert.equal(candidateFlagOf("SNPS", "CDNS", issuers), null);
});

// ---------------------------------------------------------------- migrations

test("migrations: scores, link history and candidates are append-only and registered", () => {
  const dir = path.resolve(import.meta.dirname, "../../../apps/web/supabase/migrations");
  const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
  const tables: [string, string[]][] = [
    ["20261212_news_claim_scores.sql", ["news_claim_scores"]],
    ["20261213_news_link_history.sql", ["news_link_history"]],
    ["20261214_news_candidate_links.sql", ["news_candidate_links", "news_link_promotions"]],
  ];
  for (const [file, names] of tables) {
    const sql = read(file);
    for (const t of names) {
      assert.match(sql, new RegExp(`create trigger ${t}_no_update before update on public\\.${t}`));
      assert.match(sql, new RegExp(`create trigger ${t}_no_delete before delete on public\\.${t}`));
      assert.match(sql, new RegExp(`create trigger ${t}_no_truncate before truncate on public\\.${t}`));
      assert.match(sql, new RegExp(`revoke all on public\\.${t} from anon, authenticated, public`));
    }
  }
  assert.match(read("20261212_news_claim_scores.sql"), /supersedes_id bigint references public\.news_claim_scores \(id\)/);
  assert.match(read("20261213_news_link_history.sql"), /z double precision default 1\.96/);
  const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/migrate.ts"), "utf8");
  for (const [file] of tables) assert.match(registry, new RegExp(`"${file.replace(/\./g, "\\.")}"`));
});

test("migrations: candidate link flags are append-only and registered (apply approved 2026-12-10)", () => {
  const dir = path.resolve(import.meta.dirname, "../../../apps/web/supabase/migrations");
  const sql = fs.readFileSync(path.join(dir, "20261215_news_candidate_link_flags.sql"), "utf8");
  for (const op of ["update", "delete", "truncate"]) assert.match(sql, new RegExp(`create trigger news_candidate_link_flags_no_${op} before ${op} on public\\.news_candidate_link_flags`));
  assert.match(sql, /revoke all on public\.news_candidate_link_flags from anon, authenticated, public/);
  // Statements only (comments hold the manual rollback): nothing deleted, edited or dropped.
  const statements = sql.replace(/--[^\n]*/g, "");
  assert.doesNotMatch(statements, /\b(delete from|update public\.|drop table|drop view)\b/i);
  const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/migrate.ts"), "utf8");
  assert.match(registry, /"20261215_news_candidate_link_flags\.sql"/);
});

test("time corrections (news_time_corrections)", async (tt) => {
  // A Benzinga story Finnhub stamped 4 hours early: stored 17:15 UTC, published 21:15 UTC (after the close).
  const c = { storedAt: "2026-12-09T17:15:00.000Z", correctedAt: "2026-12-09T21:15:00.000Z" };
  await tt.test("measures from the corrected time wherever the stored story time appears; the processing time stays", () => {
    const t = { startsAfter: "2026-12-10T15:00:00.000Z", processedAt: "2026-12-10T15:00:00.000Z", measuredFrom: "2026-12-09T17:15:00Z", eventAt: "2026-12-09T17:15:00.000Z", followUpAt: "2026-12-08T21:00:00.000Z" };
    const fixed = correctTimes(t, c);
    assert.equal(fixed.measuredFrom, c.correctedAt);
    assert.equal(fixed.eventAt, c.correctedAt);
    assert.equal(fixed.followUpAt, t.followUpAt); // another record's time
    assert.equal(fixed.startsAfter, t.startsAfter);
    assert.equal(correctTimes(t, undefined), t);
    assert.equal(correctTimes(t, null), t);
  });
  await tt.test("can move an anchor: a story processed 26 hours after its stored time but 22 after the real one is not a follow-up", () => {
    const t = { startsAfter: "2026-12-10T19:15:00.000Z", processedAt: "2026-12-10T19:15:00.000Z", measuredFrom: c.storedAt, eventAt: c.storedAt, followUpAt: null };
    assert.equal(anchorOf(t).kind, "original_event");
    assert.deepEqual(anchorOf(correctTimes(t, c)), { kind: "processing", at: t.startsAfter });
  });
});

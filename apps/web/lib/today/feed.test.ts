// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/feed.test.ts
// The Today feed: Meet Falcon's allocation, the posts' order and their ages. No network, no model. (Meet Falcon's text: meet.test.ts.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { allocation, feedPosts, mergeFeed, relativeTime, roundPct } from "./feed.ts";
import { notificationTitle, paragraphsOf, thesisState, type FeedReplyView } from "./feed-items.ts";
import type { PortfolioHolding } from "../workspace/portfolio-chart.ts";

const pos = (label: string, weight: number | null): PortfolioHolding => ({ key: `p:${label}`, kind: "stock", symbol: label, ticker: label, label, weight });
const cash = (weight: number, currency = "USD"): PortfolioHolding => ({ key: `cash:${currency}`, kind: "cash", symbol: currency, ticker: null, label: currency, weight });

test("allocation: largest first, cash last, the top three's share", () => {
  const a = allocation([pos("XAR", 20), cash(10), pos("VOOG", 40), pos("AAPL", 30)]);
  assert.deepEqual(a.slices.map((s) => s.label), ["VOOG", "AAPL", "XAR", "Cash"]);
  assert.deepEqual(a.slices.map((s) => s.slot), [0, 1, 2, null]);
  assert.deepEqual(a.top.map((h) => h.label), ["VOOG", "AAPL", "XAR"]);
  assert.equal(a.topShare, 90);
  assert.equal(a.cash, 10);
});

test("allocation: past six positions the rest fold into Other; unknown weights are left out", () => {
  const many = ["A", "B", "C", "D", "E", "F", "G", "H"].map((l, i) => pos(l, 20 - i));
  const a = allocation([...many, pos("FX", null)]);
  assert.deepEqual(a.slices.map((s) => s.label), ["A", "B", "C", "D", "E", "Other"]);
  const other = a.slices[5]!;
  assert.equal(other.count, 3);
  assert.equal(other.weight, 15 + 14 + 13);
  // Six positions: all named, no "Other" of one.
  assert.deepEqual(allocation(many.slice(0, 6)).slices.map((s) => s.label), ["A", "B", "C", "D", "E", "F"]);
});

test("feedPosts: Meet Falcon only with a portfolio, at the copy's start", () => {
  assert.deepEqual(feedPosts({ hasPortfolio: false, startedAt: 1 }), []);
  assert.deepEqual(feedPosts({ hasPortfolio: true, startedAt: 1700000000000 }), [{ id: "meet-falcon", kind: "meet", createdAt: 1700000000000 }]);
  assert.equal(feedPosts({ hasPortfolio: true, startedAt: null })[0]!.createdAt, null);
  // No portfolio: Falcon's introduction, with no time.
  assert.deepEqual(feedPosts({ hasPortfolio: false, startedAt: null, noPortfolio: true }), [{ id: "meet-falcon", kind: "intro", createdAt: null }]);
});

test("relativeTime and the small text helpers", () => {
  const now = Date.UTC(2026, 11, 19, 12);
  assert.equal(relativeTime(now - 10_000, now), "now");
  assert.equal(relativeTime(now - 5 * 60_000, now), "5m");
  assert.equal(relativeTime(now - 9 * 3_600_000, now), "9h");
  assert.equal(relativeTime(now - 3 * 86_400_000, now), "3d");
  assert.equal(relativeTime(Date.UTC(2026, 10, 2, 12), now), "Nov 2");
  assert.equal(relativeTime(Date.UTC(2025, 10, 2, 12), now), "Nov 2, 2025");
  assert.equal(relativeTime(now + 60_000, now), "now");
  assert.equal(roundPct(0.2), "<1%");
  assert.equal(roundPct(61.6), "62%");
});

test("mergeFeed: stored posts and Meet Falcon by time, newest first; Meet Falcon without a time goes last once something is stored", () => {
  const meet = [{ id: "meet-falcon" as const, kind: "meet" as const, createdAt: Date.parse("2026-12-18T10:00:00Z") }];
  const items = [
    { id: "a", at: "2026-12-19T12:00:00Z" },
    { id: "b", at: "2026-12-17T12:00:00Z" },
  ];
  assert.deepEqual(mergeFeed(meet, items).map((e) => e.key), ["item:a", "meet-falcon", "item:b"]);
  assert.deepEqual(mergeFeed([{ ...meet[0]!, createdAt: null }], items).map((e) => e.key), ["item:a", "item:b", "meet-falcon"]);
  assert.deepEqual(mergeFeed([{ ...meet[0]!, createdAt: null }], []).map((e) => e.key), ["meet-falcon"]);
});

const reply = (r: Partial<FeedReplyView>): FeedReplyView => ({ id: "r", author: "falcon", body: "", createdAt: "", proposal: null, saved: false, ...r });

test("thesisState: ask, confirm, answered without a condition, saved", () => {
  assert.equal(thesisState(null).kind, "ask");
  const p = { ticker: "MP", thesis: "t", condition: "if x" };
  const confirm = thesisState({ replies: [reply({ author: "member" }), reply({ id: "p", proposal: p })] });
  assert.equal(confirm.kind, "confirm");
  assert.equal(confirm.kind === "confirm" ? confirm.replyId : null, "p");
  assert.equal(thesisState({ replies: [reply({ author: "member" }), reply({ proposal: { ...p, condition: null } })] }).kind, "answered");
  assert.equal(thesisState({ replies: [reply({ proposal: p }), reply({ saved: true })] }).kind, "saved");
});

test("paragraphsOf and notificationTitle: blank lines split; the notification never carries the post's text", () => {
  assert.deepEqual(paragraphsOf("One.\n\n  Two.\n\n\n"), ["One.", "Two."]);
  assert.equal(notificationTitle("morning_note"), "Your morning note is ready");
  assert.equal(notificationTitle("twin_trade"), "New post from Falcon");
});

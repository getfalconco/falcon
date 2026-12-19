// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/feed.test.ts
// The Today feed: Meet Falcon's allocation, its intro, the posts' order and their ages. No network, no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allocation, feedPosts, listText, meetIntro, relativeTime, roundPct } from "./feed.ts";
import type { TwinHolding } from "../workspace/twin.ts";

const pos = (label: string, weight: number | null): TwinHolding => ({ key: `p:${label}`, kind: "stock", symbol: label, ticker: label, label, weight });
const cash = (weight: number, currency = "USD"): TwinHolding => ({ key: `cash:${currency}`, kind: "cash", symbol: currency, ticker: null, label: currency, weight });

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

test("meetIntro: value, the largest holdings and notable cash, from code", () => {
  const a = allocation([pos("VOOG", 40), pos("XAR", 25), pos("AAPL", 20), cash(15)]);
  assert.equal(
    meetIntro({ total: 1874.4, currency: "USD", alloc: a, hidden: false }),
    "I'm Falcon. I'm running an exact copy of your $1,874 portfolio so we can compare results over time. VOOG, XAR and AAPL carry most of the weight, 85% together. 15% sits in cash. For now my copy matches yours. When it changes, I'll post it here.",
  );
  // Hidden values: no money, percentages stay.
  assert.match(meetIntro({ total: 1874, currency: "USD", alloc: a, hidden: true }), /^I'm Falcon\. I'm running an exact copy of your portfolio so/);
});

test("meetIntro: a spread book, a single position, small cash, cash only", () => {
  const spread = allocation([pos("A", 15), pos("B", 12), pos("C", 10), pos("D", 9), pos("E", 8), cash(2)]);
  assert.match(meetIntro({ total: 100, currency: "USD", alloc: spread, hidden: false }), /The largest holdings are A, B and C, 37% together\. For now/);
  assert.match(meetIntro({ total: 100, currency: "USD", alloc: allocation([pos("NVDA", 100)]), hidden: false }), /All of it sits in NVDA\./);
  assert.match(meetIntro({ total: 100, currency: "USD", alloc: allocation([pos("NVDA", 80), cash(20)]), hidden: false }), /NVDA is the only position, at 80%\. 20% sits in cash\./);
  assert.match(meetIntro({ total: 100, currency: "USD", alloc: allocation([cash(100)]), hidden: false }), /All of it sits in cash for now\./);
});

test("the intro keeps to the copy rules", () => {
  const text = meetIntro({ total: 5000, currency: "USD", alloc: allocation([pos("A", 50), pos("B", 30), cash(20)]), hidden: false });
  assert.doesNotMatch(text, /[\u2014\u2013\u00b7]|AI|buy|sell|will rise|will fall/);
});

test("feedPosts: Meet Falcon only with a portfolio, at the copy's start", () => {
  assert.deepEqual(feedPosts({ hasPortfolio: false, startedAt: 1 }), []);
  assert.deepEqual(feedPosts({ hasPortfolio: true, startedAt: 1700000000000 }), [{ id: "meet-falcon", kind: "meet", createdAt: 1700000000000 }]);
  assert.equal(feedPosts({ hasPortfolio: true, startedAt: null })[0]!.createdAt, null);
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
  assert.equal(listText(["A"]), "A");
  assert.equal(listText(["A", "B"]), "A and B");
  assert.equal(listText(["A", "B", "C"]), "A, B and C");
  assert.equal(roundPct(0.2), "<1%");
  assert.equal(roundPct(61.6), "62%");
});

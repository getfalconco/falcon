// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/markets/headlines.test.ts
// Pure checks of What's moving's real headlines and the "Why?" questions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { askAlert, askCandle, askImpact, askMover, longDate } from "./ask";
import { HEADLINE_MAX_AGE_MS, orderHeadlines, type HeadlineRow } from "./headlines";

const NOW = Date.parse("2026-12-18T18:00:00Z");
const row = (id: number, related: string[], hoursAgo: number, extra: Partial<HeadlineRow> = {}): HeadlineRow => ({
  id,
  kind: "news",
  label: `Yahoo, Dec 18, 2026`,
  headline: `Headline ${id}`,
  url: `https://example.com/${id}`,
  related,
  datetime: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
  classification: null,
  ...extra,
});

test("holdings first, one story per held ticker, then general news; nothing twice", () => {
  const held = new Set(["NVDA", "AAPL"]);
  const personal = [row(1, ["NVDA"], 1), row(2, ["NVDA"], 0.5), row(3, ["AAPL"], 3)];
  const general = [row(2, ["NVDA"], 0.5), row(10, ["XOM"], 0.2), row(11, ["JPM"], 2)];
  const out = orderHeadlines(personal, general, held, NOW);
  assert.deepEqual(out.map((h) => h.key), ["news:2", "news:3", "news:10", "news:11"]);
  assert.deepEqual(out.map((h) => h.yours), ["NVDA", "AAPL", null, null]);
});

test("old stories drop out; the classifier's summary is preferred when it says enough", () => {
  const out = orderHeadlines([], [row(1, [], HEADLINE_MAX_AGE_MS / 3_600_000 + 1), row(2, [], 1, { classification: { impact: "high", summary: "Oil jumps after OPEC+ extends its output cuts into March." } }), row(3, [], 1, { classification: { impact: "high", summary: "Short" } })], new Set(), NOW);
  assert.deepEqual(out.map((h) => h.text), ["Oil jumps after OPEC+ extends its output cuts into March.", "Headline 3"]);
});

test("at most five lines", () => {
  const general = Array.from({ length: 9 }, (_, i) => row(i, [], i * 0.1));
  assert.equal(orderHeadlines([], general, new Set(), NOW).length, 5);
});

test("questions name market, date and stock and carry the rules", () => {
  const rules = /Show the source for each reason.*If there is no clear cause, say so plainly.*no buy or sell advice/;
  const m = askMover({ ticker: "THYAO.IS", name: "Türk Hava Yollari", changePct: -6.2, date: "Dec 18, 2026" });
  assert.match(m, /^Why is THYAO \(Türk Hava Yollari\) down 6\.20% today \(Dec 18, 2026\)\?/);
  assert.match(m, rules);
  const c = askCandle({ market: "S&P 500", when: "Dec 18, 2026, 10:20", zone: "New York", candle: "5-minute", open: 100, close: 101 });
  assert.match(c, /^Why did the S&P 500 move \+1\.00% on Dec 18, 2026, 10:20 \(New York time, 5-minute candle\)\?/);
  assert.match(askImpact({ text: "Oil jumps", source: "Yahoo, Dec 18, 2026", market: "S&P 500", date: "Dec 18, 2026" }), rules);
  assert.match(askAlert({ what: "NVDA moved +7.0% today", market: "Nasdaq", date: "Dec 18, 2026" }), /^NVDA moved \+7\.0% today \(Nasdaq, Dec 18, 2026\)/);
  assert.equal(longDate("2026-12-18"), "Dec 18, 2026");
});

test("the chart header's question: today, or the last session when closed", async () => {
  const { askIndexMove } = await import("./ask");
  assert.match(askIndexMove({ market: "Nasdaq", changePct: 1.92, date: "Dec 21, 2026", today: true }), /^Why is the Nasdaq up 1\.92% today \(Dec 21, 2026\)\? Show the source/);
  assert.match(askIndexMove({ market: "BIST 100", changePct: -0.5, date: "Dec 18, 2026", today: false }), /^Why did the BIST 100 move −0\.50% in its last session \(Dec 18, 2026\)\?/);
});

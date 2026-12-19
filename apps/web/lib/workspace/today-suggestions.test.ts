// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/workspace/today-suggestions.test.ts
// Pure checks of the Today page's suggestion chips; nothing leaves the machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, buildSuggestions, dayLabel, type CalendarItem } from "./today-suggestions";

const today = "2026-12-10";
const windowEnd = addDays(today, 6);
const nowMs = Date.parse("2026-12-10T15:00:00Z");
const ev = (type: string, ticker: string | null, date: string, extra: Partial<CalendarItem> = {}): CalendarItem => ({
  type,
  ticker,
  title: ticker ? `${ticker} earnings` : "CPI inflation report",
  date,
  end: date,
  allDay: true,
  timeLabel: null,
  details: {},
  ...extra,
});

test("dates", () => {
  assert.equal(windowEnd, "2026-12-16");
  assert.equal(dayLabel("2026-12-14"), "Mon Dec 14");
});

test("no portfolio: the market's earnings today, news, macro, then generic", () => {
  const out = buildSuggestions({
    today,
    windowEnd,
    nowMs,
    events: [
      ev("earnings", "CIEN", today, { details: { when: "before the open" } }),
      ev("earnings", "COST", today, { details: { when: "after the close" } }),
      ev("earnings", "ORCL", "2026-12-14"),
      ev("macro", null, today, { allDay: false, end: "2026-12-10T14:00:00Z", timeLabel: "8:30 AM ET" }),
    ],
    portfolio: [],
    news: [{ datetime: "2026-12-10T13:00:00Z", tickers: ["CIEN"] }, { datetime: "2026-12-08T13:00:00Z", tickers: ["OLD"] }],
  });
  assert.deepEqual(
    out.map((s) => s.id),
    ["earnings-today", "news", "macro", "market", "strategy"],
  );
  assert.equal(out[0]!.label, "Earnings today: CIEN, COST");
  assert.match(out[0]!.prompt, /CIEN \(before the open\), COST \(after the close\)/);
  assert.match(out[1]!.prompt, /on CIEN\)/);
  assert.doesNotMatch(out[1]!.prompt, /OLD/);
  assert.match(out[2]!.prompt, /CPI inflation report \(today, 8:30 AM ET, already out\)/);
});

test("a portfolio: only held names' earnings, never another ticker's", () => {
  const events = [ev("earnings", "PAYX", "2026-12-14"), ev("earnings", "ORCL", "2026-12-15", { details: { when: "after the close" } })];
  const out = buildSuggestions({ today, windowEnd, nowMs, events, portfolio: ["ORCL", "AAPL"], news: [] });
  assert.deepEqual(out.map((s) => s.id), ["reporting", "portfolio", "market", "strategy"]);
  assert.equal(out[0]!.label, "My earnings ahead: ORCL");
  assert.match(out[0]!.prompt, /ORCL \(Tue Dec 15, after the close\)/);
  assert.ok(!out.some((s) => s.label.includes("PAYX") || s.prompt.includes("PAYX")));
  // Nothing held reports: no earnings chip at all.
  const none = buildSuggestions({ today, windowEnd, nowMs, events: [ev("earnings", "PAYX", "2026-12-14")], portfolio: ["AAPL"], news: [] });
  assert.ok(!none.some((s) => /earnings/i.test(s.label)));
});

test("the summary's portfolio chips lead and replace the generic portfolio ones", () => {
  const out = buildSuggestions({
    today,
    windowEnd,
    nowMs,
    events: [ev("earnings", "PAYX", "2026-12-14")],
    portfolio: ["AAPL", "MP", "XAR", "VOOG"],
    news: [],
    portfolioChips: [
      { id: "mover-VOOG", kind: "mover", label: "What moved VOOG", prompt: "Why did VOOG rise 5.2% this week?" },
      { id: "benchmark", kind: "benchmark", label: "How did I do vs the S&P 500", prompt: "My portfolio rose 1.5% this week..." },
    ],
  });
  assert.deepEqual(out.slice(0, 2).map((s) => s.label), ["What moved VOOG", "How did I do vs the S&P 500"]);
  assert.ok(!out.some((s) => s.id === "portfolio" || s.id === "reporting" || s.id.startsWith("earnings")));
});

test("no sources: only generic, accurate prompts", () => {
  const out = buildSuggestions({ today, windowEnd, nowMs, events: null, portfolio: [], news: null });
  assert.ok(out.every((s) => !s.live));
  assert.ok(out.every((s) => !/[A-Z]{2,5},/.test(s.label)));
});

test("no news in the last day: no news chip", () => {
  const out = buildSuggestions({ today, windowEnd, nowMs, events: [], portfolio: [], news: [] });
  assert.ok(!out.some((s) => s.id.startsWith("news")));
  assert.ok(!out.some((s) => s.id.startsWith("earnings")));
});

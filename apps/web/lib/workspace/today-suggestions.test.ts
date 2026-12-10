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

test("earnings today, portfolio, news, own names, macro, then generic", () => {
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
    portfolio: ["ORCL", "AAPL"],
    news: [{ datetime: "2026-12-10T13:00:00Z", tickers: ["CIEN"] }, { datetime: "2026-12-08T13:00:00Z", tickers: ["OLD"] }],
  });
  assert.deepEqual(
    out.map((s) => s.id),
    ["earnings-today", "portfolio", "news", "reporting", "macro", "market", "strategy"],
  );
  assert.equal(out[0]!.label, "Earnings today: CIEN, COST");
  assert.match(out[0]!.prompt, /CIEN \(before the open\), COST \(after the close\)/);
  assert.match(out[2]!.prompt, /on CIEN\)/);
  assert.doesNotMatch(out[2]!.prompt, /OLD/);
  assert.match(out[3]!.prompt, /ORCL \(Mon Dec 14\)/);
  assert.match(out[4]!.prompt, /CPI inflation report \(today, 8:30 AM ET, already out\)/);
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

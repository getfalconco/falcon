// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/workspace/daily-summary.test.ts
// Pure checks of the Today page's Daily summary templates; nothing leaves the machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDailySummary, type DailySummary, type SummaryInput } from "./daily-summary";
import type { CalendarItem } from "./today-suggestions";

const today = "2026-12-10";
const nowMs = Date.parse("2026-12-10T15:00:00Z"); // 10:00 AM in New York
const base: SummaryInput = { today, windowEnd: "2026-12-16", nowMs, events: null, news: null, portfolio: [], holdings: null, moves: {} };
const earn = (ticker: string, date: string, time?: "before_open" | "after_close", expected?: number): CalendarItem => ({
  type: "earnings",
  ticker,
  title: `${ticker} earnings`,
  date,
  end: date,
  allDay: true,
  timeLabel: null,
  details: { ...(time ? { time } : {}), ...(expected !== undefined ? { expectedMove: { expected } } : {}) },
});
const cpi: CalendarItem = { type: "macro", ticker: null, title: "CPI inflation report", date: today, end: "2026-12-10T14:00:00Z", allDay: false, timeLabel: "8:30 AM ET", details: {} };
const fomc: CalendarItem = { type: "macro", ticker: null, title: "FOMC rate decision", date: "2026-12-16", end: "2026-12-16T19:30:00Z", allDay: false, timeLabel: "2:00 PM ET", details: {} };
const story = (hoursAgo: number, tickers: string[], impact: "high" | "mid" = "high") => ({ datetime: new Date(nowMs - hoursAgo * 3_600_000).toISOString(), tickers, impact });

const text = (s: DailySummary | null) => (s ? { p: s.paragraph.map((x) => x.text).join(""), r: s.recommendation.map((x) => x.text).join("") } : null);
const bold = (s: DailySummary | null) => (s ? [...s.paragraph, ...s.recommendation].filter((x) => x.bold).map((x) => x.text) : []);

test("nothing available: no summary", () => {
  assert.equal(buildDailySummary(base), null);
});

test("market only: earnings, news, macro, then a recommendation from the news", () => {
  const s = buildDailySummary({
    ...base,
    events: [earn("CIEN", today, "before_open", 0.098), earn("COST", today, "after_close", 0.024), earn("ORCL", "2026-12-14", "after_close"), cpi, fomc],
    news: [story(1, ["CIEN"]), story(2, ["CIEN", "AVGO"]), story(3, ["AVGO"], "mid"), story(30, ["OLD"])],
  });
  const out = text(s)!;
  assert.equal(
    out.p,
    "2 companies on Falcon's calendar report earnings today, 1 before the open and 1 after the close: CIEN and COST. " +
      "Options price the largest move in CIEN, about 9.8% either way. " +
      "Since yesterday Falcon flagged 2 high impact and 1 mid impact stories; CIEN and AVGO come up most. " +
      "The CPI inflation report came out today at 8:30 AM ET. " +
      "Coming up: FOMC rate decision on Wed Dec 16.",
  );
  assert.equal(out.r, "Recommend starting with the high impact news on CIEN.");
  assert.ok(bold(s).includes("2 companies") && bold(s).includes("CIEN"));
  assert.ok(!/—|–/.test(out.p + out.r), "no dashes");
});

test("portfolio: value, day change, mover, own earnings and news; recommendation on the holding reporting today", () => {
  const s = buildDailySummary({
    ...base,
    events: [earn("NVDA", today, "after_close"), earn("ORCL", "2026-12-14")],
    news: [story(1, ["NVDA"]), story(2, ["AAPL"]), story(3, ["TSLA"])],
    portfolio: ["NVDA", "AAPL", "ORCL"],
    holdings: { currency: "USD", value: 101_000, dayChange: 1_000, positions: 3 },
    moves: { NVDA: 3.21, AAPL: -0.4 },
  });
  const out = text(s)!;
  assert.match(out.p, /Your 3 positions are worth \$101,000, up \$1,000 \(1\.0%\) since the previous close\./);
  assert.match(out.p, /The biggest move is NVDA, up 3\.2%\./);
  assert.match(out.p, /NVDA today and ORCL on Mon Dec 14 report earnings\./);
  assert.match(out.p, /2 high impact stories since yesterday name your holdings, led by AAPL and NVDA\./);
  assert.equal(out.r, "Recommend reviewing NVDA ahead of its earnings after the close.");
});

test("ticker list without sizes, no events: no invented values, holdings news first", () => {
  const s = buildDailySummary({ ...base, news: [story(1, ["AAPL"])], portfolio: ["AAPL", "MSFT"] });
  const out = text(s)!;
  assert.equal(out.p, "Since yesterday Falcon flagged 1 high impact story; AAPL comes up most. Your portfolio lists 2 tickers. 1 high impact story since yesterday names your holdings, led by AAPL.");
  assert.equal(out.r, "Recommend checking the 1 high impact story on your holdings.");
  assert.doesNotMatch(out.p, /\$|worth/);
});

test("quiet day: no news, nothing scheduled; neutral line", () => {
  const s = buildDailySummary({ ...base, events: [], news: [] });
  const out = text(s)!;
  assert.equal(out.p, "Falcon flagged no high or mid impact stories since yesterday. No macro releases are scheduled through Wed Dec 16.");
  assert.equal(out.r, "Nothing stands out so far today.");
});

test("an upcoming macro release today leads the recommendation without holdings", () => {
  const later = { ...cpi, end: "2026-12-10T19:30:00Z", timeLabel: "2:00 PM ET", title: "FOMC rate decision" };
  const out = text(buildDailySummary({ ...base, events: [later], news: [] }))!;
  assert.match(out.p, /The FOMC rate decision is due today at 2:00 PM ET\./);
  assert.equal(out.r, "Recommend watching the FOMC rate decision at 2:00 PM ET.");
});

test("truncated news counts read as lower bounds", () => {
  const out = text(buildDailySummary({ ...base, news: [story(1, ["A"]), story(2, ["B"], "mid")], newsTruncated: true }))!;
  assert.match(out.p, /at least 1 high impact and at least 1 mid impact stories/);
});

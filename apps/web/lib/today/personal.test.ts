// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/personal.test.ts
// No network, no database, no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lastSession,
  personalSection,
  roundMove,
  rowText,
  sessionChange,
  signedPct,
  topMovers,
  upcomingEarnings,
  type PersonalEvent,
  type PersonalInput,
  type PersonalPosition,
  type PersonalStory,
} from "./personal.ts";

const at = (iso: string) => Date.parse(iso);
/** Sunday 2026-12-13, noon in New York: the market is closed, the last session is Friday the 11th. */
const SUNDAY = at("2026-12-13T17:00:00Z");
/** Thursday 2026-12-10, 11:00 ET: open. */
const THURSDAY_OPEN = at("2026-12-10T16:00:00Z");

const pos = (ticker: string | null, value: number | null, dayChange: number | null, dayChangePct: number | null, kind = "stock", currency = "USD"): PersonalPosition => ({
  ticker,
  kind,
  value,
  dayChange,
  dayChangePct,
  currency,
});
const story = (ticker: string, iso: string, impact: "high" | "mid" = "mid", eventType = "earnings_result", headline = `${ticker} story`): PersonalStory => ({ ticker, impact, eventType, headline, atMs: at(iso) });
const earnings = (ticker: string, date: string, time: string, expected: number | null): PersonalEvent => ({
  type: "earnings",
  ticker,
  date,
  details: { time, ...(expected === null ? {} : { expectedMove: { expected } }) },
});

function input(over: Partial<PersonalInput> = {}): PersonalInput {
  return { nowMs: SUNDAY, currency: "USD", positions: [], cash: 0, tickers: [], quotes: {}, spxChangePct: null, stories: [], events: [], ...over };
}

const texts = (i: PersonalInput) => Object.fromEntries(personalSection(i).rows.map((r) => [r.id, rowText(r)]));

/* ------------------------------------------------------------ the session */

test("last session: the brief's definition on each market state", () => {
  const sun = lastSession(SUNDAY);
  assert.equal(sun.open, false);
  assert.equal(sun.session, "2026-12-11");
  assert.equal(sun.fromMs, at("2026-12-10T21:00:00Z"), "Thursday's close");
  assert.equal(sun.toMs, at("2026-12-11T21:00:00Z"), "Friday's close");

  const open = lastSession(THURSDAY_OPEN);
  assert.equal(open.open, true);
  assert.equal(open.session, "2026-12-10");
  assert.equal(open.fromMs, at("2026-12-09T21:00:00Z"));
  assert.equal(open.toMs, THURSDAY_OPEN);

  const pre = lastSession(at("2026-12-10T13:00:00Z")); // 8:00 ET: the quotes still show Wednesday
  assert.equal(pre.open, false);
  assert.equal(pre.session, "2026-12-09");

  const after = lastSession(at("2026-12-10T22:00:00Z")); // 17:00 ET: today's session is over
  assert.equal(after.open, false);
  assert.equal(after.session, "2026-12-10");
  assert.equal(after.toMs, at("2026-12-10T21:00:00Z"));
});

/* ------------------------------------------------------------ the change */

test("change: market closed says the last session and names its day", () => {
  const i = input({ positions: [pos("AAA", 50_000, 1_234.4, 2.5), pos("BBB", 49_000, -400, -0.8)], cash: 1_000, spxChangePct: 0.254 });
  // 834.4 against 100,000 - 834.4 before the move.
  assert.equal(texts(i).change, "In the last session (Friday), your portfolio was up $834 (0.8%). The S&P 500 was up 0.3%.");
});

test("change: market open says today so far, in the present tense", () => {
  const i = input({ nowMs: THURSDAY_OPEN, positions: [pos("AAA", 10_000, -250, -2.4)], spxChangePct: -1.26 });
  assert.equal(texts(i).change, "So far today, your portfolio is down $250 (2.4%). The S&P 500 is down 1.3%.");
});

test("change: after today's close it is today's session; flat at under 50 cents", () => {
  const i = input({ nowMs: at("2026-12-10T22:00:00Z"), positions: [pos("AAA", 10_000, 0.3, 0)], spxChangePct: 0.001 });
  assert.equal(texts(i).change, "In the last session (today), your portfolio was flat. The S&P 500 was flat.");
});

test("change: crypto's 24-hour move and other currencies are left out; holdings without a price are not counted", () => {
  const c = sessionChange({
    currency: "USD",
    cash: 0,
    positions: [pos("AAA", 9_000, 900, 11.1), pos(null, 1_000, 500, 100, "crypto"), pos("CCC", 5_000, null, null), pos("EUR1", 4_000, 400, 11, "stock", "EUR")],
  });
  assert.ok(c);
  assert.equal(c.amount, 900);
  // Base: 9,000 + 1,000 (crypto value) + 5,000 (no price, still held) - 900.
  assert.equal(c.pct!.toFixed(4), ((900 / 14_100) * 100).toFixed(4));
});

test("change: no sized position (a ticker-only list), no change sentence; no S&P quote, no S&P clause", () => {
  assert.equal(texts(input({ tickers: ["AAA"], quotes: { AAA: { changePct: 1 } }, spxChangePct: 0.5 })).change, undefined);
  assert.equal(texts(input({ positions: [pos("AAA", 1_000, 10, 1)] })).change, "In the last session (Friday), your portfolio was up $10 (1.0%).");
  assert.equal(texts(input({ positions: [pos("AAA", 1_000, null, null)] })).change, undefined, "no price data at all");
});

/* ------------------------------------------------------------ movers */

test("movers: the largest moves either way, with a story's reason in the session window, else the move alone", () => {
  const i = input({
    positions: [pos("RH", 6_000, -1_700, -22.61), pos("AVGO", 14_000, 1_100, 8.72), pos("MU", 15_000, 900, 6.62), pos("META", 7_000, 380, 5.85), pos("AAPL", 8_000, -60, -0.81)],
    stories: [
      story("RH", "2026-12-10T21:30:00Z", "mid", "earnings_result"),
      story("AVGO", "2026-12-10T23:02:00Z", "mid", "earnings_result"),
      // Before Thursday's close: Thursday's news, not Friday's.
      story("MU", "2026-12-10T07:04:00Z", "mid", "analyst_rating"),
    ],
  });
  assert.equal(texts(i).movers, "Biggest movers: RH -22.6% (earnings news), AVGO +8.7% (earnings news) and MU +6.6%.");
});

test("movers: no news at all, only the moves", () => {
  const i = input({ positions: [pos("AAA", 1_000, 30, 3), pos("BBB", 1_000, -20, -2)] });
  assert.equal(texts(i).movers, "Biggest movers: AAA +3.0% and BBB -2.0%.");
});

test("movers: a high story wins over a mid one; the first in the window over later ones; stories after the close are left out", () => {
  const s = lastSession(SUNDAY);
  const i = input({
    positions: [pos("AAA", 1_000, 50, 5)],
    stories: [
      story("AAA", "2026-12-11T15:00:00Z", "mid", "analyst_rating"),
      story("AAA", "2026-12-11T18:00:00Z", "high", "executive_change", "AAA CEO resigns"),
      story("AAA", "2026-12-11T14:00:00Z", "high", "earnings_result"),
      story("AAA", "2026-12-12T15:00:00Z", "high", "m_and_a"),
    ],
  });
  const [m] = topMovers(i, s);
  assert.equal(m!.story!.eventType, "earnings_result");
  const late = input({ positions: [pos("AAA", 1_000, 50, 5)], stories: [story("AAA", "2026-12-12T15:00:00Z", "high", "m_and_a")] });
  assert.equal(texts(late).movers, "Biggest mover: AAA +5.0%.");
  const other = input({ positions: [pos("AAA", 1_000, 50, 5)], stories: [story("AAA", "2026-12-11T15:00:00Z", "high", "other")] });
  assert.equal(texts(other).movers, "Biggest mover: AAA +5.0% (company news).");
});

test("movers: ties go to the larger position, then the ticker; flat and unpriced holdings are left out", () => {
  const i = input({
    positions: [pos("ZZZ", 5_000, 100, 2), pos("BBB", 1_000, -20, -2), pos("AAA", 1_000, 20, 2), pos("FLAT", 9_000, 1, 0.01), pos("NOPX", 9_000, null, null)],
  });
  assert.deepEqual(
    topMovers(i, lastSession(SUNDAY)).map((m) => m.ticker),
    ["ZZZ", "AAA", "BBB"],
  );
  assert.equal(texts(input({ positions: [pos("NOPX", 9_000, null, null), pos("FLAT", 9_000, 0, 0.02)] })).movers, undefined);
});

test("movers: shares and options of one company count once, by the stock's move; a quote stands in for a ticker-only holding", () => {
  const i = input({
    positions: [pos("NVDA", 10_000, 150, 1.5), pos("NVDA", 3_000, 900, 42, "option"), pos(null, 2_000, 300, 9, "crypto")],
    tickers: ["NVDA", "TSM"],
    quotes: { TSM: { changePct: -2.25 } },
  });
  assert.equal(texts(i).movers, "Biggest movers: TSM -2.3% and NVDA +1.5%.");
});

/* ------------------------------------------------------------ earnings */

test("earnings: dollars on the position, rounded by size, never a direction", () => {
  const i = input({
    positions: [pos("MRVL", 13_400, 0, 0), pos("ORCL", 9_800, 0, 0)],
    events: [earnings("MRVL", "2026-12-15", "after_close", 0.082), earnings("ORCL", "2026-12-14", "before_open", 0.05)],
  });
  // ORCL 9,800 x 5% = 490 -> $490; MRVL 13,400 x 8.2% = 1,098.8 -> $1,100.
  assert.equal(texts(i).earnings, "Earnings in the next 7 days: ORCL Mon before open, typical move about ±$490; MRVL Tue after close, typical move about ±$1,100.");
});

test("earnings: the window is today and the next six days; a report before today's open is out once the market opens", () => {
  const events = [
    earnings("PAST", "2026-12-12", "after_close", 0.05),
    earnings("TODAY", "2026-12-13", "unknown", 0.05),
    earnings("EDGE", "2026-12-19", "before_open", 0.05),
    earnings("LATE", "2026-12-20", "before_open", 0.05),
  ];
  const tickers = ["PAST", "TODAY", "EDGE", "LATE"];
  assert.deepEqual(
    upcomingEarnings({ events, tickers, positions: [], nowMs: SUNDAY }, "2026-12-13").map((e) => e.ticker),
    ["TODAY", "EDGE"],
  );
  const thursday = [earnings("BMO", "2026-12-10", "before_open", 0.05), earnings("AMC", "2026-12-10", "after_close", 0.05)];
  assert.deepEqual(
    upcomingEarnings({ events: thursday, tickers: ["BMO", "AMC"], positions: [], nowMs: THURSDAY_OPEN }, "2026-12-10").map((e) => e.ticker),
    ["AMC"],
  );
  assert.deepEqual(
    upcomingEarnings({ events: thursday, tickers: ["BMO", "AMC"], positions: [], nowMs: at("2026-12-10T13:00:00Z") }, "2026-12-10").map((e) => e.ticker),
    ["BMO", "AMC"],
    "before the open both are still ahead",
  );
});

test("earnings: no forecast says so; no sized shares falls back to the percent; nothing ahead says so; only holdings count", () => {
  const i = input({
    tickers: ["AAA", "BBB"],
    positions: [pos("AAA", null, null, null, "option")],
    events: [earnings("AAA", "2026-12-14", "after_close", null), earnings("BBB", "2026-12-16", "during", 0.0415), earnings("NOTMINE", "2026-12-14", "after_close", 0.1)],
  });
  assert.equal(texts(i).earnings, "Earnings in the next 7 days: AAA Mon after close, no forecast yet; BBB Wed during the session, typical move about ±4.2%.");
  assert.equal(texts(input({ tickers: ["AAA"] })).earnings, "None of your holdings report earnings in the next 7 days.");
  assert.equal(texts(input({ tickers: ["AAA"], events: null })).earnings, undefined, "no calendar answer: nothing is claimed");
});

test("earnings: each company once, at most four, the rest counted", () => {
  const events = ["A", "B", "C", "D", "E", "F"].map((tk, k) => earnings(tk, `2026-12-1${4 + (k % 3)}`, "after_close", 0.05));
  const i = input({ tickers: ["A", "B", "C", "D", "E", "F"], events: [...events, earnings("A", "2026-12-18", "before_open", 0.05)] });
  const text = texts(i).earnings!;
  assert.match(text, /; and 2 more\.$/);
  assert.equal((text.match(/\bA Mon/g) ?? []).length, 1);
});

/* ------------------------------------------------------------ formats */

test("formats: rounding by size and signed percents", () => {
  assert.equal(roundMove(4.9), null);
  assert.equal(roundMove(5), 10);
  assert.equal(roundMove(494), 490);
  assert.equal(roundMove(995), 1_000);
  assert.equal(roundMove(1_049), 1_000);
  assert.equal(roundMove(1_050), 1_100);
  assert.equal(roundMove(123_456), 123_000);
  assert.equal(roundMove(-1_234), 1_200, "a size, never a direction");
  assert.equal(signedPct(8.72), "+8.7%");
  assert.equal(signedPct(-22.61), "-22.6%");
  assert.equal(signedPct(0.04), "0.0%");
  const tiny = input({ positions: [pos("TINY", 100, 0, 0)], events: [earnings("TINY", "2026-12-14", "after_close", 0.03)] });
  assert.equal(texts(tiny).earnings, "Earnings in the next 7 days: TINY Mon after close, typical move under $10.");
});

test("copy: no middle dot or dashes", () => {
  const i = input({
    positions: [pos("RH", 6_000, -1_700, -22.61), pos("MU", 15_000, 900, 6.62)],
    spxChangePct: 0.25,
    stories: [story("RH", "2026-12-10T21:30:00Z")],
    events: [earnings("MU", "2026-12-17", "after_close", 0.065)],
  });
  for (const r of personalSection(i).rows) assert.doesNotMatch(rowText(r), /[·—–]/);
});

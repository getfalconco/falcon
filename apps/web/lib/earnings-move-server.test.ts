// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/earnings-move-server.test.ts
// The ticker page's earnings card from the store (earnings-move-server.ts): Supabase and Yahoo's calendar answer a
// mocked fetch. The straddle is the daily job's stored OPRA snapshot; no option quote is ever read at request time.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { DailyStraddle, EarningsStraddle } from "../../../packages/engine/src/options/earnings-straddle.ts";
import { nyInstantMs, nyseSessions } from "../../../packages/engine/src/study/abnormal.ts";
import { resetYahoo } from "./desk/tools/yahoo";
import { cardStraddleFrom, loadEarningsMoveCard, type StraddleStoreRow } from "./earnings-move-server";

// Sunday 2026-11-29 noon New York; the report Thursday 2026-12-03 before the open (13:30 UTC).
const NOW = nyInstantMs("2026-11-29", 12 * 60);
const RELEASE_EPOCH = Date.parse("2026-12-03T12:00:00Z") / 1000;

const straddle = (session: string, asOf: string, implied: number, extra: Partial<DailyStraddle> = {}): DailyStraddle => ({
  implied_move: implied,
  expiry: "2026-12-04",
  strike: 100,
  call_mid: (implied * 100) / 2 + 0.1,
  put_mid: (implied * 100) / 2 - 0.1,
  spot: 100,
  as_of: asOf,
  dte: 7,
  source_minute: `${session} 15:45 ET`,
  earnings_date: "2026-12-03",
  earnings_time: "before_open",
  reaction_day: "2026-12-03",
  source: "OPRA.PILLAR cbbo-1m via Databento",
  session,
  t1: 5,
  ...extra,
});

/** Newest first, as the query orders them: Friday (early close) and Wednesday display straddles, a row without any. */
const ROWS: StraddleStoreRow[] = [
  { as_of: "2026-11-27", daily: straddle("2026-11-27", "2026-11-27T17:45:00.000Z", 0.09), scored: null },
  { as_of: "2026-11-25", daily: straddle("2026-11-25", "2026-11-25T20:45:00.000Z", 0.1, { t1: 6 }), scored: null },
  { as_of: "2026-11-24", daily: null, scored: null },
];

const realFetch = globalThis.fetch;
const saved = { ...process.env };
let calls: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function closes() {
  let px = 100;
  return nyseSessions("2026-09-15", "2026-11-27").map((date, i) => {
    if (i > 0) px *= 1 + 0.01 * (i % 2 ? 1 : -1);
    return { date, close: px };
  });
}
const EVENTS = [0.02, 0.04, 0.06, 0.08, 0.1, 0.03, 0.05, 0.07, 0.09].map((m, i) => ({
  event_date: `${2024 + Math.floor(i / 4)}-${String((i % 4) * 3 + 1).padStart(2, "0")}-15`,
  event_kind: "earnings",
  flags: [],
  stock_return_d0: i % 2 ? m : -m,
}));

function mock(straddleRows: StraddleStoreRow[], listedFrom?: string, opts: { calendar?: unknown[]; yahooDown?: boolean } = {}) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (/sb\.test\/rest\/v1\/options_daily/.test(url)) return json(straddleRows);
    if (/sb\.test\/rest\/v1\/historical_events/.test(url)) return json(EVENTS);
    if (/sb\.test\/rest\/v1\/prices_splits/.test(url)) return json([]);
    if (/sb\.test\/rest\/v1\/prices_daily/.test(url)) return json(closes());
    if (/sb\.test\/rest\/v1\/prices_listings/.test(url)) return listedFrom ? json([{ listed_from: listedFrom }]) : new Response("not found", { status: 404 });
    if (/sb\.test\/rest\/v1\/earnings_calendar/.test(url)) return opts.calendar ? json(opts.calendar) : json({ code: "PGRST205", message: "Could not find the table" }, 404);
    if (opts.yahooDown && /yahoo\.com/.test(url)) return new Response("Too Many Requests", { status: 429 });
    if (/fc\.yahoo\.com/.test(url)) return new Response("", { status: 404 });
    if (/getcrumb/.test(url)) return new Response("crumb123");
    if (/quoteSummary\/XYZ\?modules=calendarEvents/.test(url)) return json({ quoteSummary: { result: [{ calendarEvents: { earnings: { earningsDate: [{ raw: RELEASE_EPOCH }], isEarningsDateEstimate: false } } }] } });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://sb.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
  resetYahoo();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...saved };
});

test("cardStraddleFrom: the newest stored straddle of this report, with its as-of time, strike, mids and T1", () => {
  const s = cardStraddleFrom(ROWS, { date: "2026-12-03", time: "before_open", estimated: false }, NOW)!;
  assert.deepEqual(s, { implied: 0.09, expiry: "2026-12-04", strike: 100, callMid: 4.6, putMid: 4.4, spot: 100, session: "2026-11-27", asOf: "2026-11-27T17:45:00.000Z", t1: 5, earningsDate: "2026-12-03", source: "OPRA via Databento" });
  // Another release date: nothing.
  assert.equal(cardStraddleFrom(ROWS, { date: "2026-12-10", time: "before_open", estimated: false }, NOW), null);
  // A row from before the display field: its session-before straddle still counts.
  const old: EarningsStraddle = { ...straddle("2026-12-02", "2026-12-02T20:45:00.000Z", 0.07) };
  const got = cardStraddleFrom([{ as_of: "2026-12-02", daily: null, scored: old }, ...ROWS], { date: "2026-12-03", time: "before_open", estimated: false }, nyInstantMs("2026-12-02", 17 * 60))!;
  assert.equal(got.session, "2026-12-02");
  assert.equal(got.implied, 0.07);
  // Once the reaction session has opened, nothing is shown.
  assert.equal(cardStraddleFrom(ROWS, { date: "2026-12-03", time: "before_open", estimated: false }, nyInstantMs("2026-12-03", 9 * 60 + 31)), null);
});

test("loadEarningsMoveCard reads the stored straddle and never Yahoo's option quotes", async () => {
  mock(ROWS);
  const r = await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000));
  assert.equal(r.reason, null);
  const c = r.card!;
  assert.equal(c.date, "2026-12-03");
  assert.equal(c.inputs.snapshot, "2026-11-27");
  assert.equal(c.inputs.optionsAsOf, "2026-11-27T17:45:00.000Z");
  assert.equal(c.inputs.source, "OPRA via Databento");
  assert.equal(c.inputs.straddle, 0.09);
  assert.equal(c.inputs.t1, 5);
  assert.equal(c.text.optionsAsOf, "Options as of Nov 27, 12:45 PM ET");
  assert.ok(calls.some((u) => /rest\/v1\/options_daily/.test(u)));
  assert.ok(!calls.some((u) => /finance\/options/.test(u)), "no Yahoo option chain");
});

test("no stored straddle yet (the job has not run since the change): no card", async () => {
  mock([{ as_of: "2026-11-27", daily: null, scored: null }]);
  const r = await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000));
  assert.equal(r.card, null);
  assert.equal(r.reason, "no straddle");
  assert.ok(!calls.some((u) => /finance\/options/.test(u)));
});

test("a reused ticker: the card counts no reaction and no close from before the listing start, as the daily lock", async () => {
  mock(ROWS);
  const all = (await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000))).card!;
  assert.equal(all.inputs.naiveN, 8);
  resetYahoo();
  // Listed 2025-03-01: only the four reactions after it count; the closes all follow it.
  mock(ROWS, "2025-03-01");
  const cut = (await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000))).card!;
  assert.equal(cut.inputs.naiveN, 4);
  assert.equal(cut.inputs.s2Returns, all.inputs.s2Returns);
  assert.ok(calls.some((u) => /rest\/v1\/prices_listings\?.*ticker=eq\.XYZ/.test(u)));
  resetYahoo();
  mock(ROWS, "2026-11-10");
  const late = await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000));
  assert.ok(calls.some((u) => /rest\/v1\/prices_daily\?.*date=gte\.2026-11-10/.test(u)));
  // Nov 10 to Nov 25: 11 returns, under the 15 s^2 needs, so no card rather than a mixed history.
  assert.equal(late.card, null);
  assert.equal(late.reason, "not enough recent daily prices");
});

test("the next report comes from the earnings calendar when it has one, without asking Yahoo", async () => {
  mock(ROWS, undefined, { calendar: [{ report_date: "2026-12-03", report_time: "before_open", status: "confirmed", conflict: false, source: "yahoo", fetched_at: "2026-11-29T12:30:00+00:00" }] });
  const r = await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000));
  assert.equal(r.reason, null);
  assert.equal(r.card!.when, "Thursday, before the open");
  assert.ok(calls.some((u) => /rest\/v1\/earnings_calendar\?.*ticker=eq\.XYZ/.test(u)));
  assert.ok(!calls.some((u) => /yahoo\.com/.test(u)), "Yahoo not asked");
  // An estimated date in the calendar hides the card.
  resetYahoo();
  mock(ROWS, undefined, { calendar: [{ report_date: "2026-12-03", report_time: "unknown", status: "estimated", conflict: false, source: "nasdaq", fetched_at: "2026-11-29T12:30:00+00:00" }] });
  assert.equal((await loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(10_000))).reason, "the earnings date is an estimate");
});

test("Yahoo not answering is an error, never 'no upcoming earnings date'", async () => {
  mock(ROWS, undefined, { yahooDown: true });
  await assert.rejects(loadEarningsMoveCard("XYZ", NOW, AbortSignal.timeout(20_000)));
});

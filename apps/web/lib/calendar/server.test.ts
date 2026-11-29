// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/calendar/server.test.ts
// GET /api/calendar's assembly (lib/calendar/server.ts) without a database: macro schedules and dividends read on
// the fly from a mocked fetch, opex computed; the response shape, the scope filter, the note when the table is
// missing; and the browser mapping (lib/calendar/client.ts).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { nyInstantMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { calendarUrl, describeEvent, toCalendarEvent, type MarketEvent } from "./client";
import { resetLiveCalendar } from "./live";
import { expectedMoveDetails, loadCalendar, mergeEarnings } from "./server";
import { earningsEvent } from "../../../../packages/engine/src/calendar/earnings.ts";

const NOW = nyInstantMs("2026-11-29", 12 * 60);

const FED = `<div class="panel-heading"><h4><a id="42828">2026 FOMC Meetings</a></h4></div>
<div class="row fomc-meeting" "><div class="fomc-meeting__month col-xs-5"><strong>October</strong></div><div class="fomc-meeting__date col-xs-4">27-28</div>
<a href="/newsevents/pressreleases/monetary20261028a.htm">HTML</a></div>
<div class="row fomc-meeting" "><div class="fomc-meeting__month col-xs-5"><strong>December</strong></div><div class="fomc-meeting__date col-xs-4">8-9*</div></div>`;
const BLS = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;TZID=US-Eastern:20261204T083000\r\nSUMMARY:Employment Situation\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=US-Eastern:20261210T083000\r\nSUMMARY:Consumer Price Index\r\nEND:VEVENT\r\nEND:VCALENDAR";
const div = (rows: unknown[]) => JSON.stringify({ data: { calendar: { rows } } });

let saved: string | undefined;
const realFetch = globalThis.fetch;
const asked: string[] = [];

beforeEach(() => {
  saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  resetLiveCalendar();
  asked.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    if (url.includes("fomccalendars")) return new Response(FED);
    if (url.includes("monetary20261028a")) return new Response("<p>For release at 2:00 p.m. EDT</p>");
    if (url.endsWith("bls.ics")) return new Response(BLS);
    if (url.includes("calendar/dividends?date=2026-12-04"))
      return new Response(
        div([
          { symbol: "PEP", companyName: "PepsiCo", dividend_Ex_Date: "12/04/2026", record_Date: "12/04/2026", payment_Date: "01/06/2027", dividend_Rate: 1.48 },
          { symbol: "ACNB", companyName: "ACNB Corporation", dividend_Ex_Date: "12/04/2026", dividend_Rate: 0.32 },
        ]),
      );
    if (url.includes("calendar/dividends")) return new Response(div([]));
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (saved !== undefined) process.env.DATABASE_URL = saved;
});

test("the response shape, read on the fly without the table", async () => {
  const res = await loadCalendar({ from: "2026-12-01", to: "2026-12-31", types: ["macro", "dividend", "opex", "lockup"], tickers: [], weeklies: false, scope: "default", expectedMoves: false, nowMs: NOW });
  assert.deepEqual(Object.keys(res).sort(), ["counts", "events", "fetchedAt", "from", "notes", "scope", "tickers", "to", "types"]);
  assert.deepEqual(
    res.events.map((e) => [e.date, e.type, e.title, e.timeLabel]),
    [
      ["2026-12-04", "macro", "Jobs report (Employment Situation)", "8:30 AM ET"],
      ["2026-12-04", "dividend", "PEP ex-dividend $1.48", null],
      ["2026-12-09", "macro", "FOMC rate decision, with projections", "2:00 PM ET"],
      ["2026-12-10", "macro", "CPI inflation report", "8:30 AM ET"],
      ["2026-12-18", "opex", "Quarterly options expiration", null],
    ],
  );
  // ACNB is not in the S&P 500 and was not asked for.
  assert.deepEqual(res.counts, { macro: 3, dividend: 1, opex: 1 });
  for (const e of res.events) {
    for (const k of ["id", "type", "ticker", "title", "date", "start", "end", "allDay", "timeLabel", "details", "source", "sourceUrl", "status", "color"]) assert.ok(k in e, `${e.id} has ${k}`);
  }
  const fomc = res.events.find((e) => e.id === "macro:fomc:2026-12-09")!;
  assert.equal(fomc.start, "2026-12-09T19:00:00.000Z");
  assert.equal(fomc.status, "confirmed");
  assert.ok(res.notes.some((n) => /DATABASE_URL/.test(n)));
  assert.ok(res.notes.some((n) => /Lock-ups appear once the daily calendar refresh has run/.test(n)));
});

test("asked tickers widen the scope; scope=all drops it", async () => {
  const withAsked = await loadCalendar({ from: "2026-12-04", to: "2026-12-04", types: ["dividend"], tickers: ["ACNB"], weeklies: false, scope: "default", expectedMoves: false, nowMs: NOW });
  assert.deepEqual(withAsked.events.map((e) => e.ticker), ["ACNB", "PEP"]);
  const all = await loadCalendar({ from: "2026-12-04", to: "2026-12-04", types: ["dividend"], tickers: [], weeklies: false, scope: "all", expectedMoves: false, nowMs: NOW });
  assert.equal(all.events.length, 2);
});

test("weekly expirations only when asked", async () => {
  const res = await loadCalendar({ from: "2026-12-20", to: "2026-12-31", types: ["opex"], tickers: [], weeklies: true, scope: "default", expectedMoves: false, nowMs: NOW });
  assert.deepEqual(res.events.map((e) => [e.date, e.title]), [
    ["2026-12-24", "Weekly options expiration"],
    ["2026-12-31", "Weekly options expiration"],
  ]);
  assert.equal(asked.length, 0);
});

test("near-term earnings win over the wide window for the same release", () => {
  const near = [earningsEvent({ ticker: "MRVL", date: "2026-12-01", time: "after_close", status: "confirmed", conflict: false, source: "yahoo" }, "earnings_calendar")];
  const wide = [
    earningsEvent({ ticker: "MRVL", date: "2026-12-02", time: "unknown", status: "estimated", conflict: false, source: "nasdaq" }, "calendar_events"),
    earningsEvent({ ticker: "OKTA", date: "2026-12-01", time: "after_close", status: "confirmed", conflict: false, source: "yahoo" }, "calendar_events"),
  ];
  assert.deepEqual(mergeEarnings(near, wide).map((e) => [e.ticker, e.date, e.details.store]), [
    ["MRVL", "2026-12-01", "earnings_calendar"],
    ["OKTA", "2026-12-01", "calendar_events"],
  ]);
});

test("the expected move details and the browser mapping", () => {
  const e: MarketEvent = earningsEvent({ ticker: "DG", date: "2026-12-03", time: "before_open", status: "confirmed", conflict: false, source: "yahoo" }, "earnings_calendar");
  e.details = {
    ...e.details,
    expectedMove: expectedMoveDetails({
      expected: 0.071,
      low: 0.03,
      high: 0.14,
      low50: 0.045,
      high50: 0.095,
      traders: 0.089,
      when: "Thursday, before the open",
      text: { expected: "7%", low: "5%", high: "10%", traders: "9%", trackMax: "18%", optionsAsOf: "Options as of Nov 27, 12:45 PM ET" },
    } as never),
  };
  assert.equal((e.details.expectedMove as { text: string }).text, "7%");
  assert.match(describeEvent(e), /^BMO\. Falcon expected move 7% \(likely range 5% to 10%\)/);
  const ui = toCalendarEvent(e);
  assert.equal(ui.allDay, true);
  assert.equal(ui.start.getFullYear(), 2026);
  assert.equal(ui.start.getMonth(), 11);
  assert.equal(ui.start.getDate(), 3);
  assert.equal(ui.color, "business");
  assert.equal(ui.location, "DG");
  assert.ok(!/—/.test(describeEvent(e)), "no em dash");
});

test("the URL sorts tickers and leaves out defaults", () => {
  assert.equal(calendarUrl({ from: "2026-12-01", to: "2026-12-31", tickers: ["okta", "ANT", "ANT"] }), "/api/calendar?from=2026-12-01&to=2026-12-31&tickers=ANT%2COKTA");
  assert.equal(calendarUrl({ from: "2026-12-01", to: "2026-12-31", types: ["opex", "macro"], weeklies: true }), "/api/calendar?from=2026-12-01&to=2026-12-31&types=macro%2Copex&weeklies=1");
});

// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/markets/markets.test.ts
// Pure checks of the Markets page's logic; nothing leaves the machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartTabs, marketForTicker, rankMarkets, sessionStatus } from "./exchanges";
import { BRIEF, demoBuyPoints, orderBrief } from "./fixture";
import { weekDays, weekRows } from "./week";
import type { Candle } from "./types";

const at = (iso: string) => Date.parse(iso);

test("a holding's market: Yahoo's exchange code first, then the ticker's suffix, else US", () => {
  assert.equal(marketForTicker("AAPL", "NMS"), "IXIC");
  assert.equal(marketForTicker("JPM", "NYQ"), "SPX");
  assert.equal(marketForTicker("THYAO.IS", null), "XU100");
  assert.equal(marketForTicker("SAP.DE", "GER"), "GDAXI");
  assert.equal(marketForTicker("VOD.L", null), "FTSE");
  assert.equal(marketForTicker("MSFT", null), "SPX");
  assert.equal(marketForTicker("BTC-USD", "CCC"), null);
});

test("the main market is where most of the money is; a list without sizes counts holdings", () => {
  const sized = rankMarkets([
    { ticker: "AAPL", market: "IXIC", value: 5_000 },
    { ticker: "NVDA", market: "IXIC", value: 3_000 },
    { ticker: "THYAO.IS", market: "XU100", value: 12_000 },
    { ticker: "BTC-USD", market: null, value: 50_000 },
  ]);
  assert.deepEqual(sized, ["XU100", "IXIC"]);
  const unsized = rankMarkets([
    { ticker: "AAPL", market: "IXIC", value: null },
    { ticker: "NVDA", market: "IXIC", value: null },
    { ticker: "THYAO.IS", market: "XU100", value: null },
  ]);
  assert.deepEqual(unsized, ["IXIC", "XU100"]);
  assert.deepEqual(rankMarkets([]), []);
});

test("tabs: the main market, the member's others, the defaults, a clicked extra last; no repeats", () => {
  assert.deepEqual(chartTabs("XU100", ["XU100", "IXIC"], "HSI"), ["XU100", "IXIC", "SPX", "DJI", "GDAXI", "FTSE", "N225", "HSI"]);
});

test("US sessions: pre-market countdown, open, holiday", () => {
  assert.equal(sessionStatus("SPX", at("2026-12-21T06:32:00-05:00")).label, "Pre-market · opens in 2h 58m");
  assert.equal(sessionStatus("IXIC", at("2026-12-21T10:00:00-05:00")).state, "open");
  assert.equal(sessionStatus("SPX", at("2026-12-21T02:00:00-05:00")).state, "closed");
  const xmas = sessionStatus("SPX", at("2026-12-25T11:00:00-05:00"));
  assert.equal(xmas.state, "closed");
  assert.equal(xmas.label, "Closed · opens Mon");
});

test("other exchanges run on their own clock", () => {
  // 10:30 in Istanbul on a Monday: open until 18:00.
  const bist = sessionStatus("XU100", at("2026-12-21T10:30:00+03:00"));
  assert.equal(bist.state, "open");
  assert.equal(bist.label, "Open · closes in 7h 30m");
  // Saturday in Tokyo: closed until Monday 09:00.
  assert.equal(sessionStatus("N225", at("2026-12-19T12:00:00+09:00")).label, "Closed · opens Mon");
  // 07:00 London on a Tuesday: opens at 08:00.
  assert.equal(sessionStatus("FTSE", at("2026-12-22T07:00:00Z")).label, "Closed · opens in 1h");
});

test("the brief: the member's holdings first and tagged, then the main market, then the world; no other markets", () => {
  const held = new Set(["XOM"]);
  const items = orderBrief(BRIEF.items, "SPX", held);
  assert.equal(items[0]!.id, "oil-supply");
  assert.equal(items[0]!.yours, "XOM");
  // The US indices share news; BIST or DAX stories stay out for a US investor.
  assert.ok(items.every((i) => ["SPX", "IXIC", "DJI", "global"].includes(i.market) || i.yours));
  assert.equal(items.length, 5);
  assert.ok(orderBrief(BRIEF.items, "IXIC", new Set()).some((i) => i.market === "SPX"));
  const bist = orderBrief(BRIEF.items, "XU100", new Set(["THYAO.IS"]));
  assert.equal(bist[0]!.yours, "THYAO.IS");
  assert.equal(bist[1]!.market, "XU100");
});

test("buy points: the member's names, samples only without a portfolio, none when their holdings are elsewhere", () => {
  const candles: Candle[] = Array.from({ length: 30 }, (_, i) => ({ time: 1000 + i * 60, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
  assert.deepEqual(demoBuyPoints(candles, ["NVDA"], false).map((b) => b.ticker), ["NVDA"]);
  assert.equal(demoBuyPoints(candles, [], true).length, 2);
  assert.equal(demoBuyPoints(candles, [], false).length, 0);
  // Same answer every time, so the points do not jump on a poll.
  assert.deepEqual(demoBuyPoints(candles, ["NVDA"], false), demoBuyPoints(candles, ["NVDA"], false));
});

test("this week: Monday to Friday, holidays, the member's earnings apart from the rest", () => {
  assert.deepEqual(weekDays(at("2026-12-20T12:00:00-05:00")), ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]);
  const days = weekDays(at("2026-12-22T12:00:00-05:00"));
  const ev = (ticker: string, date: string) =>
    ({ id: `earnings:${ticker}:${date}`, type: "earnings", ticker, title: `${ticker} earnings`, date, start: date, end: date, allDay: true, timeLabel: "AMC", details: {}, source: "", sourceUrl: null, status: "confirmed", color: "business" }) as never;
  const rows = weekRows([ev("MU", "2026-12-21"), ev("PAYX", "2026-12-22"), ev("NKE", "2026-12-22")], days, new Set(["MU"]));
  assert.deepEqual(
    rows.map((r) => [r.date, r.kind, r.tickers.join(",")]),
    [
      ["2026-12-21", "earnings", "MU"],
      ["2026-12-22", "earnings", "PAYX,NKE"],
      ["2026-12-24", "early", ""],
      ["2026-12-25", "closed", ""],
    ],
  );
  assert.equal(rows[0]!.time, "after close");
  assert.equal(rows[3]!.text, "Market closed · Christmas");
});

test("This week's New York times move to the viewer's clock", async () => {
  const { etToLocal } = await import("./week");
  const ist = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
  assert.equal(etToLocal("2026-12-24", "Early close · 1:00 PM ET", ist), "Early close · 21:00");
  // July: New York on daylight time, so 8:30 AM ET is 15:30 in Istanbul.
  assert.equal(etToLocal("2026-07-15", "8:30 AM ET", ist), "15:30");
  assert.equal(etToLocal("2026-12-24", "Before open", ist), "Before open");
});

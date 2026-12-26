// The Short Interest refresh: FINRA row parsing, symbol spelling, days to cover, percent of shares outstanding,
// passed-in volume with listing cutoffs, SEC frames periods, and the records built from them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { collectShortInterest } from "../src/sources/short-interest/collect.ts";
import {
  averageVolume,
  buildRecords,
  changeVsPrior,
  daysToCover,
  framePeriods,
  normalizeSymbol,
  parseFinraRow,
  parseFinraRows,
  pctOfShares,
  sharesAgree,
  sharesAt,
  type FinraRow,
} from "../src/sources/short-interest/math.ts";

// Copied from FINRA's API answer (settlement 2026-11-13), trimmed to the fields read.
const GME: FinraRow = {
  stockSplitFlag: null,
  previousShortPositionQuantity: 42393750,
  averageDailyVolumeQuantity: 5977827,
  issueName: "GameStop Corp. Class A",
  currentShortPositionQuantity: 41054446,
  settlementDate: "2026-11-13",
  marketClassCode: "NYSE",
  symbolCode: "GME",
  daysToCoverQuantity: 6.87,
  revisionFlag: null,
};

test("FINRA row: numbers, flags, and FINRA's own days to cover", () => {
  const p = parseFinraRow(GME)!;
  assert.equal(p.symbol, "GME");
  assert.equal(p.settlementDate, "2026-11-13");
  assert.equal(p.sharesShort, 41054446);
  assert.equal(p.prev, 42393750);
  assert.equal(p.adv, 5977827);
  assert.equal(p.dtc, 6.87);
  assert.equal(p.split, false);
  assert.equal(p.revised, false);
  assert.deepEqual(parseFinraRow({ ...GME, stockSplitFlag: "S", revisionFlag: "R" })!.split, true);
  assert.deepEqual(parseFinraRow({ ...GME, revisionFlag: "R" })!.revised, true);
});

test("FINRA row: no volume means no days to cover (FINRA writes 999.99)", () => {
  const p = parseFinraRow({ ...GME, averageDailyVolumeQuantity: 0, daysToCoverQuantity: 999.99 })!;
  assert.equal(p.adv, 0);
  assert.equal(p.dtc, null);
});

test("FINRA row: string numbers parse; missing symbol, date or position is dropped", () => {
  assert.equal(parseFinraRow({ ...GME, currentShortPositionQuantity: "1200" })!.sharesShort, 1200);
  assert.equal(parseFinraRow({ ...GME, symbolCode: "" }), null);
  assert.equal(parseFinraRow({ ...GME, settlementDate: "Nov 13" }), null);
  assert.equal(parseFinraRow({ ...GME, currentShortPositionQuantity: null }), null);
  assert.equal(parseFinraRow({ ...GME, currentShortPositionQuantity: -5 }), null);
  assert.equal(parseFinraRow({ ...GME, previousShortPositionQuantity: null })!.prev, null);
});

test("FINRA rows: OTC left out, one row per symbol", () => {
  const rows = parseFinraRows([GME, { ...GME, currentShortPositionQuantity: 1 }, { ...GME, symbolCode: "AAALF", marketClassCode: "OTC" }, { ...GME, symbolCode: "AAPL", marketClassCode: "NNM" }]);
  assert.deepEqual(rows.map((r) => [r.symbol, r.sharesShort]), [["GME", 41054446], ["AAPL", 41054446]]);
});

test("symbols: FINRA's BRKB is BRK-B when that is a known ticker; real four-letter tickers stay", () => {
  const known = new Set(["BRK-A", "BRK-B", "BRKR", "GOOGL"]);
  assert.equal(normalizeSymbol("BRKB", known), "BRK-B");
  assert.equal(normalizeSymbol("BRKA", known), "BRK-A");
  assert.equal(normalizeSymbol("BRKR", known), "BRKR");
  assert.equal(normalizeSymbol("GOOGL", known), "GOOGL");
  assert.equal(normalizeSymbol("XYZW", known), "XYZW");
  assert.equal(normalizeSymbol("BRK.B", known), "BRK-B");
  assert.equal(normalizeSymbol("F", known), "F");
});

test("days to cover: shares short / average daily volume, 2 decimals", () => {
  assert.equal(daysToCover(41054446, 5977827), 6.87);
  assert.equal(daysToCover(1_000_000, 300_000), 3.33);
  assert.equal(daysToCover(1_000_000, 0), null);
  assert.equal(daysToCover(1_000_000, null), null);
  assert.equal(daysToCover(0, 10), 0);
});

test("percent of shares outstanding: 2 decimals; none without shares or above 100%", () => {
  assert.equal(pctOfShares(41054446, 504500990), 8.14);
  assert.equal(pctOfShares(143471087, 14532182000), 0.99);
  assert.equal(pctOfShares(5, 0), null);
  assert.equal(pctOfShares(5, null), null);
  assert.equal(pctOfShares(200, 100), null);
  assert.equal(pctOfShares(100, 100), 100);
});

test("change against the prior cycle", () => {
  assert.deepEqual(changeVsPrior(41054446, 42393750), { change: -1339304, changePct: -3.16 });
  assert.deepEqual(changeVsPrior(500, 0), { change: 500, changePct: null });
  assert.deepEqual(changeVsPrior(500, null), { change: null, changePct: null });
});

test("SEC count against Nasdaq's implied shares: within 2x either way", () => {
  assert.equal(sharesAgree(100, 150), true);
  assert.equal(sharesAgree(100, 40), false); // a 1-for-5 reverse split after the cover page
  assert.equal(sharesAgree(500, 100), false); // ordinary shares behind 5-to-1 ADS
  assert.equal(sharesAgree(null, 100), true);
});

test("average volume: the last 20 bars up to the settlement date, none before the listing start", () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, volume: i < 10 ? 1_000_000 : 100 }));
  // Bars 11..30 are the last 20 up to 10-30: all 100.
  assert.equal(averageVolume(bars, "2026-10-30"), 100);
  // Up to 10-15: bars 1..15, the last 20 are all of them: (10 x 1e6 + 5 x 100) / 15.
  assert.equal(averageVolume(bars, "2026-10-15"), Math.round((10_000_000 + 500) / 15));
  // The listing started 10-11: the earlier security's heavy volume is left out.
  assert.equal(averageVolume(bars, "2026-10-15", 20, "2026-10-11"), null); // 5 bars, under half the window
  assert.equal(averageVolume(bars, "2026-10-30", 20, "2026-10-11"), 100);
});

test("shares at a date: the latest cover page on or before it, not too old", () => {
  const facts = [
    { end: "2026-04-20", val: 100, loc: "US-TX" },
    { end: "2026-07-21", val: 110, loc: "US-TX" },
    { end: "2026-10-23", val: 120, loc: "US-TX" },
  ];
  assert.equal(sharesAt(facts, "2026-11-13")!.val, 120);
  assert.equal(sharesAt(facts, "2026-10-15")!.val, 110);
  assert.equal(sharesAt(facts, "2026-01-01"), null);
  assert.equal(sharesAt(facts, "2027-12-31"), null);
});

test("SEC frames periods: this quarter and back", () => {
  assert.deepEqual(framePeriods("2026-12-02", 6), ["CY2026Q4I", "CY2026Q3I", "CY2026Q2I"]);
  assert.deepEqual(framePeriods("2026-01-15", 3), ["CY2026Q1I", "CY2025Q4I"]);
});

test("records: FINRA's days to cover, SEC percent for single-class US filers, our volume when FINRA has none", () => {
  const positions = parseFinraRows([
    GME,
    { ...GME, symbolCode: "GOOGL", issueName: "Alphabet Class A", marketClassCode: "NNM" },
    { ...GME, symbolCode: "GOOG", issueName: "Alphabet Class C", marketClassCode: "NNM" },
    { ...GME, symbolCode: "BABA", issueName: "Alibaba", averageDailyVolumeQuantity: 0, daysToCoverQuantity: 999.99 },
    { ...GME, symbolCode: "BRKB", issueName: "Berkshire Class B" },
  ]);
  const shares = new Map([
    ["1326380", [{ end: "2026-09-03", val: 504500990, loc: "US-TX" }]],
    ["1652044", [{ end: "2026-10-28", val: 12_000_000_000, loc: "US-CA" }]],
    ["1577552", [{ end: "2026-03-31", val: 1858037427, loc: "HK-" }]],
  ]);
  const cikOf = new Map([["GME", "1326380"], ["GOOGL", "1652044"], ["GOOG", "1652044"], ["BABA", "1577552"], ["BRK-B", "1067983"]]);
  const tickersOfCik = new Map([["1326380", ["GME"]], ["1652044", ["GOOGL", "GOOG"]], ["1577552", ["BABA"]], ["1067983", ["BRK-B", "BRK-A"]]]);
  const bars = Array.from({ length: 20 }, (_, i) => ({ date: `2026-10-${String(i + 10).padStart(2, "0")}`, volume: 4_105_444 }));
  const recs = buildRecords(positions, { known: new Set(cikOf.keys()), cikOf, tickersOfCik, shares, volumes: new Map([["BABA", { bars, listedFrom: null }]]) });
  const by = new Map(recs.map((r) => [r.ticker, r]));

  assert.equal(by.get("GME")!.dtc, 6.87);
  assert.equal(by.get("GME")!.advSource, "finra");
  assert.equal(by.get("GME")!.pct, 8.14);
  assert.equal(by.get("GME")!.sharesAsOf, "2026-09-03");
  // Two listed classes of one company: SEC's single count covers both.
  assert.equal(by.get("GOOGL")!.pct, null);
  // A non-US filer counts ordinary shares, not the ADS listed here; FINRA had no volume, so ours.
  assert.equal(by.get("BABA")!.pct, null);
  assert.equal(by.get("BABA")!.advSource, "daily_volume_20d");
  assert.equal(by.get("BABA")!.adv, 4_105_444);
  assert.equal(by.get("BABA")!.dtc, 10);
  // FINRA's BRKB under the repo spelling; no frames value (multi-class), so no percent.
  assert.ok(by.has("BRK-B"));
  assert.equal(by.get("BRK-B")!.pct, null);
});

test("collectShortInterest: skips the dates it is given except the two latest, and hands back every date", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const dates = ["2026-10-30", "2026-11-13", "2026-11-30"];
  const read: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("company_tickers")) return Response.json({ 0: { cik_str: 1, ticker: "AAPL" } });
    if (String(url).includes("frames")) return Response.json({ data: [] });
    const body = JSON.parse(String(init?.body)) as { fields: string[]; compareFilters: { fieldName: string; fieldValue: string }[] };
    if (body.fields.length === 1) return Response.json(dates.map((settlementDate) => ({ settlementDate })));
    const date = body.compareFilters.find((c) => c.fieldName === "settlementDate")!.fieldValue;
    read.push(date);
    const row = (symbolCode: string) => ({ symbolCode, issueName: symbolCode, marketClassCode: "NNM", settlementDate: date, currentShortPositionQuantity: 100, previousShortPositionQuantity: 90, averageDailyVolumeQuantity: 50, daysToCoverQuantity: 2 });
    return Response.json([row("AAPL"), row("MSFT")]);
  }) as typeof fetch;
  const r = await collectShortInterest({ periods: 3, have: ["2026-10-30", "2026-11-13"], tickers: ["AAPL"] });
  assert.deepEqual(read, ["2026-11-13", "2026-11-30"]);
  assert.deepEqual(r.rows.map((x) => [x.ticker, x.settlementDate]), [["AAPL", "2026-11-13"], ["AAPL", "2026-11-30"]]);
  assert.deepEqual(r.next.dates, dates);
});

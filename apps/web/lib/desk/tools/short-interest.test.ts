import assert from "node:assert/strict";
import test from "node:test";
import { finraSymbol, historyFromFinra } from "@/lib/short-interest/server";
import type { ShortHistory, ShortResponse, ShortRow } from "@/lib/short-interest/types";
import { fieldSource, sourceOf } from "../citations";
import { deskToolCommand } from "./command";
import { CHANGE_LABEL, PCT_LABEL, finraPublicationDate, shortScreenResult, shortTickerResult, shortTiming } from "./short-interest";
import { ToolError } from "./util";

const row = (over: Partial<ShortRow> = {}): ShortRow => ({
  ticker: "GME",
  name: "GameStop Corp.",
  sharesShort: 41_054_446,
  prev: 42_393_750,
  change: -1_339_304,
  changePct: -3.16,
  pct: 8.14,
  sharesOutstanding: 504_500_990,
  sharesAsOf: "2026-09-03",
  dtc: 6.87,
  adv: 5_977_827,
  advSource: "finra",
  price: 22.1,
  split: false,
  revised: false,
  ...over,
});

const history: ShortHistory = {
  ticker: "GME",
  source: "live",
  name: "GameStop Corp. Class A",
  market: "NYSE",
  rows: [
    { settlementDate: "2026-11-13", sharesShort: 41_054_446, prev: 42_393_750, change: -1_339_304, changePct: -3.16, dtc: 6.87, adv: 5_977_827, split: false, revised: false },
    { settlementDate: "2026-10-30", sharesShort: 42_393_750, prev: 48_031_618, change: -5_637_868, changePct: -11.74, dtc: 5.25, adv: 8_081_326, split: false, revised: false },
  ],
};

const data = { settlementDate: "2026-11-13", source: "cache" as const, fetchedAt: "2026-12-02T17:17:09.815Z", notes: [] };

test("FINRA publication date: seven NYSE sessions after settlement", () => {
  assert.equal(finraPublicationDate("2026-11-13"), "2026-11-24");
  // Thanksgiving (2026-11-26) is not a session.
  assert.equal(finraPublicationDate("2026-11-20"), "2026-12-02");
  assert.equal(finraPublicationDate("2026-11-30"), "2026-12-09");
  const t = shortTiming("2026-11-13", "2026-12-02");
  assert.equal(t.daysSinceSettlement, 19);
  assert.match(t.lag, /twice a month/);
});

test("one ticker: latest figures, history, timing and per-field sources", () => {
  const r = shortTickerResult("GME", row(), data, history, "2026-12-02");
  assert.equal(r.ticker, "GME");
  assert.equal(r.settlementDate, "2026-11-13");
  assert.equal(r.publicationDate, "2026-11-24");
  assert.equal(r.latest.sharesShort, 41_054_446);
  assert.equal(r.latest.priorSharesShort, 42_393_750);
  assert.equal(r.latest.daysToCover, 6.87);
  assert.equal(r.latest.pctOfSharesOutstanding, 8.14);
  assert.equal(r.history.length, 2);
  assert.deepEqual(Object.keys(r.history[0]!), ["settlementDate", "sharesShort", "change", "changePct", "daysToCover", "avgDailyVolume"]);
  assert.match(r.source.label, /^FINRA consolidated short interest, settlement 2026-11-13$/);
  assert.match(r.terms, /FINRA is the owner and source/);
  assert.equal(r.notes, undefined);

  // Citations: FINRA's figures read FINRA; the % reads Falcon's computation from FINRA and SEC.
  const base = sourceOf("short_interest", { ticker: "GME" }, r);
  assert.match(base.label, /^FINRA/);
  assert.equal(base.as_of, "2026-11-13");
  assert.match(fieldSource(r, "latest.sharesShort", base).label, /^FINRA/);
  assert.match(fieldSource(r, "latest.daysToCover", base).label, /^FINRA/);
  assert.match(fieldSource(r, "history[1].daysToCover", base).label, /^FINRA/);
  assert.equal(fieldSource(r, "latest.pctOfSharesOutstanding", base).label, PCT_LABEL);
  assert.match(PCT_LABEL, /^Computed by Falcon from FINRA and SEC/);
  assert.equal(fieldSource(r, "latest.changePct", base).label, CHANGE_LABEL);
  assert.equal(fieldSource(r, "history[0].changePct", base).label, CHANGE_LABEL);
});

test("one ticker: no % of shares, our volume, and FINRA's rows when Falcon's list lacks it", () => {
  const multi = shortTickerResult("GOOGL", row({ ticker: "GOOGL", pct: null, sharesOutstanding: null, sharesAsOf: null }), data, null, "2026-12-02");
  assert.equal(multi.latest.pctOfSharesOutstanding, null);
  assert.match(multi.notes!.join(" "), /multi-class/);
  assert.match(multi.historyNote, /No history/);

  const ours = shortTickerResult("XYZ", row({ ticker: "XYZ", advSource: "prices_daily_20d" }), data, null, "2026-12-02");
  const base = sourceOf("short_interest", {}, ours);
  assert.match(fieldSource(ours, "latest.daysToCover", base).label, /^Computed by Falcon from FINRA shares short and Falcon/);

  const etf = shortTickerResult("SPY", null, data, { ...history, ticker: "SPY" }, "2026-12-02");
  assert.equal(etf.settlementDate, "2026-11-13");
  assert.equal(etf.latest.sharesShort, 41_054_446);
  assert.equal(etf.latest.pctOfSharesOutstanding, null);
  assert.match(etf.notes!.join(" "), /FINRA's own rows/);

  assert.throws(() => shortTickerResult("ZZZZ", null, data, { ...history, rows: [] }, "2026-12-02"), ToolError);
});

test("a screen: rank, sort text, filters and sources", () => {
  const res: ShortResponse = {
    settlementDate: "2026-11-13",
    source: "cache",
    fetchedAt: "2026-12-02T17:17:09.815Z",
    sort: "dtc",
    order: "desc",
    universe: "sp500",
    minPrice: 1,
    minVolume: 200_000,
    total: 503,
    offset: 0,
    limit: 2,
    rows: [row({ ticker: "BRK-B", dtc: 9.1 }), row({ ticker: "IPSC", advSource: "prices_daily_20d", pct: null })],
    notes: ["Local cache from 2026-12-02 (development)"],
  };
  const r = shortScreenResult(res, "2026-12-02");
  assert.equal(r.sortedBy, "days to cover, highest first");
  assert.equal(r.universe, "S&P 500");
  assert.equal(r.matching, 503);
  assert.deepEqual(r.rows.map((x) => [x.rank, x.ticker]), [[1, "BRK.B"], [2, "IPSC"]]);
  assert.equal("advSource" in r.rows[0]!, false);
  assert.equal(r.rows[1]!.advSource, "prices_daily_20d");
  assert.equal(r.publicationDate, "2026-11-24");
  const base = sourceOf("short_interest", {}, r);
  assert.match(fieldSource(r, "rows[0].daysToCover", base).label, /^FINRA/);
  assert.match(fieldSource(r, "rows[1].daysToCover", base).label, /^Computed by Falcon/);
  assert.equal(fieldSource(r, "rows[0].pctOfSharesOutstanding", base).label, PCT_LABEL);
});

test("FINRA history rows: one per settlement date, newest first, exchange rows preferred", () => {
  const raw = [
    { symbolCode: "GME", settlementDate: "2026-10-30", marketClassCode: "NYSE", currentShortPositionQuantity: 42393750, previousShortPositionQuantity: 48031618, averageDailyVolumeQuantity: 8081326, daysToCoverQuantity: 5.25 },
    { symbolCode: "GME", settlementDate: "2026-11-13", marketClassCode: "OTC", currentShortPositionQuantity: 1, previousShortPositionQuantity: 1, averageDailyVolumeQuantity: 0, daysToCoverQuantity: 999.99 },
    { symbolCode: "GME", settlementDate: "2026-11-13", marketClassCode: "NYSE", currentShortPositionQuantity: 41054446, previousShortPositionQuantity: 42393750, averageDailyVolumeQuantity: 5977827, daysToCoverQuantity: 6.87, revisionFlag: "R" },
    { symbolCode: "GME", settlementDate: "bad" },
  ];
  const h = historyFromFinra(raw, 12);
  assert.equal(h.market, "NYSE");
  assert.deepEqual(h.rows.map((r) => r.settlementDate), ["2026-11-13", "2026-10-30"]);
  assert.equal(h.rows[0]!.dtc, 6.87);
  assert.equal(h.rows[0]!.changePct, -3.16);
  assert.equal(h.rows[0]!.revised, true);
  assert.equal(historyFromFinra(raw, 1).rows.length, 1);
  assert.equal(finraSymbol("BRK-B"), "BRKB");
  assert.equal(finraSymbol("brk.b"), "BRKB");
});

test("commands: /short TICKER, /short screens", () => {
  assert.equal(deskToolCommand("short_interest", { ticker: "gme" }).cmd, "/short GME");
  assert.equal(deskToolCommand("short_interest", {}).cmd, "/short");
  assert.equal(deskToolCommand("short_interest", { sort: "pct_shares_out", universe: "sp500" }).cmd, "/short --sort pct_shares_out --universe sp500");
  assert.equal(deskToolCommand("short_interest", { sort: "change", order: "asc" }).cmd, "/short --sort change --asc");
});

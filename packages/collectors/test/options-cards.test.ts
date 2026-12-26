import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exitSession, impliedAbsMovePct, impliedMoveFor, ivForWindow, optionsBlock, type TickerOptions } from "../src/sources/options/cards.ts";
import { pickSnapshot } from "../src/sources/options/chains.ts";

describe("snapshot choice", () => {
  it("picks the latest session's 15:45 ET at least 15 minutes old and inside the data", () => {
    // Sunday: Friday's close.
    assert.equal(pickSnapshot(Date.parse("2026-11-15T11:00:00Z"), null)?.date, "2026-11-13");
    // Monday 11:00 UTC (06:00 ET): still Friday.
    assert.equal(pickSnapshot(Date.parse("2026-11-16T11:00:00Z"), null)?.date, "2026-11-13");
    // Monday 22:30 UTC: Monday's 15:45 ET.
    const mon = pickSnapshot(Date.parse("2026-11-16T22:30:00Z"), null)!;
    assert.equal(mon.date, "2026-11-16");
    assert.equal(new Date(mon.asOfMs).toISOString(), "2026-11-16T20:45:00.000Z");
    // ...unless Databento's range ends before it.
    assert.equal(pickSnapshot(Date.parse("2026-11-16T22:30:00Z"), Date.parse("2026-11-16T20:00:00Z"))?.date, "2026-11-13");
    // Day after Thanksgiving closes early: 12:45 ET.
    const bf = pickSnapshot(Date.parse("2026-11-27T22:00:00Z"), null)!;
    assert.equal(bf.date, "2026-11-27");
    assert.equal(bf.minute, 12 * 60 + 45);
  });
});

const T: TickerOptions = {
  ticker: "KLAC",
  date: "2026-11-13",
  asOf: "2026-11-13T20:45:00.000Z",
  spot: 151.38,
  spotSource: "itch",
  atmIv30: 0.631,
  skew: 0.034,
  cpSpread: -0.0376,
  beta: 1.5,
  vix: 0.18,
  term: [
    { expiration: "2026-11-20", days: 7, iv: 0.65 },
    { expiration: "2026-12-18", days: 35, iv: 0.62 },
    { expiration: "2027-01-15", days: 63, iv: 0.6 },
  ],
};

describe("options block", () => {
  it("windows end on the L-th session after the snapshot; the first expiry on or after it is used", () => {
    assert.equal(exitSession("2026-11-13", 5), "2026-11-20");
    // Thanksgiving (Nov 26) is skipped.
    assert.equal(exitSession("2026-11-20", 5), "2026-11-30");
    assert.equal(ivForWindow(T.term, "2026-11-13", 5)?.expiration, "2026-11-20");
    assert.equal(ivForWindow(T.term, "2026-11-13", 20)?.expiration, "2026-12-18");
    assert.equal(ivForWindow(T.term, "2026-11-13", 60), null);
  });

  it("raw and market-adjusted implied moves follow the study's definition (matched units)", () => {
    const m5 = impliedMoveFor(T, 5)!;
    assert.equal(m5.rawPct, Math.round(impliedAbsMovePct(0.65, 5) * 100) / 100);
    assert.equal(m5.marketAdjustedPct, Math.round(impliedAbsMovePct(0.65, 5, 1.5, 0.18) * 100) / 100);
    // sqrt(0.65^2 - 1.5^2 0.18^2) sqrt(5/252) sqrt(2/pi)
    assert.ok(Math.abs(m5.marketAdjustedPct! - Math.sqrt(0.65 ** 2 - 0.27 ** 2) * Math.sqrt(5 / 252) * Math.sqrt(2 / Math.PI) * 100) < 0.006);
    assert.ok(m5.marketAdjustedPct! < m5.rawPct);
    // No beta: no market-adjusted number. The market part as large as the whole: null, not 0.
    assert.equal(impliedMoveFor({ ...T, beta: null }, 5)!.marketAdjustedPct, null);
    assert.equal(impliedMoveFor({ ...T, beta: 4 }, 5)!.marketAdjustedPct, null);
  });

  it("block: rounded, in vol points", () => {
    const b = optionsBlock(T);
    assert.equal(b.source, "OPRA via Databento");
    assert.equal(b.atmIv, 63.1);
    assert.equal(b.skew, 3.4);
    assert.equal(b.cpSpread, -3.8);
    assert.equal(b.vix, 18);
  });
});

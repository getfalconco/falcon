import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nyseSessions } from "../src/study/abnormal.ts";
import { MIN_HISTORY, TRAILING_SESSIONS, benzingaCorrected, quantile, reactionDayOf, reactionMove, ruleScore, sessionAbnormal, type Series } from "../src/news/missed-movers.ts";

describe("missed movers: percentile", () => {
  it("is linear between order statistics (type 7)", () => {
    assert.equal(quantile([1, 2, 3, 4, 5], 0), 1);
    assert.equal(quantile([1, 2, 3, 4, 5], 1), 5);
    assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
    // h = 4 * 0.95 = 3.8: 4 + 0.8 * (5 - 4)
    assert.ok(Math.abs(quantile([1, 2, 3, 4, 5], 0.95)! - 4.8) < 1e-12);
    assert.equal(quantile([7], 0.95), 7);
    assert.equal(quantile([], 0.95), null);
    assert.equal(quantile([1, 2], 1.5), null);
  });
});

// A synthetic stock against a flat ETF: the stock's close-to-close return on each session is its AR.
const SESSIONS = nyseSessions("2025-09-01", "2026-12-31");
const DAY = "2026-12-07";
const DAY_I = SESSIONS.indexOf(DAY);

/** Closes giving the AR `arOf(k)` on session k, an ETF at 100 throughout. */
function build(arOf: (k: number) => number | null, upTo = SESSIONS.length - 1): { stock: Series & { close: Map<string, number> }; etf: Series } {
  const close = new Map<string, number>();
  const etf = new Map<string, number>();
  let p = 100;
  for (let k = 0; k <= upTo; k++) {
    const r = k === 0 ? 0 : arOf(k);
    if (r === null) continue;
    p *= 1 + r;
    close.set(SESSIONS[k]!, p);
    etf.set(SESSIONS[k]!, 100);
  }
  return { stock: { close, splits: new Set() }, etf: { close: etf, splits: new Set() } };
}

/** History of |AR| 1% on most sessions and 4% on every 20th; -6% on the reaction day. */
const pattern = (k: number) => (k === DAY_I ? -0.06 : k % 20 === 0 ? 0.04 : k % 2 ? 0.01 : -0.01);

describe("missed movers: threshold", () => {
  it("compares the reaction-day |AR| with the 95th percentile of the trailing |AR|", () => {
    const { stock, etf } = build(pattern);
    const m = reactionMove(stock, etf, SESSIONS, DAY, "2026-12-31");
    assert.equal(m.status, "ok");
    assert.equal(m.n, TRAILING_SESSIONS);
    assert.ok(Math.abs(m.ar! + 0.06) < 1e-9);
    // Trailing |AR|: 1% on 237 or 238 sessions, 4% on 12 or 13: the 95th percentile sits between 1% and 4%.
    const abs: number[] = [];
    for (let k = DAY_I - TRAILING_SESSIONS; k < DAY_I; k++) abs.push(Math.abs(pattern(k)));
    assert.ok(Math.abs(m.threshold! - quantile(abs.sort((a, b) => a - b), 0.95)!) < 1e-9);
    assert.equal(m.large, true);
    assert.ok(m.sigma! < -2);
    assert.equal(m.rank, 1);
  });

  it("is strict: an |AR| equal to the threshold is not large", () => {
    // Closes alternate 100 and 102 (102 on the reaction day), the ETF is flat: half the trailing |AR| are 102/100 - 1,
    // so the 95th percentile is exactly that, and the same move on the reaction day does not exceed it.
    const close = new Map(SESSIONS.slice(0, DAY_I + 1).map((d, k) => [d, (DAY_I - k) % 2 ? 100 : 102]));
    const flat = new Map(SESSIONS.map((d) => [d, 100]));
    const m = reactionMove({ close, splits: new Set() }, { close: flat, splits: new Set() }, SESSIONS, DAY, "2026-12-31");
    assert.equal(m.threshold, 102 / 100 - 1);
    assert.equal(m.ar, 102 / 100 - 1);
    assert.equal(m.large, false);
  });

  it("uses only sessions before the reaction day (point in time)", () => {
    const base = build(pattern);
    // Wild moves after the reaction day change nothing.
    const later = build((k) => (k > DAY_I ? 0.5 : pattern(k)));
    const a = reactionMove(base.stock, base.etf, SESSIONS, DAY, "2026-12-31");
    const b = reactionMove(later.stock, later.etf, SESSIONS, DAY, "2026-12-31");
    assert.deepEqual(a, b);
    // The reaction day's own AR is not in its history: a huge one stays large.
    const huge = build((k) => (k === DAY_I ? 0.9 : pattern(k)));
    const h = reactionMove(huge.stock, huge.etf, SESSIONS, DAY, "2026-12-31");
    assert.equal(h.threshold, a.threshold);
    assert.equal(h.large, true);
    // Sessions older than the trailing window do not count.
    const old = build((k) => (k < DAY_I - TRAILING_SESSIONS ? 0.5 : pattern(k)));
    assert.equal(reactionMove(old.stock, old.etf, SESSIONS, DAY, "2026-12-31").threshold, a.threshold);
  });

  it("needs MIN_HISTORY usable sessions, else insufficient history", () => {
    // MIN_HISTORY priced sessions before the day give MIN_HISTORY - 1 returns: one short.
    const short = build((k) => (k < DAY_I - MIN_HISTORY ? null : pattern(k)));
    const m = reactionMove(short.stock, short.etf, SESSIONS, DAY, "2026-12-31");
    assert.equal(m.n, MIN_HISTORY - 1);
    assert.equal(m.status, "insufficient_history");
    assert.equal(m.large, false);
    assert.equal(m.threshold, null);
    const enough = build((k) => (k < DAY_I - MIN_HISTORY - 1 ? null : pattern(k)));
    const e = reactionMove(enough.stock, enough.etf, SESSIONS, DAY, "2026-12-31");
    assert.equal(e.status, "ok");
    assert.equal(e.n, MIN_HISTORY);
  });

  it("drops split sessions from the history, skips a split on the reaction day, waits for prices", () => {
    const { stock, etf } = build(pattern);
    const splitDay = SESSIONS[DAY_I - 30]!;
    const withSplit: Series = { close: stock.close, splits: new Set([splitDay]) };
    const m = reactionMove(withSplit, etf, SESSIONS, DAY, "2026-12-31");
    assert.equal(m.n, TRAILING_SESSIONS - 1);
    assert.equal(sessionAbnormal(withSplit, etf, SESSIONS, DAY_I - 30), null);
    assert.equal(reactionMove({ close: stock.close, splits: new Set([DAY]) }, etf, SESSIONS, DAY, "2026-12-31").status, "split");
    assert.equal(reactionMove({ close: stock.close, splits: new Set() }, { close: etf.close, splits: new Set([DAY]) }, SESSIONS, DAY, "2026-12-31").status, "split");
    assert.equal(reactionMove(stock, etf, SESSIONS, DAY, "2026-12-04").status, "pending");
    const gap = new Map(stock.close);
    gap.delete(DAY);
    assert.equal(reactionMove({ close: gap, splits: new Set() }, etf, SESSIONS, DAY, "2026-12-31").status, "no_price");
  });

  it("AR is the stock's close-to-close return minus the ETF's", () => {
    const s: Series = { close: new Map([["2026-12-04", 100], ["2026-12-07", 93.27]]), splits: new Set() };
    const e: Series = { close: new Map([["2026-12-04", 160.81], ["2026-12-07", 157.23]]), splits: new Set() };
    const i = SESSIONS.indexOf("2026-12-07");
    assert.equal(SESSIONS[i - 1], "2026-12-04");
    assert.ok(Math.abs(sessionAbnormal(s, e, SESSIONS, i)! - (-0.0673 - (157.23 / 160.81 - 1))) < 1e-9);
  });
});

describe("missed movers: reaction day", () => {
  it("is the first NYSE session whose close comes after the story time", () => {
    // Saturday 2026-12-06: Monday.
    assert.equal(reactionDayOf("2026-12-06T13:05:25Z"), "2026-12-07");
    // Before Monday's open, and during the session: that day.
    assert.equal(reactionDayOf("2026-12-07T13:00:00Z"), "2026-12-07");
    assert.equal(reactionDayOf("2026-12-07T20:59:59Z"), "2026-12-07");
    // At or after the 16:00 New York close (21:00 UTC in December): the next session.
    assert.equal(reactionDayOf("2026-12-07T21:00:00Z"), "2026-12-08");
    assert.equal(reactionDayOf("2026-12-04T21:30:00Z"), "2026-12-07");
    // Christmas Eve closes at 13:00 New York; Christmas is a holiday.
    assert.equal(reactionDayOf("2026-12-24T17:59:00Z"), "2026-12-24");
    assert.equal(reactionDayOf("2026-12-24T18:30:00Z"), "2026-12-28");
    // Summer time: the close is 20:00 UTC.
    assert.equal(reactionDayOf("2026-07-01T19:59:00Z"), "2026-07-01");
    assert.equal(reactionDayOf("2026-07-01T20:01:00Z"), "2026-07-02");
    assert.equal(reactionDayOf("not a time"), null);
  });

  it("moves Benzinga times stored 4 hours early, and nothing else", () => {
    const bz = { kind: "news", source: "Benzinga", eventAt: "2026-12-09T17:15:00Z", eventAtBasis: "published_at", publishedAt: "2026-12-09T17:15:00Z", ingestedAt: "2026-12-09T21:40:00Z" };
    // Broadcom's results after the close: stored 17:15 UTC, really 21:15 UTC; the reaction day moves to the next session.
    assert.deepEqual(benzingaCorrected(bz), { measureAt: "2026-12-09T21:15:00.000Z", corrected: true });
    assert.equal(reactionDayOf(benzingaCorrected(bz).measureAt), "2026-12-10");
    assert.equal(reactionDayOf(bz.publishedAt), "2026-12-09");
    // Ingested within 4 hours of its stored time: already corrected at ingestion.
    assert.deepEqual(benzingaCorrected({ ...bz, ingestedAt: "2026-12-09T17:20:00Z" }), { measureAt: "2026-12-09T17:15:00.000Z", corrected: false });
    // Other sources and filings keep their times.
    assert.equal(benzingaCorrected({ ...bz, source: "Yahoo" }).corrected, false);
    assert.equal(benzingaCorrected({ ...bz, kind: "filing" }).corrected, false);
    // An event time from elsewhere stays; the measure time is the earlier of the two.
    assert.deepEqual(benzingaCorrected({ ...bz, eventAtBasis: "text", eventAt: "2026-12-09T19:00:00Z" }), { measureAt: "2026-12-09T19:00:00.000Z", corrected: true });
  });
});

describe("missed movers: rule score", () => {
  it("counts hits, precision over measurable, recall over the list, extra per day", () => {
    const r = ruleScore(new Set(["a", "b", "c", "d"]), new Set(["a", "b", "c"]), new Set(["a", "x", "y", "z"]), 2);
    assert.deepEqual(r, { promoted: 4, perDay: 2, evaluable: 3, hits: 1, extraPerDay: 1.5, precision: 1 / 3, recall: 0.25 });
    assert.equal(ruleScore(new Set(), new Set(), new Set(), 0).precision, null);
  });
});

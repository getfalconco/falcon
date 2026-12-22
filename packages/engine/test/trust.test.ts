/**
 * The rules that decide which cards a trader sees (README, "What reaches
 * the user"): weak signals, the record as a count, priced in, and
 * Opportunities eligibility.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cardConfidence,
  cardConfidenceOf,
  cardPricedIn,
  isWeakSignal,
  opportunityCard,
  recordLabel,
  splitWeakSignals,
  topConfidence,
  type Confidence,
  type RippleCard,
  type RippleHistory,
  type RippleHit,
} from "@falcon/ripple";
import type { GraphEdge, Path } from "../src/graph.ts";
import type { DailyClose, MarketData } from "../src/market.ts";
import { cardProblems, hitProblems } from "../src/validate.ts";

function hist(wins: number, sample: number, avgMovePct = 2): RippleHistory {
  return { sample, hitRate: Math.round((wins / sample) * 10_000) / 10_000, avgMovePct, windowDays: 5, benchmark: "SPY" };
}

function hit(over: Partial<RippleHit> = {}): RippleHit {
  return {
    ticker: "KLAC",
    companyName: "KLA",
    relation: "competitor",
    degree: 1,
    direction: "up",
    confidence: "medium",
    window: "1 to 5 trading days",
    mechanism: "A test mechanism that is long enough to pass the length check.",
    evidence: [{ quote: "TSMC is our sole manufacturing partner for our integrated circuits.", form: "10-K", filedAt: "2026-02-20", url: "https://www.sec.gov/Archives/edgar/data/1/x.htm" }],
    history: null,
    ...over,
  };
}

function card(hits: RippleHit[], over: Partial<RippleCard> = {}): RippleCard {
  return {
    id: "semis-X-1",
    sector: "semis",
    generatedAt: "2026-11-12T16:00:00Z",
    event: {
      id: "X-1",
      ticker: "TSM",
      companyName: "TSMC",
      kind: "filing",
      headline: "TSMC October revenue",
      occurredAt: "2026-11-10T12:01:33Z",
      summary: "Revenue rose from a year earlier.",
      source: { title: "6-K", url: "https://www.sec.gov/x", publisher: "SEC EDGAR" },
    },
    hits,
    ...over,
  };
}

describe("the record as a count", () => {
  it("reads 'X of Y similar events' from the hit rate and sample", () => {
    assert.equal(recordLabel(hist(5, 6)), "5 of 6 similar events");
    assert.equal(recordLabel(hist(27, 50)), "27 of 50 similar events");
    assert.equal(recordLabel(hist(0, 7)), "0 of 7 similar events");
  });

  it("shows nothing below 6 events or without a record", () => {
    assert.equal(recordLabel(hist(4, 5)), null);
    assert.equal(recordLabel(null), null);
    assert.equal(recordLabel(undefined), null);
  });
});


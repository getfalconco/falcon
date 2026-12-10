import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cardEventKey, mergeEventCards, type RippleCard, type RippleHit } from "../src/index.ts";

const hit = (ticker: string, score: number, direction: RippleHit["direction"] = "up"): RippleHit =>
  ({ ticker, companyName: ticker, relation: "supplier", degree: 1, direction, confidence: "medium", window: "1 to 5 trading days", mechanism: "m", evidence: [], history: null, score }) as RippleHit;

const card = (id: string, eventType: string, label: string, hits: RippleHit[], extra: Partial<RippleCard> = {}): RippleCard =>
  ({
    id,
    sector: "semis",
    generatedAt: "2026-12-09T21:30:00.000Z",
    event: { id: id.replace(/^[^-]+-/, ""), ticker: "AVGO", companyName: "Broadcom", kind: "guidance", headline: `${label} headline`, occurredAt: "2026-12-09T21:17:56.000Z", summary: "s", source: { label: "8-K", url: "https://www.sec.gov/Archives/edgar/data/1730168/000173016826000089/x.htm" }, eventType, eventLabel: label },
    hits,
    tier: "watch",
    confidence: "medium",
    ...extra,
  }) as RippleCard;

// The two Broadcom cards from one 8-K (accession 0001730168-26-000089) as stored on 2026-12-09.
const readThrough = card("semis-AVGO-0001730168-26-000089", "earnings_read_through", "Earnings read-through", [hit("ASX", 44.7), hit("HNHPF", 26.3), hit("TSM", 26.1), hit("AMKR", 25), hit("EXTR", 20)], { expiresAt: "2026-12-20T00:00:00.000Z" });
const outlook = card("semis-guidance_up-0001730168-26-000089", "guidance_up", "Outlook raise", [hit("ASX", 42.5), hit("EXTR", 39.5), hit("AMKR", 39), hit("HNHPF", 30), hit("ANET", 28)], { expiresAt: "2026-12-22T00:00:00.000Z", tier: "documented" });

describe("mergeEventCards", () => {
  it("the same filing's cards share a key: event company and EDGAR accession", () => {
    assert.equal(cardEventKey(readThrough), "AVGO|0001730168-26-000089");
    assert.equal(cardEventKey(outlook), cardEventKey(readThrough));
  });

  it("folds the two Broadcom cards into one row: union of hits, one per ticker, best score kept", () => {
    const other = card("all-insider_cluster-0001104659-26-136043", "insider_cluster", "Insider purchase cluster", [hit("CTRN", 10)]);
    const out = mergeEventCards([other, readThrough, outlook]);
    assert.equal(out.length, 2);
    assert.equal(out[0]!.id, other.id);
    const m = out[1]!;
    assert.equal(m.id, readThrough.id);
    assert.deepEqual(m.hits.map((h) => h.ticker), ["ASX", "EXTR", "AMKR", "HNHPF", "ANET", "TSM"]);
    assert.equal(m.hits.find((h) => h.ticker === "EXTR")!.score, 39.5);
    assert.equal(m.tier, "documented");
    assert.equal(m.expiresAt, "2026-12-22T00:00:00.000Z");
    assert.deepEqual(m.merged, { cardIds: [outlook.id], events: [{ id: outlook.event.id, label: "Outlook raise", headline: "Outlook raise headline" }] });
  });

  it("cards of one filing that share no hit, or of different filings, stay apart", () => {
    const cut = card("all-guidance_down-0000047217-26-000054", "guidance_down", "Outlook cut", [hit("AAA", 10, "down")]);
    const raise = card("all-guidance_up-0000047217-26-000054", "guidance_up", "Outlook raise", [hit("BBB", 12)]);
    assert.equal(mergeEventCards([cut, raise]).length, 2);
    const later = card("semis-AVGO-0001730168-26-000120", "earnings_read_through", "Earnings read-through", [hit("ASX", 30)]);
    assert.equal(mergeEventCards([readThrough, later]).length, 2);
    // A single card is returned as is.
    assert.equal(mergeEventCards([readThrough])[0], readThrough);
  });
});

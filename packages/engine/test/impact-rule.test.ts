import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PROMPT_VERSION } from "../src/news/classify.ts";
import {
  FRESH_EARNINGS_DAYS,
  HIGH_MIN_CAP_USD_BN,
  RULED_PROMPT_VERSION,
  applyImpactRule,
  freshResults,
  impactRuleEnabled,
  impactRuleNote,
  reactionDayOf,
  reactionWindow,
  ruleImpact,
  type ImpactRuleInput,
  type RuledStory,
} from "../src/news/impact-rule.ts";

const base: ImpactRuleInput = {
  impact: "high",
  eventType: "earnings_result",
  confidence: "high",
  primary: "MRVL",
  marketCapUsdBn: 90,
  reportDates: ["2026-12-01"],
  reactionDay: "2026-12-02",
  earlierHigh: false,
};

describe("impact rule v1", () => {
  it("keeps a high that passes every condition", () => {
    assert.deepEqual(ruleImpact(base), { impact: "high", reason: null });
  });

  it("lowers a high to mid with the first failing reason, and never touches other labels", () => {
    assert.deepEqual(ruleImpact({ ...base, earlierHigh: true }), { impact: "mid", reason: "repeat" });
    assert.deepEqual(ruleImpact({ ...base, eventType: "m_and_a" }), { impact: "mid", reason: "event_type" });
    assert.deepEqual(ruleImpact({ ...base, eventType: "executive_change" }), { impact: "mid", reason: "event_type" });
    assert.deepEqual(ruleImpact({ ...base, reportDates: ["2026-11-20"] }), { impact: "mid", reason: "not_fresh_results" });
    assert.deepEqual(ruleImpact({ ...base, reportDates: [] }), { impact: "mid", reason: "not_fresh_results" });
    assert.deepEqual(ruleImpact({ ...base, confidence: "medium" }), { impact: "mid", reason: "confidence" });
    assert.deepEqual(ruleImpact({ ...base, marketCapUsdBn: HIGH_MIN_CAP_USD_BN - 0.1 }), { impact: "mid", reason: "market_cap" });
    assert.deepEqual(ruleImpact({ ...base, marketCapUsdBn: null }), { impact: "mid", reason: "market_cap" });
    assert.deepEqual(ruleImpact({ ...base, primary: null }), { impact: "mid", reason: "no_primary" });
    // Guidance, FDA and bankruptcy stories need no report date.
    assert.deepEqual(ruleImpact({ ...base, eventType: "fda_or_clinical", reportDates: [] }), { impact: "high", reason: null });
    for (const impact of ["mid", "low", "none"] as const) assert.deepEqual(ruleImpact({ ...base, impact, eventType: "other", marketCapUsdBn: null, earlierHigh: true }), { impact, reason: null });
  });

  it("fresh results: a report date within the days up to the reaction day", () => {
    assert.equal(freshResults(["2026-12-02"], "2026-12-02"), true);
    assert.equal(freshResults(["2026-12-04"], "2026-12-07"), true); // Friday after the close, Monday's reaction
    assert.equal(FRESH_EARNINGS_DAYS, 4);
    assert.equal(freshResults(["2026-11-28"], "2026-12-02"), true);
    assert.equal(freshResults(["2026-11-27"], "2026-12-02"), false);
    assert.equal(freshResults(["2026-12-03"], "2026-12-02"), false); // a later report is not this story's
    assert.equal(freshResults(["2026-12-02"], null), false);
  });

  it("reaction day: the first session whose close follows the story", () => {
    assert.equal(reactionDayOf("2026-12-01T21:05:00Z"), "2026-12-02"); // after Tuesday's close
    assert.equal(reactionDayOf("2026-12-02T13:00:00Z"), "2026-12-02"); // before Wednesday's open
    assert.equal(reactionDayOf("2026-12-05T15:00:00Z"), "2026-12-07"); // Saturday
    assert.equal(reactionDayOf("not a time"), null);
    const w = reactionWindow("2026-12-07");
    assert.equal(w.after, "2026-12-04T21:00:00.000Z");
    assert.equal(w.until, "2026-12-07T21:00:00.000Z");
  });

  it("replayed in time order: only the first story about a company and reaction day that stays high keeps it", () => {
    const s = (id: string, measureAt: string, over: Partial<RuledStory> = {}): RuledStory => ({ id, measureAt, impact: "high", eventType: "earnings_result", confidence: "high", primary: "MRVL", marketCapUsdBn: 90, reportDates: ["2026-12-01"], ...over });
    const out = applyImpactRule([
      s("b", "2026-12-02T12:00:00Z"),
      s("a", "2026-12-01T21:10:00Z", { confidence: "medium" }), // first, but lowered: does not block the next
      s("c", "2026-12-02T15:00:00Z"), // same reaction day as b: a repeat
      s("d", "2026-12-02T22:00:00Z", { reportDates: ["2026-12-02"] }), // after the close: the next reaction day
      s("e", "2026-12-02T12:30:00Z", { primary: "AVGO" }),
    ]);
    assert.deepEqual(
      ["a", "b", "c", "d", "e"].map((id) => [id, out.get(id)!.impact, out.get(id)!.reason]),
      [
        ["a", "mid", "confidence"],
        ["b", "high", null],
        ["c", "mid", "repeat"],
        ["d", "high", null],
        ["e", "high", null],
      ],
    );
    // A stricter market cap is only a parameter of the replay.
    assert.equal(applyImpactRule([s("x", "2026-12-02T12:00:00Z", { marketCapUsdBn: 8 })], new Set(), 10).get("x")!.reason, "market_cap");
  });

  it("is versioned and off unless switched on", () => {
    assert.equal(RULED_PROMPT_VERSION, `${PROMPT_VERSION}+impact-rule-v1`);
    assert.equal(impactRuleEnabled(undefined), false);
    assert.equal(impactRuleEnabled("1"), false);
    assert.equal(impactRuleEnabled(" impact-rule-v1 "), true);
    assert.equal(impactRuleNote(null), "impact-rule-v1");
    assert.equal(impactRuleNote("repeat"), "impact-rule-v1: high to mid (repeat)");
  });
});

describe("impact rule migration", () => {
  it("only adds two nullable columns and is NOT registered until the user approves applying it", () => {
    const sql = fs.readFileSync(path.resolve(import.meta.dirname, "../../../apps/web/supabase/migrations/20261216_news_impact_rule.sql"), "utf8");
    const statements = sql.replace(/--[^\n]*/g, "");
    assert.match(statements, /add column if not exists model_impact text/);
    assert.match(statements, /add column if not exists impact_rule text/);
    assert.doesNotMatch(statements, /\b(delete from|update public\.|drop |not null|default )/i);
    // Registering it in scripts/migrate.ts is the apply step (the daily workflow runs migrate): pending approval.
    const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/migrate.ts"), "utf8");
    assert.doesNotMatch(registry, /20261216_news_impact_rule/);
  });
});

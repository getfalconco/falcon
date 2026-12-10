import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PROMPT_VERSION } from "../src/news/classify.ts";
import {
  FRESH_EARNINGS_DAYS,
  HIGH_MACRO_RELEASES,
  HIGH_MIN_CAP_USD_BN,
  RULED_PROMPT_VERSION,
  applyImpactRule,
  firstResultsSession,
  firstSessions,
  freshResults,
  impactRuleEnabled,
  impactRuleNote,
  reactionDayOf,
  reactionWindow,
  ruleImpact,
  scheduledMacroHighs,
  type EarningsReport,
  type ImpactRuleInput,
  type RuledStory,
} from "../src/news/impact-rule.ts";

/** An earnings report on `date`, its time unknown unless given. */
const r = (date: string, time: string | null = "unknown"): EarningsReport => ({ date, time });

const base: ImpactRuleInput = {
  impact: "high",
  eventType: "earnings_result",
  confidence: "high",
  primary: "MRVL",
  marketCapUsdBn: 90,
  reports: [r("2026-12-01")],
  reactionDay: "2026-12-02",
  earlierHigh: false,
};

describe("impact rule (stories, as in v1)", () => {
  it("keeps a high that passes every condition", () => {
    assert.deepEqual(ruleImpact(base), { impact: "high", reason: null });
  });

  it("lowers a high to mid with the first failing reason, and never touches other labels", () => {
    assert.deepEqual(ruleImpact({ ...base, earlierHigh: true }), { impact: "mid", reason: "repeat" });
    assert.deepEqual(ruleImpact({ ...base, eventType: "m_and_a" }), { impact: "mid", reason: "event_type" });
    assert.deepEqual(ruleImpact({ ...base, eventType: "executive_change" }), { impact: "mid", reason: "event_type" });
    assert.deepEqual(ruleImpact({ ...base, reports: [r("2026-11-20")] }), { impact: "mid", reason: "not_fresh_results" });
    assert.deepEqual(ruleImpact({ ...base, reports: [] }), { impact: "mid", reason: "not_fresh_results" });
    assert.deepEqual(ruleImpact({ ...base, confidence: "medium" }), { impact: "mid", reason: "confidence" });
    assert.deepEqual(ruleImpact({ ...base, marketCapUsdBn: HIGH_MIN_CAP_USD_BN - 0.1 }), { impact: "mid", reason: "market_cap" });
    assert.deepEqual(ruleImpact({ ...base, marketCapUsdBn: null }), { impact: "mid", reason: "market_cap" });
    assert.deepEqual(ruleImpact({ ...base, primary: null }), { impact: "mid", reason: "no_primary" });
    // Guidance, FDA and bankruptcy stories need no report date.
    assert.deepEqual(ruleImpact({ ...base, eventType: "fda_or_clinical", reports: [] }), { impact: "high", reason: null });
    for (const impact of ["mid", "low", "none"] as const) assert.deepEqual(ruleImpact({ ...base, impact, eventType: "other", marketCapUsdBn: null, earlierHigh: true }), { impact, reason: null });
  });

  it("fresh results: a report date within the days up to the reaction day", () => {
    assert.equal(freshResults([r("2026-12-02")], "2026-12-02"), true);
    assert.equal(freshResults([r("2026-12-04")], "2026-12-07"), true); // Friday after the close, Monday's reaction
    assert.equal(FRESH_EARNINGS_DAYS, 4);
    assert.equal(freshResults([r("2026-11-28")], "2026-12-02"), true);
    assert.equal(freshResults([r("2026-11-27")], "2026-12-02"), false);
    assert.equal(freshResults([r("2026-12-03")], "2026-12-02"), false); // a later report is not this story's
    assert.equal(freshResults([r("2026-12-02")], null), false);
  });

  it("first sessions of a report: the report day before the open or during it, the next session after the close, either when unknown", () => {
    assert.deepEqual(firstSessions(r("2026-12-09", "before_open")), ["2026-12-09"]);
    assert.deepEqual(firstSessions(r("2026-12-09", "during")), ["2026-12-09"]);
    assert.deepEqual(firstSessions(r("2026-12-09", "after_close")), ["2026-12-10"]);
    assert.deepEqual(firstSessions(r("2026-12-04", "after_close")), ["2026-12-07"]); // Friday after the close: Monday
    assert.deepEqual(firstSessions(r("2026-12-09", "unknown")), ["2026-12-09", "2026-12-10"]);
    assert.deepEqual(firstSessions(r("2026-12-09", null)), ["2026-12-09", "2026-12-10"]);
    assert.equal(firstResultsSession([r("2026-12-08", "after_close")], "2026-12-09"), true);
    assert.equal(firstResultsSession([r("2026-12-08", "after_close")], "2026-12-10"), false);
    assert.equal(firstResultsSession([r("2026-12-08", "after_close")], null), false);
  });

  it("v2: a story re-telling earnings is high only in the report's first session; later news of its own kind is not capped", () => {
    // Lululemon reported after the close on 2026-12-08: its first session is 12-09.
    const lulu: ImpactRuleInput = { ...base, primary: "LULU", marketCapUsdBn: 11.9, reports: [r("2026-12-08", "after_close")], reactionDay: "2026-12-09" };
    assert.deepEqual(ruleImpact(lulu), { impact: "high", reason: null });
    assert.deepEqual(ruleImpact({ ...lulu, reactionDay: "2026-12-10" }), { impact: "mid", reason: "earnings_retold" }); // "Lululemon rebounds as Q3 results ..." a day later
    assert.deepEqual(ruleImpact({ ...lulu, reactionDay: "2026-12-08" }), { impact: "mid", reason: "earnings_retold" }); // before the numbers trade
    // New information later is judged on its own: a guidance change, an executive change.
    assert.deepEqual(ruleImpact({ ...lulu, reactionDay: "2026-12-10", eventType: "guidance_change" }), { impact: "high", reason: null });
    assert.deepEqual(ruleImpact({ ...lulu, reactionDay: "2026-12-10", eventType: "executive_change" }), { impact: "mid", reason: "event_type" });
    // Chewy reported before the open on 2026-12-09: high that day, a re-telling on 12-10 is not.
    const chwy: ImpactRuleInput = { ...base, primary: "CHWY", marketCapUsdBn: 8.1, reports: [r("2026-12-09", "before_open")], reactionDay: "2026-12-09" };
    assert.deepEqual(ruleImpact(chwy), { impact: "high", reason: null });
    assert.deepEqual(ruleImpact({ ...chwy, reactionDay: "2026-12-10" }), { impact: "mid", reason: "earnings_retold" });
    // Unknown time: either of the two sessions, not the third.
    const unk: ImpactRuleInput = { ...base, reports: [r("2026-12-08")], reactionDay: "2026-12-09" };
    assert.deepEqual(ruleImpact(unk), { impact: "high", reason: null });
    assert.deepEqual(ruleImpact({ ...unk, reactionDay: "2026-12-10" }), { impact: "mid", reason: "earnings_retold" });
    // No fresh report at all stays not_fresh_results.
    assert.deepEqual(ruleImpact({ ...unk, reports: [] }), { impact: "mid", reason: "not_fresh_results" });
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
    const s = (id: string, measureAt: string, over: Partial<RuledStory> = {}): RuledStory => ({ id, measureAt, impact: "high", eventType: "earnings_result", confidence: "high", primary: "MRVL", marketCapUsdBn: 90, reports: [r("2026-12-01")], ...over });
    const out = applyImpactRule([
      s("b", "2026-12-02T12:00:00Z"),
      s("a", "2026-12-01T21:10:00Z", { confidence: "medium" }), // first, but lowered: does not block the next
      s("c", "2026-12-02T15:00:00Z"), // same reaction day as b: a repeat
      s("d", "2026-12-02T22:00:00Z", { reports: [r("2026-12-02")] }), // after the close: the next reaction day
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
    assert.equal(RULED_PROMPT_VERSION, `${PROMPT_VERSION}+impact-rule-v2`);
    assert.equal(impactRuleEnabled(undefined), false);
    assert.equal(impactRuleEnabled("1"), false);
    assert.equal(impactRuleEnabled("impact-rule-v1"), false); // v1 never ran live; its flag no longer switches anything on
    assert.equal(impactRuleEnabled(" impact-rule-v2 "), true);
    assert.equal(impactRuleNote(null), "impact-rule-v2");
    assert.equal(impactRuleNote("repeat"), "impact-rule-v2: high to mid (repeat)");
  });

  it("v2: the scheduled CPI, jobs and FOMC releases are high entries of their own, once each, on their reaction day", () => {
    assert.deepEqual(HIGH_MACRO_RELEASES, ["cpi", "jobs", "fomc"]);
    const ev = (id: string, release: string, at: string | null) => ({ id, release, title: release, at });
    const out = scheduledMacroHighs([
      ev("macro:cpi:2026-12-10", "cpi", "2026-12-10T13:30:00.000Z"), // 8:30 ET, before the open: that day
      ev("macro:fomc:2026-12-09", "fomc", "2026-12-09T19:00:00.000Z"), // 2:00 PM ET: that day
      ev("macro:jobs:2026-12-04", "jobs", "2026-12-04T13:30:00.000Z"),
      ev("macro:cpi:2026-12-10", "cpi", "2026-12-10T13:30:00.000Z"), // listed twice: once
      ev("macro:gdp:2026-12-11", "gdp", "2026-12-11T13:30:00.000Z"), // not a listed release
      ev("macro:cpi:2027-01-13", "cpi", null), // no release time yet
    ]);
    assert.deepEqual(
      out.map((m) => [m.id, m.reactionDay]),
      [
        ["macro:jobs:2026-12-04", "2026-12-04"],
        ["macro:fomc:2026-12-09", "2026-12-09"],
        ["macro:cpi:2026-12-10", "2026-12-10"],
      ],
    );
    // A release after the close reacts the next session.
    assert.equal(scheduledMacroHighs([ev("x", "fomc", "2026-12-09T21:30:00.000Z")])[0]!.reactionDay, "2026-12-10");
  });
});

describe("impact rule migration", () => {
  it("only adds two nullable columns and is registered (apply approved 2026-12-10)", () => {
    const sql = fs.readFileSync(path.resolve(import.meta.dirname, "../../../apps/web/supabase/migrations/20261216_news_impact_rule.sql"), "utf8");
    const statements = sql.replace(/--[^\n]*/g, "");
    assert.match(statements, /add column if not exists model_impact text/);
    assert.match(statements, /add column if not exists impact_rule text/);
    assert.doesNotMatch(statements, /\b(delete from|update public\.|drop |not null|default )/i);
    const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/migrate.ts"), "utf8");
    assert.match(registry, /"20261216_news_impact_rule\.sql"/);
  });
});

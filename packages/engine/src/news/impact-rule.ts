/**
 * News impact calibration, rule impact-rule-v2: a deterministic post-filter
 * on the classifier's "high", plus the scheduled top-tier macro releases.
 * The model's label stays as it said; on stories the rule only ever lowers
 * a high to mid, never raises anything, and no model produces any number in
 * it.
 *
 * Why: from 2026-12-02 to 2026-12-10 the classifier labeled about 167
 * stories a day high (63 distinct companies a day), against a target of
 * about 5 to 15. Measured against the primary's realized reaction-day
 * abnormal return (close before the story to the close of the first session
 * whose close follows it, minus its SPDR sector ETF, prices_daily), a high
 * is only a little more likely to move than a mid, and repeats of one event
 * (several stories about one company on one day) made most of the count.
 * research/scoring/report.md has the numbers.
 *
 * A model "high" stays high only when all of these hold; otherwise it is
 * mid, with the first failing reason:
 *   1. repeat: it is the first high story about its primary company for
 *      that reaction day (later ones are about the same event);
 *   2. event type: earnings_result, guidance_change, fda_or_clinical or
 *      bankruptcy_or_going_concern (the types whose high stories moved;
 *      M&A, offerings, executive changes, contracts, legal and the rest
 *      rarely moved the primary by 3 standard deviations);
 *   3. fresh results: an earnings_result needs a report date for the
 *      primary in earnings_calendar within the 4 days up to the reaction day
 *      (a story about results with no report then is a recap);
 *   4. confidence: the classifier's confidence is high;
 *   5. size: market cap at least HIGH_MIN_CAP_USD_BN (company-industry.json,
 *      Yahoo market cap; unknown counts as too small).
 *
 * v2 (2026-12-10) adds the scheduled macro releases: the CPI report, the
 * jobs report (Employment Situation) and the FOMC decision are high on
 * their own, one entry each at the release time, read from calendar_events
 * (type macro, the agencies' own schedules; packages/engine/src/calendar/
 * macro.ts). They are not stories: Falcon stores company news only (the
 * Finnhub market feed keeps a headline only when it names a company,
 * apps/web/lib/news/market.ts), so no story is the release itself, and
 * promoting a market wrap would pin the release on whichever company the
 * wrap's headline names. GDP and PCE are not in the calendar yet (no BEA
 * schedule parser), so they are not covered. Story labels are ruled exactly
 * as in v1 (never ran live).
 *
 * Versioned: labels written with the rule carry prompt_version
 * RULED_PROMPT_VERSION ("news-v1.1+impact-rule-v2"), the model's own impact
 * in model_impact and the reason in impact_rule (migration
 * 20261216_news_impact_rule.sql, applied 2026-12-10). Older labels stay as
 * stored. Off unless NEWS_IMPACT_RULE=impact-rule-v2.
 *
 * Pure.
 */

import { nyseSessions, reactionDayIndex, sessionCloseMs } from "../study/abnormal.ts";
import { PROMPT_VERSION, type Confidence, type EventType, type Impact } from "./classify.ts";

export const IMPACT_RULE_VERSION = "impact-rule-v2";
/** The prompt version stored with labels the rule has passed over: the same prompt, plus the rule. */
export const RULED_PROMPT_VERSION = `${PROMPT_VERSION}+${IMPACT_RULE_VERSION}`;
export const HIGH_EVENT_TYPES: readonly EventType[] = ["earnings_result", "guidance_change", "fda_or_clinical", "bankruptcy_or_going_concern"];
export const HIGH_MIN_CAP_USD_BN = 5;
/** An earnings_result is fresh when the primary has a report date this many calendar days before the reaction day, or on it. */
export const FRESH_EARNINGS_DAYS = 4;

export type ImpactRuleReason = "repeat" | "event_type" | "not_fresh_results" | "confidence" | "market_cap" | "no_primary";

export type ImpactRuleInput = {
  impact: Impact;
  eventType: EventType | string;
  confidence: Confidence | string | null;
  /** The label's primary company (affected role primary), else the story's. */
  primary: string | null;
  marketCapUsdBn: number | null;
  /** The primary's earnings report dates (YYYY-MM-DD) known to Falcon. */
  reportDates: readonly string[];
  /** The story's reaction day (reactionDayOf). */
  reactionDay: string | null;
  /** Another story about the same primary and reaction day was already high under the rule. */
  earlierHigh: boolean;
};

/** Whether the rule is switched on (NEWS_IMPACT_RULE=impact-rule-v2). Pure. */
export function impactRuleEnabled(value: string | null | undefined): boolean {
  return (value ?? "").trim() === IMPACT_RULE_VERSION;
}

/** YYYY-MM-DD plus n calendar days. Pure. */
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The reaction day of a story: the first NYSE session whose close comes after its measure time. Pure. */
export function reactionDayOf(measureAtIso: string): string | null {
  const ms = Date.parse(measureAtIso);
  if (!Number.isFinite(ms)) return null;
  const day = new Date(ms).toISOString().slice(0, 10);
  const sessions = nyseSessions(addDays(day, -1), addDays(day, 12));
  const i = reactionDayIndex(sessions, ms);
  return i === null ? null : sessions[i]!;
}

/** The span of measure times whose reaction day is `day`: after the previous session's close, up to this one's. Pure. */
export function reactionWindow(day: string): { after: string; until: string } {
  const sessions = nyseSessions(addDays(day, -10), day);
  const prev = sessions[sessions.length - 2]!;
  return { after: new Date(sessionCloseMs(prev)).toISOString(), until: new Date(sessionCloseMs(day)).toISOString() };
}

/** A report date within FRESH_EARNINGS_DAYS before the reaction day, or on it. Pure. */
export function freshResults(reportDates: readonly string[], reactionDay: string | null): boolean {
  if (!reactionDay) return false;
  const from = addDays(reactionDay, -FRESH_EARNINGS_DAYS);
  return reportDates.some((d) => d >= from && d <= reactionDay);
}

/** The rule's impact for one label, and why a high became mid (null when unchanged). `minCapUsdBn` is for sensitivity checks only. Pure. */
export function ruleImpact(x: ImpactRuleInput, minCapUsdBn = HIGH_MIN_CAP_USD_BN): { impact: Impact; reason: ImpactRuleReason | null } {
  if (x.impact !== "high") return { impact: x.impact, reason: null };
  const mid = (reason: ImpactRuleReason) => ({ impact: "mid" as const, reason });
  if (!x.primary || !x.reactionDay) return mid("no_primary");
  if (x.earlierHigh) return mid("repeat");
  if (!HIGH_EVENT_TYPES.includes(x.eventType as EventType)) return mid("event_type");
  if (x.eventType === "earnings_result" && !freshResults(x.reportDates, x.reactionDay)) return mid("not_fresh_results");
  if (x.confidence !== "high") return mid("confidence");
  if (x.marketCapUsdBn === null || !(x.marketCapUsdBn >= minCapUsdBn)) return mid("market_cap");
  return { impact: "high", reason: null };
}

/** The impact_rule text stored with a label: the version, and the reason a high became mid. Pure. */
export function impactRuleNote(reason: ImpactRuleReason | null): string {
  return reason ? `${IMPACT_RULE_VERSION}: high to mid (${reason})` : IMPACT_RULE_VERSION;
}

export type RuledStory = Omit<ImpactRuleInput, "earlierHigh" | "reactionDay"> & { id: string; measureAt: string };

/**
 * The rule over a set of stories in time order (measure time, then id), as
 * the live job would apply it one by one: "earlier high" is a story about the
 * same primary and reaction day that kept its high. `seenHigh` holds the
 * "primary|reaction day" keys already high before these stories. Pure.
 */
export function applyImpactRule(stories: readonly RuledStory[], seenHigh: Set<string> = new Set(), minCapUsdBn = HIGH_MIN_CAP_USD_BN): Map<string, { impact: Impact; reason: ImpactRuleReason | null; reactionDay: string | null }> {
  const out = new Map<string, { impact: Impact; reason: ImpactRuleReason | null; reactionDay: string | null }>();
  const sorted = [...stories].sort((a, b) => a.measureAt.localeCompare(b.measureAt) || a.id.localeCompare(b.id));
  for (const s of sorted) {
    const reactionDay = reactionDayOf(s.measureAt);
    const key = `${s.primary ?? ""}|${reactionDay ?? ""}`;
    const r = ruleImpact({ ...s, reactionDay, earlierHigh: seenHigh.has(key) }, minCapUsdBn);
    if (r.impact === "high") seenHigh.add(key);
    out.set(s.id, { ...r, reactionDay });
  }
  return out;
}

/** calendar_events macro releases (details.release) that are high on their own: CPI, the jobs report, the FOMC decision. */
export const HIGH_MACRO_RELEASES: readonly string[] = ["cpi", "jobs", "fomc"];

/** A scheduled macro release from calendar_events (type macro): its id, details.release, title and starts_at. */
export type MacroRelease = { id: string; release: string; title: string; at: string | null };

/**
 * The scheduled macro releases the rule counts as high: one entry per
 * release in HIGH_MACRO_RELEASES with a release time, at its reaction day
 * (the release time as a story's measure time). Pure.
 */
export function scheduledMacroHighs(events: readonly MacroRelease[]): (MacroRelease & { at: string; reactionDay: string })[] {
  const out = new Map<string, MacroRelease & { at: string; reactionDay: string }>();
  for (const e of events) {
    if (!HIGH_MACRO_RELEASES.includes(e.release) || !e.at || out.has(e.id)) continue;
    const reactionDay = reactionDayOf(e.at);
    if (reactionDay) out.set(e.id, { ...e, at: e.at, reactionDay });
  }
  return [...out.values()].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

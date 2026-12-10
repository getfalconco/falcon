/**
 * News processing, step 5: directions, testable claims and hypotheses.
 *
 * Rule claims-v3 (CLAIM_RULE_VERSION; new processing only, stored rows are
 * never rewritten). No role implies a sign: a competitor is not assumed to
 * move against the primary, nor a supplier or customer with it.
 *
 *   - The primary company keeps the model's direction; a clear one is a
 *     hypothesis (never a claim: the primary is not a link).
 *   - Any other company (graph link, related company, candidate) gets its
 *     direction from code (withRuleDirections), in this order:
 *       1. record: the link's own past-events record (links.ts
 *          measureLinkHistory, historical_events before the analysis only)
 *          gives it a sign, "same" or "opposite", only when n >=
 *          MIN_LINK_EVENTS and the Wilson 95% lower bound of that share is
 *          above 0.5 (links.ts learnedSign); applied to the primary's clear
 *          direction. A claim, unless the story states the other direction.
 *       2. stated: the model flagged the effect on this company as stated in
 *          the sources (a lost contract, a share gain), and code checked it:
 *          the direction is positive or negative and the evidence quote is
 *          in the source and names the company (isStated). A hypothesis with
 *          the reason "stated in the story", also when it contradicts the
 *          record (then the record makes no claim).
 *       3. otherwise "unclear": no claim and no hypothesis, whatever the
 *          model said (kept as modelDirection).
 *   - The scored record (public.news_link_stats) is shown next to the
 *     past-events record; under claims-v3 it neither makes nor blocks a
 *     claim.
 *
 * The model never produces a number here; it only flags a statement that
 * code then checks. Scoring is the engine's
 * (packages/engine/src/news/claim-score.ts). Pure.
 */

import { learnedSign } from "./links.ts";
import { CLAIM_WINDOW_SESSIONS, MIN_LINK_EVENTS, type AffectedCompany, type Claim, type Direction } from "./types.ts";

/** The claim rule; stored with every claim and hypothesis (news_claims.link_method) so rows stay traceable. */
export const CLAIM_RULE_VERSION = "claims-v3";
/** A link's sign counts only when the Wilson 95% lower bound of its share is above this. */
export const CLAIM_MIN_WILSON_LOWER = 0.5;

const clear = (d: Direction | null | undefined): d is "positive" | "negative" => d === "positive" || d === "negative";
const flip = (d: "positive" | "negative"): "positive" | "negative" => (d === "positive" ? "negative" : "positive");

/**
 * Whether the story itself states the effect on a company: the model flagged
 * it, the direction is clear, and the evidence quote was found in its source
 * and names the company (`namesCompany`, checked by the caller with the
 * ticker and name aliases). Pure.
 */
export function isStated(x: { flagged: boolean; direction: Direction; evidence: { quote: string; found: boolean } | null; namesCompany: boolean }): boolean {
  return x.flagged && clear(x.direction) && !!x.evidence && x.evidence.found && x.evidence.quote.trim().length > 0 && x.namesCompany;
}

/** A link's past-events record read under claims-v3: n, events that moved with the primary (`same`) and the learned sign; older results (role-implied hits) are converted back. Null without a record. Pure. */
export function recordOf(a: Pick<AffectedCompany, "history">): { n: number; same: number; sign: "same" | "opposite" | null; k: number; wilsonLower: number | null } | null {
  const h = a.history;
  if (!h || !(h.n > 0)) return null;
  // Results stored before claims-v3 counted role-implied hits; turn them back into same-direction events.
  const same = h.basis === "same_direction" ? h.hits : h.impliedSign === "opposite" ? h.n - h.hits : h.hits;
  const l = learnedSign(h.n, same);
  return { n: h.n, same, ...l };
}

export type RuleDirection = { direction: Direction; basis: "primary" | "record" | "stated" | "none"; recordDirection: "positive" | "negative" | null; conflict: boolean };

/** The claims-v3 direction of one affected company, given the primary's (model) direction. Pure. */
export function ruleDirection(a: AffectedCompany, primaryDirection: Direction | null): RuleDirection {
  const model = a.modelDirection ?? a.direction;
  if (a.link === "primary") return { direction: model, basis: "primary", recordDirection: null, conflict: false };
  const r = recordOf(a);
  const recordDirection = r?.sign && clear(primaryDirection) ? (r.sign === "same" ? primaryDirection : flip(primaryDirection)) : null;
  const stated = a.stated === true && clear(model);
  if (stated) return { direction: model, basis: "stated", recordDirection, conflict: !!recordDirection && recordDirection !== model };
  if (recordDirection) return { direction: recordDirection, basis: "record", recordDirection, conflict: false };
  return { direction: "unclear", basis: "none", recordDirection: null, conflict: false };
}

/** The affected companies with claims-v3 directions (modelDirection keeps the model's, directionBasis says why). Pure. */
export function withRuleDirections(affected: readonly AffectedCompany[]): AffectedCompany[] {
  const primary = affected.find((x) => x.link === "primary");
  const primaryDirection = primary ? (primary.modelDirection ?? primary.direction) : null;
  return affected.map((a) => {
    const r = ruleDirection(a, primaryDirection);
    return { ...a, modelDirection: a.modelDirection ?? a.direction, direction: r.direction, directionBasis: r.basis };
  });
}

/**
 * Claims and hypotheses for companies already given their claims-v3
 * directions (withRuleDirections): a record direction is a claim, a stated
 * one or the primary's a hypothesis, anything else nothing. `etfOf` gives
 * each ticker's sector ETF. Pure.
 */
export function buildClaims(affected: readonly AffectedCompany[], processedAt: string, etfOf: (ticker: string) => string, windowSessions = CLAIM_WINDOW_SESSIONS): Claim[] {
  const out: Claim[] = [];
  const seen = new Set<string>();
  const primary = affected.find((x) => x.link === "primary");
  const primaryDirection = primary ? (primary.modelDirection ?? primary.direction) : null;
  for (const a of affected) {
    const rule = ruleDirection(a, primaryDirection);
    // Only directions the rule set count; a company not run through withRuleDirections makes nothing (conservative).
    if (!clear(a.direction) || a.direction !== rule.direction || (a.link !== "primary" && a.directionBasis !== rule.basis)) continue;
    if (seen.has(a.ticker)) continue;
    seen.add(a.ticker);
    const r = recordOf(a);
    const etf = etfOf(a.ticker);
    const span = `${a.direction} vs its sector (${etf}) over the next ${windowSessions} sessions`;
    const recordText = r ? `${r.k} of ${r.n} past events ${r.sign === "opposite" || (!r.sign && r.k !== r.same) ? "against" : "with"} the primary` : "no past-events record";
    let statement: string;
    let method: string;
    let linkN: number | null = r ? r.n : null;
    let linkHits: number | null = r ? r.k : null;
    if (rule.basis === "record") {
      statement = `${a.ticker}, ${span}`;
      method = "historical_events pit v1, learned sign";
    } else if (rule.basis === "stated") {
      statement = `${a.ticker}, ${span} (hypothesis only: stated in the story${rule.conflict ? `; the link's record (${recordText}) points the other way` : ""})`;
      method = "stated in the story";
    } else {
      statement = `${a.ticker}, ${span} (hypothesis only: the primary company is not a link)`;
      method = "primary";
      linkN = null;
      linkHits = null;
    }
    out.push({
      ticker: a.ticker,
      kind: rule.basis === "record" ? "claim" : "hypothesis",
      link: a.link,
      role: a.role,
      direction: a.direction,
      windowSessions,
      startsAfter: processedAt,
      etf,
      statement,
      linkN,
      linkHits,
      linkMethod: `${CLAIM_RULE_VERSION}; ${method}`,
    });
  }
  return out;
}

export const CLAIM_METHOD = `Directions (rule ${CLAIM_RULE_VERSION}): no role implies a sign. A company linked to the primary gets a direction only from its own record of the primary's past events (before this analysis): it moved with the primary, or against it, in a share whose Wilson 95% lower bound is above 50% over ${MIN_LINK_EVENTS} or more events; that sign applied to the primary's direction is a claim. When the story itself states the effect on a company (a lost contract, a share gain) and the quote naming it is found in the source, that direction is a hypothesis ("stated in the story"), also when it disagrees with the record. Every other company is unclear: no claim and no hypothesis. The primary's own clear direction is a hypothesis. Both are scored the same way: from the first NYSE open after processing to the close of the ${CLAIM_WINDOW_SESSIONS}th session, the stock's buy-and-hold return minus its SPDR sector ETF's (prices_daily for both; a split inside the window excludes the score); a hit when the sign of that abnormal return is the claimed direction.`;

/** Claims are made only this soon after the event (their window starts at the next open after processing). */
export const CLAIM_MAX_DELAY_HOURS = 24;

/**
 * Whether claims and hypotheses may be made: only when processing comes
 * within CLAIM_MAX_DELAY_HOURS of the event. Later, the window (from the
 * next open after processing) would start long after the event, after the
 * market has had its say, and the claim would test something else. Pure.
 */
export function claimsAllowed(eventAt: string, processedAt: string): { ok: boolean; reason: string } {
  const hours = (Date.parse(processedAt) - Date.parse(eventAt)) / 3_600_000;
  if (!Number.isFinite(hours)) return { ok: false, reason: "No claims: the event time is unknown." };
  if (hours > CLAIM_MAX_DELAY_HOURS) return { ok: false, reason: `No claims or hypotheses: processing came ${Math.round(hours)} hours after the event (more than ${CLAIM_MAX_DELAY_HOURS}), so a window starting at the next open would begin long after the market reacted.` };
  return { ok: true, reason: "" };
}

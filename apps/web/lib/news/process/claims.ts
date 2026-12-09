/**
 * News processing, step 5: testable claims and hypotheses.
 *
 *   - A claim (CLAIM_RULE_VERSION claims-v2): a graph link with a clear
 *     direction (positive or negative) whose measured record supports that
 *     direction: n >= MIN_LINK_EVENTS events and the Wilson 95% lower bound
 *     of the hit rate in the claimed direction above 0.5. Two records count,
 *     each on its own:
 *       - the link's history over the primary's past events
 *         (links.ts measureLinkHistory, historical_events): its hits are
 *         moves in the direction the role implies relative to the primary's
 *         move, so they support the claim only when the claimed direction is
 *         that implied one given the primary's stated direction (the other
 *         way round, the misses do); with no clear primary direction this
 *         record cannot support a claim;
 *       - the link's scored record of past claims and hypotheses
 *         (public.news_link_stats as of processing, `scored`): its hits are
 *         already in the claimed direction.
 *   - A hypothesis: any other affected company with a clear direction (the
 *     primary itself, an unmeasured link, a link whose record does not
 *     support the direction, a related or candidate company). Stored and
 *     scored the same way, so links build a record, but never shown as a
 *     claim.
 *   - Mixed or unclear directions give neither.
 *
 * Scoring is the engine's (packages/engine/src/news/claim-score.ts, the
 * news-score job, public.news_claim_scores). Pure.
 */

import { wilsonLower } from "../../../../../packages/engine/src/news/link-learning.ts";
import { roleSign } from "./links.ts";
import { CLAIM_WINDOW_SESSIONS, MIN_LINK_EVENTS, type AffectedCompany, type Claim } from "./types.ts";

/** The claim rule; stored with every claim and hypothesis (news_claims.link_method) so rows stay traceable. */
export const CLAIM_RULE_VERSION = "claims-v2";
/** A claim needs the Wilson 95% lower bound of its supporting hit rate above this. */
export const CLAIM_MIN_WILSON_LOWER = 0.5;

const LINK_WORDS: Record<AffectedCompany["link"], string> = { primary: "the primary company", graph: "a graph link", related: "a related company outside the filing graph", candidate: "a candidate link" };

export type ClaimSupport = { source: "historical_events" | "scored"; n: number; k: number; wilsonLower: number | null; supports: boolean };

/**
 * The records that bear on a direction for an affected company: for each,
 * n, the events in the claimed direction (k) and whether they support a
 * claim (n >= MIN_LINK_EVENTS and Wilson lower bound > 0.5). Pure.
 */
export function claimSupport(a: AffectedCompany, primaryDirection: AffectedCompany["direction"] | null): ClaimSupport[] {
  if (a.link !== "graph" || (a.direction !== "positive" && a.direction !== "negative")) return [];
  const out: ClaimSupport[] = [];
  const h = a.history;
  if (h && h.status === "measured" && h.n > 0 && (primaryDirection === "positive" || primaryDirection === "negative")) {
    const implied = (primaryDirection === "positive" ? 1 : -1) * roleSign(a.role) === 1 ? "positive" : "negative";
    const k = a.direction === implied ? h.hits : h.n - h.hits;
    const lb = wilsonLower(k, h.n);
    out.push({ source: "historical_events", n: h.n, k, wilsonLower: lb, supports: h.n >= MIN_LINK_EVENTS && lb !== null && lb > CLAIM_MIN_WILSON_LOWER });
  }
  const s = a.scored;
  if (s && s.n > 0) {
    const lb = wilsonLower(s.hits, s.n);
    out.push({ source: "scored", n: s.n, k: s.hits, wilsonLower: lb, supports: s.n >= MIN_LINK_EVENTS && lb !== null && lb > CLAIM_MIN_WILSON_LOWER });
  }
  return out;
}

/** Claims and hypotheses for the affected companies. `etfOf` gives each ticker's sector ETF. Pure. */
export function buildClaims(affected: readonly AffectedCompany[], processedAt: string, etfOf: (ticker: string) => string, windowSessions = CLAIM_WINDOW_SESSIONS): Claim[] {
  const out: Claim[] = [];
  const seen = new Set<string>();
  const primaryDirection = affected.find((x) => x.link === "primary")?.direction ?? null;
  for (const a of affected) {
    if (a.direction !== "positive" && a.direction !== "negative") continue;
    if (seen.has(a.ticker)) continue;
    seen.add(a.ticker);
    const support = claimSupport(a, primaryDirection);
    // The scored record first (it measures these very claims), then the past-events history.
    const backing = support.find((x) => x.source === "scored" && x.supports) ?? support.find((x) => x.supports) ?? null;
    const shown = backing ?? support[0] ?? null;
    const etf = etfOf(a.ticker);
    const span = `${a.direction} vs its sector (${etf}) over the next ${windowSessions} sessions`;
    const why =
      a.link !== "graph"
        ? `${LINK_WORDS[a.link]} has no measured link history`
        : !support.length
          ? "the link has no measured history"
          : `the link's record (${support.map((x) => `${x.k} of ${x.n} in this direction${x.source === "scored" ? ", scored" : ""}`).join("; ")}) does not support this direction`;
    out.push({
      ticker: a.ticker,
      kind: backing ? "claim" : "hypothesis",
      link: a.link,
      role: a.role,
      direction: a.direction,
      windowSessions,
      startsAfter: processedAt,
      etf,
      statement: backing ? `${a.ticker}, ${span}` : `${a.ticker}, ${span} (hypothesis only: ${why})`,
      linkN: shown ? shown.n : a.history ? a.history.n : null,
      linkHits: shown ? shown.k : a.history ? a.history.hits : null,
      linkMethod: `${CLAIM_RULE_VERSION}; ${shown ? (shown.source === "scored" ? "news_link_stats v1" : "historical_events pit v1") : "no record"}`,
    });
  }
  return out;
}

export const CLAIM_METHOD = `Claims (rule ${CLAIM_RULE_VERSION}) are made only for graph links whose measured record supports the stated direction: ${MIN_LINK_EVENTS} or more past events and a Wilson 95% lower bound of the hit rate in that direction above 50%. Every other clear direction is kept as a hypothesis. Both are scored the same way: from the first NYSE open after processing to the close of the ${CLAIM_WINDOW_SESSIONS}th session, the stock's buy-and-hold return minus its SPDR sector ETF's (prices_daily for both; a split inside the window excludes the score); a hit when the sign of that abnormal return is the claimed direction.`;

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

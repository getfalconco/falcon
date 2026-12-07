/**
 * News processing, step 5: testable claims and hypotheses, and their scoring.
 *
 *   - A claim: a graph link with a measured history (n >= MIN_LINK_EVENTS)
 *     and a clear direction (positive or negative): "LITE, negative vs its
 *     sector (XLK) over the next 5 sessions".
 *   - A hypothesis: any other affected company with a clear direction (the
 *     primary itself, an unmeasured link, a candidate link). Stored and
 *     scored the same way, so unmeasured links build a record, but never
 *     shown as a claim.
 *   - Mixed or unclear directions give neither.
 *
 * Scoring (scoreClaim): the window starts at the first NYSE open strictly
 * after the claim was made (processing time, so the move already seen is
 * never counted) and ends at the close of its last session; return is
 * buy-and-hold open to close, minus the sector ETF's (the news outcomes'
 * code: packages/engine/src/news/measure.ts). Hit: the abnormal return's
 * sign is the claimed direction.
 *
 * Pure.
 */

import { holdReturn, splitFactor, windowSessions } from "../../../../../packages/engine/src/news/measure.ts";
import type { DayBar, Listing, Split } from "../../../../../packages/engine/src/news/store.ts";
import { CLAIM_WINDOW_SESSIONS, MIN_LINK_EVENTS, type AffectedCompany, type Claim, type ClaimOutcome } from "./types.ts";

const LINK_WORDS: Record<AffectedCompany["link"], string> = { primary: "the primary company", graph: "a graph link", related: "a related company outside the filing graph", candidate: "a candidate link" };

/** Claims and hypotheses for the affected companies. `etfOf` gives each ticker's sector ETF. Pure. */
export function buildClaims(affected: readonly AffectedCompany[], processedAt: string, etfOf: (ticker: string) => string, windowSessions = CLAIM_WINDOW_SESSIONS): Claim[] {
  const out: Claim[] = [];
  const seen = new Set<string>();
  for (const a of affected) {
    if (a.direction !== "positive" && a.direction !== "negative") continue;
    if (seen.has(a.ticker)) continue;
    seen.add(a.ticker);
    const measured = a.link === "graph" && a.history?.status === "measured" && a.history.n >= MIN_LINK_EVENTS;
    const etf = etfOf(a.ticker);
    const span = `${a.direction} vs its sector (${etf}) over the next ${windowSessions} sessions`;
    out.push({
      ticker: a.ticker,
      kind: measured ? "claim" : "hypothesis",
      link: a.link,
      role: a.role,
      direction: a.direction,
      windowSessions,
      startsAfter: processedAt,
      etf,
      statement: measured
        ? `${a.ticker}, ${span}`
        : `${a.ticker}, ${span} (hypothesis only: ${a.link === "graph" ? "the link has no measured history" : `${LINK_WORDS[a.link]} has no measured link history`})`,
      linkN: a.history ? a.history.n : null,
      linkHits: a.history ? a.history.hits : null,
    });
  }
  return out;
}

export type ScoreInput = {
  claim: Pick<Claim, "ticker" | "direction" | "windowSessions" | "startsAfter" | "etf">;
  /** Last session with prices for every series. */
  lastDate: string;
  stockBars: ReadonlyMap<string, DayBar> | undefined;
  etfBars: ReadonlyMap<string, DayBar> | undefined;
  splits: readonly Split[];
  listings: readonly Listing[];
};

/** The outcome of a claim whose window has closed, or null while it is still open. Pure. */
export function scoreClaim(input: ScoreInput): ClaimOutcome | null {
  const { claim } = input;
  const span = windowSessions(claim.startsAfter, claim.windowSessions, input.lastDate);
  if (!span) return null;
  const base: ClaimOutcome = { entryDate: span.entry, exitDate: span.exit, stockReturn: null, etfReturn: null, abnormalReturn: null, hit: null, status: "ok" };
  // The engine's price readers spell share classes with a dot, as claims do.
  const ticker = claim.ticker.replace(/-/g, ".");
  const cut = input.listings.find((l) => l.ticker === ticker && l.status === "cut");
  if (cut && span.entry < cut.listedFrom) return { ...base, status: "listing_cut" };
  if (!input.stockBars || !input.stockBars.size) return { ...base, status: "no_prices" };
  const stock = holdReturn(input.stockBars, span.entry, span.exit, splitFactor(input.splits, ticker, span.entry, span.exit));
  if (stock === null) return { ...base, status: "missing_price" };
  const etf = input.etfBars ? holdReturn(input.etfBars, span.entry, span.exit) : null;
  if (etf === null) return { ...base, stockReturn: stock, status: "no_etf_prices" };
  const abnormal = stock - etf;
  const want = claim.direction === "positive" ? 1 : -1;
  return { ...base, stockReturn: stock, etfReturn: etf, abnormalReturn: abnormal, hit: Math.sign(abnormal) === want };
}

export const CLAIM_METHOD = `Claims are made only for graph links with a measured history (${MIN_LINK_EVENTS} or more past events) and a clear direction; every other clear direction is kept as a hypothesis. Both are scored the same way: from the first NYSE open after processing to the close of the ${CLAIM_WINDOW_SESSIONS}th session, the stock's buy-and-hold return (prices_daily, splits applied, listing cuts honored) minus its SPDR sector ETF's (Yahoo daily bars); a hit when the sign of that abnormal return is the claimed direction.`;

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

/**
 * News processing link learning v1: graph links learn from their scored
 * claims and hypotheses, and candidate links (companies a story affects that
 * are not in the filing graph) are promoted only on evidence. Used by the
 * engine CLI news-score and the report script; the SQL twin of linkStats is
 * public.news_link_stats (migration 20261213_news_link_history.sql).
 *
 *   - Independence: several stories about one event make one observation.
 *     For a link (or a candidate pair) an observation counts only when its
 *     scoring window does not overlap one already counted; the earliest
 *     window wins, then the lowest claim id (the first processed).
 *   - Stats: n, hits, hit rate, Wilson 95% lower bound (z = 1.96), mean
 *     abnormal return and mean aligned return (abnormal times the claimed
 *     sign); "measured" at n >= MIN_LINK_EVENTS. Point in time: only rows
 *     scored before `asOf`.
 *   - Promotion (PROMOTION_RULE): at least MIN_PROMOTION_EVENTS independent
 *     events name the pair, all with one role that is a graph relation, at
 *     least MIN_PROMOTION_EVENTS of them scored 'ok', and every scored one a
 *     hit. Never a pair of one issuer or a parent and its spin-off
 *     (issuer.ts).
 *
 * Pure. No model is involved in any number here.
 */

import type { IssuerRelation } from "./issuer.ts";

export const LINK_METHOD_VERSION = "link-history-v1";
export const MIN_LINK_EVENTS = 10;
export const WILSON_Z = 1.96;
export const PROMOTION_RULE = "promote-v1";
export const MIN_PROMOTION_EVENTS = 3;
export const GRAPH_RELATIONS = ["supplier", "customer", "competitor", "partner"] as const;
export type GraphRelation = (typeof GRAPH_RELATIONS)[number];

/** Wilson score interval for k successes of n (95% by default); [NaN, NaN] when n is 0. Pure. */
export function wilsonInterval(k: number, n: number, z = WILSON_Z): [number, number] {
  if (!(n > 0)) return [NaN, NaN];
  const p = k / n;
  const z2 = z * z;
  const den = 1 + z2 / n;
  const c = (p + z2 / (2 * n)) / den;
  const h = (z * Math.sqrt(Math.max(0, (p * (1 - p)) / n + z2 / (4 * n * n)))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** Wilson 95% lower bound, or null when n is 0. Pure. */
export function wilsonLower(k: number, n: number, z = WILSON_Z): number | null {
  return n > 0 ? wilsonInterval(k, n, z)[0] : null;
}

/** Tickers as the news store spells them (BRK.B). */
export const dottedTicker = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");

/** "<PRIMARY>><TICKER>:<relation>": the directed link a story at PRIMARY uses. Pure. */
export function linkIdOf(primary: string, ticker: string, relation: string): string {
  return `${dottedTicker(primary)}>${dottedTicker(ticker)}:${relation}`;
}

/** "<PRIMARY>><TICKER>": a candidate pair. Pure. */
export function pairKeyOf(primary: string, ticker: string): string {
  return `${dottedTicker(primary)}>${dottedTicker(ticker)}`;
}

/** "<PRIMARY>|<window start>". Pure. */
export function eventKeyOf(primary: string, windowStart: string): string {
  return `${dottedTicker(primary)}|${windowStart}`;
}

export type Windowed = { key: string; windowStart: string; windowEnd: string; claimId: number };

/**
 * The observations that count, per key (link or pair): sorted by window start
 * then claim id, each kept only when its window does not overlap one already
 * kept for the same key. `kept` are observations already counted (stored
 * history): new ones may not overlap them either. Pure.
 */
export function independent<T extends Windowed>(items: readonly T[], kept: readonly Windowed[] = []): T[] {
  const byKey = new Map<string, { s: string; e: string }[]>();
  for (const k of kept) (byKey.get(k.key) ?? byKey.set(k.key, []).get(k.key)!).push({ s: k.windowStart, e: k.windowEnd });
  const out: T[] = [];
  const sorted = [...items].sort((a, b) => a.key.localeCompare(b.key) || a.windowStart.localeCompare(b.windowStart) || a.claimId - b.claimId);
  for (const x of sorted) {
    const list = byKey.get(x.key) ?? byKey.set(x.key, []).get(x.key)!;
    if (list.some((w) => x.windowStart <= w.e && w.s <= x.windowEnd)) continue;
    list.push({ s: x.windowStart, e: x.windowEnd });
    out.push(x);
  }
  return out;
}

export type HistoryRow = { linkId: string; eventKey: string; direction: "positive" | "negative"; abnormalReturn: number; hit: boolean; scoredAt: string; superseded?: boolean };

export type LinkStats = {
  linkId: string;
  n: number;
  hits: number;
  hitRate: number | null;
  wilsonLower: number | null;
  meanAbnormal: number | null;
  meanAligned: number | null;
  status: "measured" | "unmeasured";
};

/** Stats per link from history rows scored before `asOf` (not superseded), one row per event. Pure. */
export function linkStats(rows: readonly HistoryRow[], asOf: string): Map<string, LinkStats> {
  const at = Date.parse(asOf);
  const one = new Map<string, HistoryRow>();
  for (const r of rows) {
    if (r.superseded || !(Date.parse(r.scoredAt) < at)) continue;
    const k = `${r.linkId}\u0000${r.eventKey}`;
    const prev = one.get(k);
    if (!prev || Date.parse(r.scoredAt) > Date.parse(prev.scoredAt)) one.set(k, r);
  }
  const by = new Map<string, HistoryRow[]>();
  for (const r of one.values()) (by.get(r.linkId) ?? by.set(r.linkId, []).get(r.linkId)!).push(r);
  const out = new Map<string, LinkStats>();
  for (const [linkId, list] of by) out.set(linkId, summarize(linkId, list));
  return out;
}

/** n, hits, hit rate, Wilson lower bound and means of a set of scored observations. Pure. */
export function summarize(linkId: string, list: readonly { direction: "positive" | "negative"; abnormalReturn: number; hit: boolean }[]): LinkStats {
  const n = list.length;
  const hits = list.filter((r) => r.hit).length;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    linkId,
    n,
    hits,
    hitRate: n ? hits / n : null,
    wilsonLower: wilsonLower(hits, n),
    meanAbnormal: mean(list.map((r) => r.abnormalReturn)),
    meanAligned: mean(list.map((r) => r.abnormalReturn * (r.direction === "positive" ? 1 : -1))),
    status: n >= MIN_LINK_EVENTS ? "measured" : "unmeasured",
  };
}

export type CandidateObservation = Windowed & {
  role: string;
  direction: "positive" | "negative";
  storyId: string;
  /** The claim's current score: null while not scored. */
  score: { status: string; hit: boolean | null } | null;
};

export type PromotionDecision = {
  promote: boolean;
  reason: string;
  relation: GraphRelation | null;
  independentEvents: number;
  scoredEvents: number;
  hits: number;
  events: { storyId: string; claimId: number; windowStart: string; role: string; direction: string; status: string | null; hit: boolean | null }[];
};

/**
 * Whether a candidate pair (all its observations, one key) is promoted under
 * PROMOTION_RULE. `issuer` is the pair's issuer relation (issuer.ts): a
 * same-issuer pair or a corporate relation (parent and spin-off) is never
 * promoted, whatever its record. Pure.
 */
export function promotionDecision(obs: readonly CandidateObservation[], issuer: IssuerRelation | null = null): PromotionDecision {
  const ind = independent(obs);
  const scored = ind.filter((o) => o.score?.status === "ok" && o.score.hit !== null);
  const hits = scored.filter((o) => o.score!.hit).length;
  const roles = [...new Set(ind.map((o) => o.role))];
  const base = {
    independentEvents: ind.length,
    scoredEvents: scored.length,
    hits,
    events: ind.map((o) => ({ storyId: o.storyId, claimId: o.claimId, windowStart: o.windowStart, role: o.role, direction: o.direction, status: o.score?.status ?? null, hit: o.score?.hit ?? null })),
  };
  const relation = roles.length === 1 && (GRAPH_RELATIONS as readonly string[]).includes(roles[0]!) ? (roles[0] as GraphRelation) : null;
  const no = (reason: string): PromotionDecision => ({ promote: false, reason, relation, ...base });
  if (issuer) return no(issuer.kind === "same_issuer" ? `same issuer, never a link: ${issuer.reason}` : `corporate relation, kept out of ripple promotion: ${issuer.reason}`);
  if (ind.length < MIN_PROMOTION_EVENTS) return no(`${ind.length} independent event${ind.length === 1 ? "" : "s"}, ${MIN_PROMOTION_EVENTS} needed`);
  if (roles.length !== 1) return no(`the stories give different roles (${roles.join(", ")})`);
  if (!relation) return no(`the role "${roles[0]}" is not a graph relation (supplier, customer, competitor, partner)`);
  if (scored.length < MIN_PROMOTION_EVENTS) return no(`${scored.length} of ${ind.length} independent events scored, ${MIN_PROMOTION_EVENTS} needed`);
  if (hits < scored.length) return no(`${scored.length - hits} of ${scored.length} scored events went against the stated direction`);
  return { promote: true, reason: `${scored.length} independent scored events, every one a hit, one role (${relation})`, relation, ...base };
}

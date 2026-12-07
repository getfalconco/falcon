/**
 * News processing: the primary company's links in Falcon's point-in-time
 * filing graph (packages/engine/data/graph-pit.json, links stated in annual
 * reports with the date each was first stated) and each link's measured
 * history.
 *
 * Measured history (no per-link record is stored anywhere in Falcon: the
 * scoreboard's 'forecast' matchups carry no per-link sample, ripple_outcomes
 * is empty), computed point in time from public.historical_events:
 *   - events: the primary's past 8-K Item 2.02 filings of the kinds that
 *     match the story (an earnings result -> 'earnings', a guidance change ->
 *     'preliminary'), filed before the story, with the primary's two-day
 *     abnormal return vs its sector ETF (abnormal_return_d0_d1) not null and
 *     not zero; any other event type has no stored history, so its links are
 *     unmeasured;
 *   - only events on or after the link's first report (first_seen) and
 *     before a report that dropped it (ended_at): a link is never used
 *     before Falcon could have known it;
 *   - the linked stock's two-day abnormal return over the same sessions
 *     (close of the session before d0 to close of d1) minus its SPDR
 *     sector ETF's (the same ETF map as study/earnings-events.ts), Yahoo
 *     daily closes (split-adjusted) as historical_events uses;
 *   - a hit: that abnormal return has the sign the role implies, the
 *     primary's own sign for a supplier, customer, partner or peer, the
 *     opposite for a competitor.
 * n below MIN_LINK_EVENTS is "unmeasured" (n is still reported).
 *
 * Pure apart from the graph file this module is given.
 */

import { MIN_LINK_EVENTS, type GraphInfo, type LinkHistory, type Role } from "./types.ts";
import tickerAudit from "../../../../../packages/engine/data/graph-ticker-audit.json";
import type { TickerAuditFile } from "./ticker-audit.ts";

/**
 * The graph's ticker audit (scripts/graph-ticker-audit.mts, ticker-audit.ts):
 * links whose ticker is not the company the filing named are dropped here,
 * and a company renamed since a filing named it keeps its former name
 * ("P" is Everpure, Inc., formerly Pure Storage, ticker PSTG until 2026).
 */
const AUDIT = tickerAudit as unknown as TickerAuditFile;
const DROPPED = new Set(AUDIT.drop.map((d) => d.id));

/** The name a company had before a rename since 2024 (P -> "Pure Storage"), or null. Pure. */
export function formerNameOf(ticker: string): string | null {
  const t = ticker.toUpperCase();
  return AUDIT.renamed[t] ?? AUDIT.renamed[t.replace(/\./g, "-")] ?? null;
}

/** One edge as graph-pit.json stores it (the fields read here). */
export type PitEdge = {
  id?: string;
  from: string;
  to: string | null;
  toName?: string | null;
  category: string;
  tier: string;
  firstSeen: { filedAt: string } | string;
  endedAt: string | null;
  basis: string;
  current?: boolean;
};

/** A link seen from the primary: `ticker` is the primary's `relation` (a supplier sells to the primary). */
export type PrimaryLink = { ticker: string; name: string | null } & GraphInfo;

const INVERSE: Record<string, string> = { supplier: "customer", customer: "supplier", competitor: "competitor", partner: "partner" };
const TIER_RANK: Record<string, number> = { critical: 0, important: 1, marginal: 2 };

/** Graph tickers spell share classes with a dash (BRK-B); the news store with a dot. */
export const dotted = (t: string) => t.toUpperCase().replace(/-/g, ".");
const firstSeenOf = (e: PitEdge) => (typeof e.firstSeen === "string" ? e.firstSeen : e.firstSeen?.filedAt ?? "");

/**
 * The primary's links known on `asOf` (YYYY-MM-DD): first stated on or
 * before it and not dropped by then, one per company (the strongest tier),
 * strongest first. Links the ticker audit dropped are left out. Pure.
 */
export function linksAsOf(edges: readonly PitEdge[], primary: string, asOf: string): PrimaryLink[] {
  const p = dotted(primary);
  const out = new Map<string, PrimaryLink>();
  for (const e of edges) {
    if (!e.to) continue;
    if (e.id && DROPPED.has(e.id)) continue;
    const from = dotted(e.from);
    const to = dotted(e.to);
    if (from !== p && to !== p) continue;
    const first = firstSeenOf(e);
    if (!first || first > asOf) continue;
    if (e.endedAt && e.endedAt <= asOf) continue;
    const other = from === p ? to : from;
    if (other === p) continue;
    const relation = from === p ? e.category : INVERSE[e.category] ?? e.category;
    const prev = out.get(other);
    if (prev && (TIER_RANK[prev.tier] ?? 3) <= (TIER_RANK[e.tier] ?? 3)) continue;
    out.set(other, { ticker: other, name: from === p ? (e.toName ?? null) : null, relation, tier: e.tier, firstSeen: prev && prev.firstSeen < first ? prev.firstSeen : first, basis: e.basis, endedAt: e.endedAt ?? null });
  }
  return [...out.values()].sort((a, b) => (TIER_RANK[a.tier] ?? 3) - (TIER_RANK[b.tier] ?? 3) || a.ticker.localeCompare(b.ticker));
}

/** The role a relation gives the linked company (graph relations, and "peer" from related.ts). Pure. */
export function roleOfRelation(relation: string): Role {
  return relation === "supplier" || relation === "customer" || relation === "competitor" || relation === "partner" || relation === "peer" ? relation : "other";
}

/** +1 when the role implies moving with the primary, -1 against it (a competitor). Pure. */
export function roleSign(role: Role): 1 | -1 {
  return role === "competitor" ? -1 : 1;
}

/** historical_events kinds that match a story's event type, or null when Falcon stores no history for it. Pure. */
export function historyKinds(eventType: string): string[] | null {
  if (eventType === "earnings_result") return ["earnings"];
  if (eventType === "guidance_change") return ["preliminary"];
  return null;
}

export type PastEvent = {
  /** First session the market could react (historical_events.event_date). */
  eventDate: string;
  /** Filing date (New York) of the 8-K. */
  filedDate: string;
  /** The primary's two-day abnormal return vs its sector ETF. */
  primaryAbnormal: number;
};

/** Closes by New York date. */
export type Closes = ReadonlyMap<string, number>;

/**
 * The linked stock's measured history over the primary's past events. `sessions`
 * is the NYSE calendar covering the events (ascending), used to find the
 * session before d0 and d1. Pure.
 */
export function measureLinkHistory(input: {
  events: readonly PastEvent[];
  link: { firstSeen: string; endedAt: string | null };
  role: Role;
  eventKinds: string[] | null;
  stock: Closes | null;
  etf: Closes | null;
  sessions: readonly string[];
}): LinkHistory {
  const sign = roleSign(input.role);
  const base: LinkHistory = {
    status: "unmeasured",
    n: 0,
    hits: 0,
    hitRate: null,
    meanAligned: null,
    impliedSign: sign === 1 ? "same" : "opposite",
    eventKinds: input.eventKinds,
    firstSeen: input.link.firstSeen,
  };
  if (!input.eventKinds) return { ...base, reason: "Falcon stores no past events of this kind, so the link has no measured history" };
  const known = input.events.filter((e) => e.filedDate >= input.link.firstSeen && (!input.link.endedAt || e.filedDate < input.link.endedAt) && e.primaryAbnormal !== 0);
  if (!known.length) return { ...base, reason: "no past events of the primary since the link was first stated" };
  if (!input.stock || !input.etf) return { ...base, reason: "no daily prices for the linked stock or its sector ETF" };
  const index = new Map(input.sessions.map((d, i) => [d, i]));
  let n = 0;
  let hits = 0;
  let aligned = 0;
  for (const e of known) {
    const i = index.get(e.eventDate);
    if (i === undefined || i < 1 || i + 1 >= input.sessions.length) continue;
    const before = input.sessions[i - 1]!;
    const d1 = input.sessions[i + 1]!;
    const r = (c: Closes) => {
      const a = c.get(before);
      const b = c.get(d1);
      return a && b && a > 0 && b > 0 ? b / a - 1 : null;
    };
    const rs = r(input.stock);
    const re = r(input.etf);
    if (rs === null || re === null) continue;
    const abn = rs - re;
    const implied = Math.sign(e.primaryAbnormal) * sign;
    n++;
    if (Math.sign(abn) === implied) hits++;
    aligned += abn * implied;
  }
  const out: LinkHistory = { ...base, n, hits, hitRate: n ? hits / n : null, meanAligned: n ? aligned / n : null };
  if (n < MIN_LINK_EVENTS) return { ...out, status: "unmeasured", reason: `${n} past event${n === 1 ? "" : "s"} since the link was first stated, under the ${MIN_LINK_EVENTS} needed` };
  return { ...out, status: "measured" };
}

/** "43 events, 61%" or "unmeasured". Pure. */
export function historyLabel(h: LinkHistory | null): string {
  if (!h || h.status !== "measured" || h.hitRate === null) return "unmeasured";
  return `${h.n} events, ${Math.round(h.hitRate * 100)}%`;
}

export const LINK_METHOD = `Point in time from historical_events: the primary's past 8-K Item 2.02 events of the matching kind (earnings results, or preliminary results and guidance), filed on or after the link's first annual report and before any report that dropped it. For each, the linked stock's two-day abnormal return (close before the reaction day to close of the next session, minus its SPDR sector ETF, Yahoo daily closes) is a hit when its sign is the one the role implies: the primary's own two-day abnormal sign for a supplier, customer, partner or peer, the opposite for a competitor. Fewer than ${MIN_LINK_EVENTS} events: unmeasured.`;

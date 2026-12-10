/**
 * News processing: repeated claims. Several stories about one event often
 * make the same link claim (a Synopsys beat reported ten times gives ten
 * SNPS > CDNS claims). Shown once per link and event with the number of
 * stories, never as repeated rows.
 *
 *   Link   the story's primary, the claimed ticker and the direction.
 *   Event  the same rule the scorer uses for link history and promotions
 *          (packages/engine/src/news/link-learning.ts independent): claims
 *          sorted by window start, then the first processed; a claim whose
 *          scoring window overlaps the first one of a group joins it. The
 *          window is the scorer's own (claim-score.ts anchorOf, windowOf).
 *
 * Display only: scores and link records already count one event once.
 * Pure apart from the NYSE calendar. No model is involved.
 */

import { anchorOf, windowOf, type TimeFacts } from "../../../../../packages/engine/src/news/claim-score.ts";
import { dottedTicker } from "../../../../../packages/engine/src/news/link-learning.ts";

/** One stored claim or hypothesis with what grouping needs (news_claims joined to news_processing). */
export type ClaimSighting = TimeFacts & {
  claimId: string;
  storyId: string;
  primary: string | null;
  ticker: string;
  direction: "positive" | "negative";
  windowSessions: number;
  headline: string | null;
};

/** The link and event a claim belongs to, across stories. */
export type ClaimRepeat = {
  /** "SNPS>CDNS:positive". */
  link: string;
  /** First session of the group's first window (the event's anchor). */
  windowStart: string;
  /** Distinct stories that made this claim for this event (this one included). */
  stories: number;
  /** Headlines of those stories, first processed first (at most 8). */
  headlines: string[];
};

const linkOf = (c: Pick<ClaimSighting, "primary" | "ticker" | "direction">) => `${dottedTicker(c.primary ?? "?")}>${dottedTicker(c.ticker)}:${c.direction}`;

type Placed = { c: ClaimSighting; start: string; end: string; at: number };

/** Claims grouped by link and event (see the header), each group oldest first. Claims without a window stay alone. Pure. */
export function groupByLinkEvent(claims: readonly ClaimSighting[]): ClaimSighting[][] {
  const byLink = new Map<string, Placed[]>();
  const alone: ClaimSighting[][] = [];
  for (const c of claims) {
    const a = anchorOf(c);
    const w = a.kind === "unknown" ? null : windowOf(a.at, c.windowSessions);
    if (!w) {
      alone.push([c]);
      continue;
    }
    const k = linkOf(c);
    (byLink.get(k) ?? byLink.set(k, []).get(k)!).push({ c, start: w.entry, end: w.exit, at: Date.parse(c.startsAfter) });
  }
  const out: ClaimSighting[][] = [];
  for (const list of byLink.values()) {
    list.sort((x, y) => x.start.localeCompare(y.start) || x.at - y.at || Number(x.c.claimId) - Number(y.c.claimId));
    const groups: { first: Placed; items: Placed[] }[] = [];
    for (const p of list) {
      const g = groups.find((x) => p.start <= x.first.end && x.first.start <= p.end);
      if (g) g.items.push(p);
      else groups.push({ first: p, items: [p] });
    }
    for (const g of groups) out.push(g.items.sort((x, y) => x.at - y.at).map((x) => x.c));
  }
  return [...out, ...alone];
}

/** The repeat of each claim of one story (by ticker) among `all` claims on the same links. Pure. */
export function repeatsOf(storyId: string, all: readonly ClaimSighting[]): Map<string, ClaimRepeat> {
  const out = new Map<string, ClaimRepeat>();
  for (const g of groupByLinkEvent(all)) {
    const mine = g.find((c) => c.storyId === storyId);
    if (!mine) continue;
    const seen = new Set<string>();
    const headlines: string[] = [];
    for (const c of g) {
      if (seen.has(c.storyId)) continue;
      seen.add(c.storyId);
      if (c.headline && headlines.length < 8) headlines.push(c.headline);
    }
    const a = anchorOf(g[0]!);
    const w = a.kind === "unknown" ? null : windowOf(a.at, g[0]!.windowSessions);
    out.set(dottedTicker(mine.ticker), { link: linkOf(mine), windowStart: w?.entry ?? "", stories: seen.size, headlines });
  }
  return out;
}

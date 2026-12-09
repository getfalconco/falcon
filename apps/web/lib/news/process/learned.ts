/**
 * News processing: what the links learned from Falcon's own scored claims
 * and hypotheses (the engine's news-score job), read point in time.
 *
 *   readScoredLinks     public.news_link_stats(as_of, primary): each graph
 *                       link's scored record, only scores completed before
 *                       `asOf` (migration 20261213_news_link_history.sql).
 *   readPromotedEdges   public.news_link_promotions made before `asOf`, as
 *                       graph edges (basis "promoted") for linksAsOf.
 *
 * Both return nothing when the tables are missing or the read fails: the
 * analysis then runs on the filing graph and past-events history alone.
 * Server only.
 */

import type pg from "pg";
import { dottedTicker, linkIdOf } from "../../../../../packages/engine/src/news/link-learning.ts";
import type { PitEdge } from "./links.ts";
import type { ScoredLinkStats } from "./types.ts";

export { linkIdOf };

type StatsRow = { link_id: string; n: number; hits: number; hit_rate: number | null; wilson_lower: number | null; mean_abnormal: number | null; mean_aligned: number | null; status: "measured" | "unmeasured" };

/** Scored records of the primary's links as of `asOf`, by link id. */
export async function readScoredLinks(pool: pg.Pool, primary: string, asOf: string): Promise<Map<string, ScoredLinkStats>> {
  try {
    const { rows } = await pool.query<StatsRow>(`select link_id, n, hits, hit_rate, wilson_lower, mean_abnormal, mean_aligned, status from public.news_link_stats($1::timestamptz, $2)`, [asOf, dottedTicker(primary)]);
    return new Map(
      rows.map((r) => [
        r.link_id,
        { linkId: r.link_id, status: r.status, n: Number(r.n), hits: Number(r.hits), hitRate: r.hit_rate, wilsonLower: r.wilson_lower, meanAbnormal: r.mean_abnormal, meanAligned: r.mean_aligned, asOf },
      ]),
    );
  } catch {
    return new Map();
  }
}

/** Candidate links promoted into the graph before `asOf`, for the primary, as point-in-time edges. */
export async function readPromotedEdges(pool: pg.Pool, primary: string, asOf: string): Promise<PitEdge[]> {
  try {
    const { rows } = await pool.query<{ id: string; primary_ticker: string; ticker: string; relation: string; promoted_at: Date }>(
      `select id::text as id, primary_ticker, ticker, relation, promoted_at from public.news_link_promotions where primary_ticker = $1 and promoted_at < $2::timestamptz`,
      [dottedTicker(primary), asOf],
    );
    return rows.map((r) => ({
      id: `promoted:${r.id}`,
      from: r.primary_ticker,
      to: r.ticker,
      category: r.relation,
      tier: "marginal",
      firstSeen: r.promoted_at.toISOString().slice(0, 10),
      endedAt: null,
      basis: "promoted",
    }));
  } catch {
    return [];
  }
}

export const SCORED_LINK_METHOD =
  "Scored record (a separate measure): Falcon's own earlier claims and hypotheses on the same graph link, each scored after its 5-session window (stock minus its SPDR sector ETF, prices_daily), one per independent event, only scores completed before this analysis; n, hit rate and its Wilson 95% lower bound. Measured at 10 or more events. Candidate links promoted into the graph by the evidence rule count as graph links from their promotion.";

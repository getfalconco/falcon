/**
 * News processing: what the links learned from earlier scored claims. The
 * record itself (score/link-learning.ts linkStats) comes from the caller as
 * ProcessData.scoredLinks, links it promoted as ProcessData.promotedEdges.
 */

export { linkIdOf } from "../score/link-learning.ts";

export const SCORED_LINK_METHOD =
  "Scored record (a separate measure): Falcon's own earlier claims and hypotheses on the same graph link, each scored after its 5-session window (stock minus its SPDR sector ETF), one per independent event, only scores completed before this analysis; n, hit rate and its Wilson 95% lower bound. Measured at 10 or more events. Candidate links promoted into the graph by the evidence rule count as graph links from their promotion.";

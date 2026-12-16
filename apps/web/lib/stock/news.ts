import type { ChartNews } from "./chart";

/**
 * Labels and order for the stock page's News list (Overview > News), from
 * stored data only (lib/stock/news-server.ts reads it):
 *
 *   impact     the story's newest classification (public.news_classifications
 *              impact: the impact-rule-v2 post-filtered impact where the rule
 *              ran, the model's before; the impact the app shows elsewhere)
 *   relation   this ticker's role in that classification's affected
 *              companies: primary ("About NVDA"), or its role relative to the
 *              story's company (competitor, supplier, customer); others omitted
 *   direction  only when this ticker is the story's own (primary)
 *              company: what the news says for it, a summary of the story,
 *              not a forecast. From the story's processing when it has one
 *              (news_processing result.affected, claims-v3 results, the
 *              entry linked as primary), else the classification's
 *              direction for the primary. A linked company (competitor,
 *              supplier, customer, peer) never gets one. Positive or
 *              negative only
 *
 * Pure; type-only TypeScript syntax, so node --test can run it through tsx.
 */

export type NewsImpact = "high" | "mid" | "low" | "none";
export type NewsRelation = "primary" | "competitor" | "supplier" | "customer";

export type NewsListItem = ChartNews & {
  /** null: not classified. */
  impact: NewsImpact | null;
  relation: NewsRelation | null;
  direction: "positive" | "negative" | null;
  /** The story has a finished processing (its analysis view). */
  processed: boolean;
};

type Affected = { ticker?: unknown; role?: unknown; link?: unknown; direction?: unknown; directionBasis?: unknown };

const IMPACTS = new Set(["high", "mid", "low", "none"]);
const RELATIONS = new Set(["primary", "competitor", "supplier", "customer"]);
const sameTicker = (a: Affected, t: string) => typeof a.ticker === "string" && a.ticker.trim().toUpperCase() === t;
const signOf = (v: unknown) => (v === "positive" || v === "negative" ? v : null);

/** One story's labels for `ticker`. Pure. */
export function storyLabels(
  ticker: string,
  classification: { impact: unknown; affected: unknown } | null,
  processing: { affected: unknown } | null,
): Pick<NewsListItem, "impact" | "relation" | "direction" | "processed"> {
  const t = ticker.toUpperCase();
  const impact = classification && typeof classification.impact === "string" && IMPACTS.has(classification.impact) ? (classification.impact as NewsImpact) : null;
  const affected = Array.isArray(classification?.affected) ? (classification!.affected as Affected[]) : [];
  const mine = affected.find((a) => a && sameTicker(a, t));
  const role = typeof mine?.role === "string" ? mine.role : null;
  const relation = role && RELATIONS.has(role) ? (role as NewsRelation) : null;
  const processed = processing !== null;
  const done = Array.isArray(processing?.affected) ? (processing!.affected as Affected[]).find((a) => a && sameTicker(a, t)) : undefined;
  // The story's own company only; linked companies carry no direction label.
  let direction: NewsListItem["direction"] = null;
  if (done && done.directionBasis !== undefined) direction = done.link === "primary" ? signOf(done.direction) : null;
  else if (role === "primary") direction = signOf(mine?.direction);
  return { impact, relation, direction, processed };
}

const RANK: Record<string, number> = { high: 0, mid: 1 };

/** High, then mid, then the rest; newest first within each. Pure. */
export function sortNewsList<T extends { impact: NewsImpact | null; at: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (RANK[a.impact ?? ""] ?? 2) - (RANK[b.impact ?? ""] ?? 2) || +new Date(b.at) - +new Date(a.at));
}

/** Shown before "Show all news": high and mid impact. Pure. */
export const shownByDefault = (n: { impact: NewsImpact | null }) => n.impact === "high" || n.impact === "mid";

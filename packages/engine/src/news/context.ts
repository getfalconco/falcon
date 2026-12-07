/**
 * What the classifier sees besides the story's text: the primary ticker's
 * top links in Falcon's filing graph (packages/engine/data/graph.json, links
 * stated in annual reports), the companies the text names (matched by SEC
 * name or ticker against the news universe), and the tickers the news store
 * tagged. The union is the "grounded" set: an affected ticker outside it was
 * not in the text or the graph, so the classifier's output drops it.
 *
 * Pure apart from loadGraph (reads the graph file).
 */

import fs from "node:fs";
import path from "node:path";
import { ENGINE_ROOT } from "../http.ts";
import { companyAliases, mentionAt, misnamedTicker, nameAliases } from "../../../../apps/web/lib/news/relevance.ts";
import type { Story } from "./stories.ts";

export type Relation = "supplier" | "customer" | "competitor" | "partner";

/** A link seen from the primary ticker: `ticker` is the primary's `relation`. */
export type GraphLink = { ticker: string; name: string; relation: Relation; tier: string };

type GraphEdge = { from: string; to: string | null; toName?: string; category: string; tier: string };
export type GraphIndex = { links: Map<string, GraphLink[]>; names: Map<string, string> };

/** Graph tickers spell share classes with a dash (BRK-B); the news universe with a dot. */
export const dotted = (t: string) => t.toUpperCase().replace(/-/g, ".");

const INVERSE: Record<Relation, Relation> = { supplier: "customer", customer: "supplier", competitor: "competitor", partner: "partner" };
const TIER_RANK: Record<string, number> = { critical: 0, important: 1, marginal: 2 };
const RELATION_RANK: Record<Relation, number> = { supplier: 0, customer: 0, partner: 1, competitor: 2 };

/** Links per ticker, both directions, best first: tier, then supply chain before partners and competitors. Pure. */
export function indexGraph(graph: { names?: Record<string, string>; edges: GraphEdge[] }): GraphIndex {
  const names = new Map(Object.entries(graph.names ?? {}).map(([t, n]) => [dotted(t), n]));
  const links = new Map<string, GraphLink[]>();
  const push = (a: string, l: GraphLink) => {
    const list = links.get(a) ?? [];
    if (!list.some((x) => x.ticker === l.ticker && x.relation === l.relation)) list.push(l);
    links.set(a, list);
  };
  for (const e of graph.edges) {
    if (!e.to || !e.from) continue;
    const rel = e.category as Relation;
    if (!(rel in INVERSE)) continue;
    const from = dotted(e.from);
    const to = dotted(e.to);
    if (from === to) continue;
    // Edge: `to` is `from`'s `category` (to is a supplier of from).
    push(from, { ticker: to, name: names.get(to) ?? e.toName ?? to, relation: rel, tier: e.tier });
    push(to, { ticker: from, name: names.get(from) ?? from, relation: INVERSE[rel], tier: e.tier });
  }
  for (const list of links.values()) list.sort((a, b) => (TIER_RANK[a.tier] ?? 3) - (TIER_RANK[b.tier] ?? 3) || RELATION_RANK[a.relation] - RELATION_RANK[b.relation] || a.ticker.localeCompare(b.ticker));
  return { links, names };
}

let graphCache: GraphIndex | null = null;

export function loadGraph(file = path.join(ENGINE_ROOT, "data", "graph.json")): GraphIndex {
  if (graphCache) return graphCache;
  graphCache = indexGraph(JSON.parse(fs.readFileSync(file, "utf8")) as { names?: Record<string, string>; edges: GraphEdge[] });
  return graphCache;
}

/** A ticker's top graph links. Pure. */
export function topLinks(index: GraphIndex, ticker: string | null, limit = 12): GraphLink[] {
  return ticker ? (index.links.get(dotted(ticker)) ?? []).slice(0, limit) : [];
}

// ---------------------------------------------------------------- names in text

export type NameIndex = { byWord: Map<string, Array<{ ticker: string; aliases: string[] }>>; universe: Set<string>; names: Map<string, string> };

/** Universe companies keyed by the first word of each of their aliases. Pure. */
export function indexNames(names: ReadonlyMap<string, string>, universe: ReadonlySet<string>): NameIndex {
  const byWord = new Map<string, Array<{ ticker: string; aliases: string[] }>>();
  for (const [ticker, name] of names) {
    if (!universe.has(ticker)) continue;
    const aliases = nameAliases(name);
    for (const w of new Set(aliases.map((a) => a.split(" ")[0]!))) {
      const list = byWord.get(w) ?? [];
      list.push({ ticker, aliases });
      byWord.set(w, list);
    }
  }
  return { byWord, universe: new Set(universe), names: new Map(names) };
}

/** Explicit ticker forms: $MRVL, (NASDAQ: MRVL), (MRVL). */
const TICKER_FORMS = [/\$([A-Z]{1,5}(?:\.[A-Z])?)\b/g, /\((?:nasdaq|nyse|nyse american|amex|nysearca|cboe|otc)\s*:\s*([A-Z]{1,5}(?:\.[A-Z])?)\)/gi, /\(([A-Z]{2,5}(?:\.[A-Z])?)\)/g];

/**
 * Universe tickers the text names, in order of first mention: by company
 * name (an alias of its SEC name) or an explicit ticker form. Name matching
 * can be wrong ("price target" names Target), so the classifier is told
 * these are candidates. Pure.
 */
export function namedTickers(text: string, index: NameIndex, limit = 15): string[] {
  const found = new Map<string, number>();
  const lower = text.toLowerCase().replace(/[’']s\b/g, "");
  const words = new Set(lower.split(/[^a-z0-9&]+/).filter(Boolean));
  for (const w of words) {
    for (const c of index.byWord.get(w) ?? []) {
      if (found.has(c.ticker)) continue;
      const at = mentionAt(text, c.ticker, c.aliases);
      if (at >= 0) found.set(c.ticker, at);
    }
  }
  for (const re of TICKER_FORMS) {
    for (const m of text.matchAll(re)) {
      const t = m[1]!.toUpperCase();
      if (index.universe.has(t) && !found.has(t)) found.set(t, m.index ?? 0);
    }
  }
  return [...found].sort((a, b) => a[1] - b[1]).slice(0, limit).map(([t]) => t);
}

// ---------------------------------------------------------------- the context

export type StoryContext = {
  primary: string | null;
  tagged: string[];
  named: string[];
  graph: GraphLink[];
  /** Every ticker the classifier may keep. */
  grounded: Set<string>;
  /** The primary, tagged and named tickers: grounded by the text, not only by a graph link. */
  textual: Set<string>;
  /**
   * Tickers the text writes only as another company's listing ("Roche
   * Holding (SWX:ROP)" for ROP, Roper Technologies; relevance.ts
   * misnamedTicker): left out of the context, and dropped from the answer.
   */
  misnamed: Set<string>;
  names: Map<string, string>;
};

/** The context for one story. Pure. */
export function storyContext(story: Pick<Story, "headline" | "body" | "symbols" | "primary">, graph: GraphIndex, nameIndex: NameIndex, graphLimit = 12): StoryContext {
  const text = `${story.headline}\n${story.body}`;
  const misnamed = new Set<string>();
  for (const t of new Set([...(story.primary ? [dotted(story.primary)] : []), ...story.symbols.map(dotted), ...namedTickers(text, nameIndex)])) {
    const name = nameIndex.names.get(t) ?? graph.names.get(t);
    if (name && misnamedTicker(text, t, companyAliases(t, name))) misnamed.add(t);
  }
  const fits = (t: string) => !misnamed.has(t);
  const primary = story.primary && fits(dotted(story.primary)) ? dotted(story.primary) : null;
  const tagged = story.symbols.map(dotted).filter(fits);
  const named = namedTickers(text, nameIndex).filter((t) => !tagged.includes(t) && fits(t));
  const links = topLinks(graph, primary, graphLimit);
  const textual = new Set([...(primary ? [primary] : []), ...tagged, ...named]);
  const grounded = new Set([...textual, ...links.map((l) => l.ticker)]);
  const names = new Map<string, string>();
  for (const t of grounded) {
    const n = nameIndex.names.get(t) ?? graph.names.get(t);
    if (n) names.set(t, n);
  }
  return { primary, tagged, named, graph: links, grounded, textual, misnamed, names };
}

/**
 * The tickers priced by default: every company the filing graph names and
 * both ends of every link (data/graph.json and the point-in-time
 * graph-pit.json), plus the SPDR sector ETFs and SPY (collect.ts
 * BENCHMARK_ETFS). A caller adds its own through mergeUniverse. Anything not
 * shaped like a US listing (US_TICKER) is left out. A symbol Databento
 * cannot resolve costs nothing and returns no bar.
 */

import fs from "node:fs";
import { dataPath } from "../../shared/data.ts";
import { US_TICKER } from "../../shared/tickers.ts";

/** A ticker as this package writes it (upper case, BRK.B -> BRK-B), or null when it is not shaped like a US listing. Pure. */
export function priceTicker(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().toUpperCase().replace(/\./g, "-");
  return t && US_TICKER.test(t) ? t : null;
}

type GraphLike = { names: Record<string, string>; edges: readonly { from?: string | null; to?: string | null }[] };

/** Every company the graph names and both ends of every edge (more graphs: the point-in-time one). Pure. */
export function graphTickers(...graphs: readonly (GraphLike | { edges: GraphLike["edges"] } | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const g of graphs) {
    if (!g) continue;
    if ("names" in g) for (const t of Object.keys(g.names)) out.add(t);
    for (const e of g.edges) {
      if (e.from) out.add(e.from);
      if (e.to) out.add(e.to);
    }
  }
  return [...out];
}

/** The union of the sources, normalized, deduplicated and sorted. Pure. */
export function mergeUniverse(...lists: readonly (readonly (string | null | undefined)[])[]): string[] {
  const out = new Set<string>();
  for (const list of lists) for (const raw of list) {
    const t = priceTicker(raw);
    if (t) out.add(t);
  }
  return [...out].sort();
}

/** The point-in-time graph's edges (data/graph-pit.json), or null when the file is missing. */
export function loadPitEdges(file = dataPath("graph-pit.json")): { edges: GraphLike["edges"] } | null {
  try {
    return { edges: (JSON.parse(fs.readFileSync(file, "utf8")) as { edges: GraphLike["edges"] }).edges ?? [] };
  } catch {
    return null;
  }
}

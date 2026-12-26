/** US listed common tickers (OPRA roots): AAPL, BRK.B, BRK-B; not preferreds (PCG-PE) or foreign listings. */
export const US_TICKER = /^[A-Z]{1,5}$|^[A-Z]{1,4}[.-][A-Z]$/;

/** The US listings among a graph's names, sorted and deduplicated. Pure. */
export function universeTickers(graph: { names: Record<string, string> }): string[] {
  return [...new Set(Object.keys(graph.names).map((t) => t.trim().toUpperCase()))].filter((t) => US_TICKER.test(t)).sort();
}

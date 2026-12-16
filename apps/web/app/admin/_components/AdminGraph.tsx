"use client";

import { useCallback, useMemo } from "react";
import { FilterBar } from "@/components/ui/filter-token-bar";
import { useOptionsAll, useWholeGraph } from "@/lib/workspace/graph-api";
import { applyGraphFilters, graphFilterContext } from "@/lib/workspace/graph-filter";
import { appTickerUrl } from "@/lib/workspace/ticker-link";
import { GraphView, type ForceGraph } from "../../app/_components/GraphView";
import { useGraphFilterFields, useGraphFilters } from "../../app/_components/graph-filters";
import { EmptyState } from "../../app/_components/parts";

const NO_TICKERS: readonly string[] = [];

/**
 * Database > Graph: every listed company and every filing link between them
 * (GET /api/graph?all=1), the view the member Workspace used to show. The
 * filter bar narrows it (lib/workspace/graph-filter.ts) and is kept for the
 * browser session; Implied vol comes from GET /api/options?all=1. The admin
 * has no portfolio or Sightings feed, so those filters are not offered. A
 * company click opens its ticker page in the member app in a new tab.
 */
export function AdminGraph() {
  const whole = useWholeGraph();
  const [saved, setFilters] = useGraphFilters("admin");
  const options = useOptionsAll();
  const ctx = useMemo(() => graphFilterContext(null, NO_TICKERS, options), [options]);
  const fields = useGraphFilterFields(whole, ctx);
  // A saved filter whose field is not offered now (Implied vol without options data) is left out.
  const filters = useMemo(() => saved.filter((f) => fields.some((d) => d.id === f.field)), [saved, fields]);
  const picked = filters.find((f) => f.field === "company" && f.values.length === 1)?.values[0];

  const full: ForceGraph | null = useMemo(
    () =>
      whole
        ? {
            nodes: whole.n.map(([id, name]) => ({ id, name })),
            edges: whole.e.map(([s, t, , strength]) => ({ source: whole.n[s][0], target: whole.n[t][0], strength })),
          }
        : null,
    [whole],
  );
  const filtered = useMemo(() => (whole ? applyGraphFilters(whole, filters, ctx) : null), [whole, filters, ctx]);
  const graph = filtered ?? full;
  const noMatch = !!filtered && filtered.nodes.length === 0;

  const openTicker = useCallback((ticker: string) => {
    window.open(appTickerUrl(ticker, window.location.origin), "_blank", "noopener,noreferrer");
  }, []);

  if (!graph) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-8">
        <div className="w-[360px]">
          <EmptyState title={whole === undefined ? "Loading" : "The graph is not available"} />
        </div>
      </div>
    );
  }
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl">
      <div className="absolute inset-0">
        <GraphView
          graph={graph}
          onOpen={openTicker}
          highlight={picked}
          ariaLabel="Graph of every company and its filing links"
          toolbarBottom
          settings={false}
          toolbar={<FilterBar fields={fields} value={filters} onChange={setFilters} aria-label="Graph filters" className="[&>*]:pointer-events-auto" />}
        />
      </div>
      {noMatch ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
          <p className="text-fs-13 text-quiet">No companies match these filters.</p>
        </div>
      ) : null}
    </div>
  );
}

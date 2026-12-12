"use client";

import { useEffect, useState } from "react";
import { useGraphNeighborhood } from "@/lib/workspace/graph-api";
import { useWorkspace } from "../context";
import { EarningsCard, useEarningsMove } from "../tabs/EarningsCard";
import { PositionLogo } from "../tabs/PositionLogo";

/**
 * The stock page's right column: the earnings card when a report is within
 * two weeks (tabs/EarningsCard.tsx, GET /api/earnings-move, as before), then
 * Linked companies. With neither, the column stays empty.
 *
 * Linked companies: the ticker's suppliers, customers and competitors in
 * Falcon's filing graph (GET /api/graph, depth 1, strongest links first;
 * partners left out), each with how often this stock moved the same way as
 * the linked one when that was measured over at least 10 events
 * (GET /api/stock/[symbol]/link-stats: stored news processing results).
 * At most 6 rows, measured links first; a row opens that stock's page.
 */

type Role = "Supplier" | "Customer" | "Competitor";
type LinkRow = { ticker: string; role: Role; stat: { n: number; same: number } | null };

const MAX_ROWS = 6;
const ROLE: Record<string, Role> = { supplier: "Supplier", customer: "Customer", competitor: "Competitor" };
const INVERSE: Record<string, string> = { supplier: "customer", customer: "supplier", competitor: "competitor" };
const dotted = (t: string) => t.toUpperCase().replace(/-/g, ".");

/** Measured co-movement per linked ticker (dotted); {} while loading or on any error. */
function useLinkStats(ticker: string): Record<string, { n: number; same: number }> {
  const [state, setState] = useState<{ ticker: string; stats: Record<string, { n: number; same: number }> } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/stock/${encodeURIComponent(ticker)}/link-stats`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ stats?: Record<string, { n: number; same: number }> }>) : { stats: {} }))
      .then((j) => setState({ ticker, stats: j.stats ?? {} }))
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ ticker, stats: {} });
      });
    return () => ctrl.abort();
  }, [ticker]);
  return state?.ticker === ticker ? state.stats : {};
}

function useLinkedCompanies(ticker: string): LinkRow[] {
  const graph = useGraphNeighborhood([ticker], 1);
  const stats = useLinkStats(ticker);
  if (!graph) return [];
  const seen = new Set<string>([ticker]);
  const rows: LinkRow[] = [];
  for (const e of graph.edges) {
    // `relation` is what target is to source; seen from this ticker it is the inverse when the ticker is the target.
    const other = e.source === ticker ? e.target : e.target === ticker ? e.source : null;
    const relation = e.relation ? (e.source === ticker ? e.relation : INVERSE[e.relation]) : undefined;
    const role = relation ? ROLE[relation] : undefined;
    if (!other || !role || seen.has(other)) continue;
    seen.add(other);
    rows.push({ ticker: other, role, stat: stats[dotted(other)] ?? null });
  }
  // Measured links first; otherwise the graph's order (critical, important, marginal) holds.
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.stat !== null) - Number(a.r.stat !== null) || a.i - b.i)
    .slice(0, MAX_ROWS)
    .map(({ r }) => r);
}

export function StockSide({ ticker }: { ticker: string }) {
  const earnings = useEarningsMove(ticker);
  const links = useLinkedCompanies(ticker);
  if (!earnings && !links.length) return null;
  return (
    <div className="flex flex-col gap-6 px-4 pb-6 pt-4">
      {earnings ? (
        <div className="[&>section]:!w-full">
          <EarningsCard card={earnings} />
        </div>
      ) : null}
      {links.length ? <LinkedCompanies rows={links} /> : null}
    </div>
  );
}

function LinkedCompanies({ rows }: { rows: LinkRow[] }) {
  const { openTicker } = useWorkspace();
  return (
    <section aria-labelledby="linked-companies-title">
      <h3 id="linked-companies-title" className="px-1 text-fs-13 font-medium leading-fs-20 text-fore-3">
        Linked companies
      </h3>
      <ul className="mt-1.5 flex flex-col">
        {rows.map((r) => (
          <li key={r.ticker}>
            <button
              type="button"
              onClick={() => openTicker(r.ticker)}
              aria-label={`Open ${r.ticker}, ${r.role.toLowerCase()}${r.stat ? `, moved same way ${r.stat.same} of ${r.stat.n} times` : ""}`}
              className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left outline-none transition-colors hover:bg-line/[0.04] focus-visible:ring-2 focus-visible:ring-line/20"
            >
              <PositionLogo row={{ kind: "stock", ticker: r.ticker, symbol: r.ticker, label: r.ticker }} size={24} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="text-fs-14 font-medium leading-fs-20 text-fore">{r.ticker}</span>
                  <span className="text-fs-13 leading-fs-20 text-quiet">{r.role}</span>
                </span>
                {r.stat ? <span className="block truncate text-fs-12 leading-fs-18 text-fore-3">{`moved same way ${r.stat.same} of ${r.stat.n} times`}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

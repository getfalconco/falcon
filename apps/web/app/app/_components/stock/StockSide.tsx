"use client";

import { useEffect, useState } from "react";
import { useWorkspace } from "../context";
import { EarningsCard, useEarningsMoveState } from "../tabs/EarningsCard";
import type { EarningsCardView } from "@/lib/earnings-estimate";
import { PositionLogo } from "../tabs/PositionLogo";

/**
 * The stock page's right column: the earnings card when a report is within
 * two weeks (tabs/EarningsCard.tsx: GET /api/earnings-move, or GET
 * /api/earnings-estimate without options data), then
 * Linked companies. With neither, the frame goes away: useSideFrame keeps it
 * while the two requests are out (most stocks have something, so their page
 * does not move), then folds an empty one away in COLLAPSE_MS and the left
 * frame takes the full width.
 *
 * Linked companies: the ticker's suppliers, customers and competitors in
 * Falcon's filing graph (GET /api/graph, depth 1, strongest links first;
 * every link of a pair, so a company can be "Supplier and customer";
 * partners and a few doubtful links left out), each with how often this stock moved the same way as
 * the linked one when that was measured over at least 10 events
 * (GET /api/stock/[symbol]/link-stats: stored news processing results).
 * At most 6 rows, measured links first; a row opens that stock's page.
 */

type Role = "Competitor" | "Supplier" | "Customer";
type LinkRow = { ticker: string; roles: Role[]; stat: { n: number; same: number } | null };
type Link = { source: string; target: string; relation: string | null };
type PairEdge = { source: string; target: string; relation: string | null; links?: Link[] };

const MAX_ROWS = 6;
const ROLE: Record<string, Role> = { supplier: "Supplier", customer: "Customer", competitor: "Competitor" };
const INVERSE: Record<string, string> = { supplier: "customer", customer: "supplier", competitor: "competitor" };
/** Roles joined in this order: "Competitor and supplier", "Supplier and customer". */
const ROLE_ORDER: Role[] = ["Competitor", "Supplier", "Customer"];
const dotted = (t: string) => t.toUpperCase().replace(/-/g, ".");

/**
 * Edges left out of Linked companies (source>target:relation, as the filing
 * graph states them): their quotes do not clearly support the stored role.
 * Reviewed in research/graph/reversed-edges.md (proposed change 2); the
 * graph data itself is unchanged.
 */
const EXCLUDED_LINKS = new Set([
  "PENG>INTC:customer",
  "PENG>AMD:customer",
  "PENG>SMCI:customer",
  "DUOL>AAPL:customer",
  "DUOL>GOOGL:customer",
  // Competitor role only; the pair's supplier/customer link still shows.
  "CGON>MRK:competitor",
  "WES>OXY:competitor",
  "CRI>TGT:competitor",
  "CRI>WMT:competitor",
]);

/** "Supplier and customer", "Competitor, supplier and customer". */
function rolesLabel(roles: readonly Role[]): string {
  const words = roles.map((r, i) => (i === 0 ? r : r.toLowerCase()));
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The ticker's depth-1 links with every link of each pair (GET /api/graph?links=1); undefined while loading, null on any error. */
function usePairEdges(ticker: string): PairEdge[] | null | undefined {
  const [state, setState] = useState<{ ticker: string; edges: PairEdge[] | null } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/graph?tickers=${encodeURIComponent(ticker)}&depth=1&links=1`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ edges?: PairEdge[] }>) : { edges: undefined }))
      .then((j) => setState({ ticker, edges: Array.isArray(j.edges) ? j.edges : null }))
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ ticker, edges: null });
      });
    return () => ctrl.abort();
  }, [ticker]);
  return state?.ticker === ticker ? state.edges : undefined;
}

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

function useLinkedCompanies(ticker: string): { rows: LinkRow[]; loaded: boolean } {
  const edges = usePairEdges(ticker);
  const stats = useLinkStats(ticker);
  if (!edges) return { rows: [], loaded: edges === null };
  const seen = new Set<string>([ticker]);
  const rows: LinkRow[] = [];
  for (const e of edges) {
    const other = e.source === ticker ? e.target : e.target === ticker ? e.source : null;
    if (!other || seen.has(other)) continue;
    // Every link of the pair, seen from this ticker: `relation` is what target is to source, so it is inverted when
    // this ticker is the target. Partners and excluded links give no role.
    const roles = new Set<Role>();
    for (const l of e.links ?? [{ source: e.source, target: e.target, relation: e.relation }]) {
      if (!l.relation || EXCLUDED_LINKS.has(`${l.source}>${l.target}:${l.relation}`)) continue;
      const seenAs = l.source === ticker ? l.relation : INVERSE[l.relation];
      const role = seenAs ? ROLE[seenAs] : undefined;
      if (role) roles.add(role);
    }
    if (!roles.size) continue;
    seen.add(other);
    rows.push({ ticker: other, roles: ROLE_ORDER.filter((r) => roles.has(r)), stat: stats[dotted(other)] ?? null });
  }
  // Measured links first; otherwise the graph's order (critical, important, marginal) holds.
  const sorted = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.stat !== null) - Number(a.r.stat !== null) || a.i - b.i)
    .slice(0, MAX_ROWS)
    .map(({ r }) => r);
  return { rows: sorted, loaded: true };
}

export type StockSideData = { earnings: EarningsCardView | null; links: LinkRow[]; resolved: boolean };

/** How long an empty right frame takes to fold away. */
export const COLLAPSE_MS = 280;

/**
 * The right frame's content and what the frame should do: `collapsing` once
 * both requests have answered with nothing (animate the column to zero),
 * `gone` COLLAPSE_MS later (drop it). While loading it stays.
 */
export function useSideFrame(ticker: string): { data: StockSideData; collapsing: boolean; gone: boolean } {
  const earningsState = useEarningsMoveState(ticker);
  const linked = useLinkedCompanies(ticker);
  const data: StockSideData = { earnings: earningsState ?? null, links: linked.rows, resolved: earningsState !== undefined && linked.loaded };
  const collapsing = data.resolved && !data.earnings && !data.links.length;
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!collapsing) {
      setGone(false);
      return;
    }
    const t = setTimeout(() => setGone(true), COLLAPSE_MS);
    return () => clearTimeout(t);
  }, [collapsing]);
  return { data, collapsing, gone: collapsing && gone };
}

export function StockSide({ data }: { data: StockSideData }) {
  const { earnings, links } = data;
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
              aria-label={`Open ${r.ticker}, ${rolesLabel(r.roles).toLowerCase()}${r.stat ? `, moved same way ${r.stat.same} of ${r.stat.n} times` : ""}`}
              className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left outline-none transition-colors hover:bg-line/[0.04] focus-visible:ring-2 focus-visible:ring-line/20"
            >
              <PositionLogo row={{ kind: "stock", ticker: r.ticker, symbol: r.ticker, label: r.ticker }} size={24} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="shrink-0 text-fs-14 font-medium leading-fs-20 text-fore">{r.ticker}</span>
                  <span className="truncate text-fs-13 leading-fs-20 text-quiet">{rolesLabel(r.roles)}</span>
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

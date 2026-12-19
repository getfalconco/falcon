/**
 * What the office's handlers need on the website that the engine reads from
 * disk or opens itself (packages/engine/src/office/handlers/deps.ts), set
 * once per server process before any step runs:
 *
 *   - market data (fund/data.ts) on the office's own pool (officePool), so a
 *     function instance opens two connections in all instead of the office's
 *     two plus the fund data's four (the session pooler allows 15 clients);
 *   - the filing graph for the risk handler's shared-supplier check, imported
 *     lazily (a bundled function cannot read packages/engine/data);
 *   - the SIC sector table for the Twin's sector cap, imported with the
 *     bundle (company-industry.json, as lib/office-setup does).
 *
 * Every runner on the website calls installWebDeps first: the step route
 * (runner.ts), the admin triggers (notes-server.ts) and the scheduled
 * function (netlify/functions/office-schedule.mts). Server only.
 */

import industryFile from "../../../../packages/engine/data/company-industry.json";
import { pgFundData, type FundData } from "../../../../packages/engine/src/fund/data.ts";
import { setSectorTable } from "../../../../packages/engine/src/fund/sectors.ts";
import { setOfficeDeps, type GraphEdge } from "../../../../packages/engine/src/office/handlers/index.ts";
import { officePool } from "./server";

let ready = false;

export function installWebDeps(): void {
  if (ready) return;
  ready = true;
  setSectorTable((industryFile as unknown as { companies: Record<string, [number | null, number | null]> }).companies);
  let edges: readonly GraphEdge[] | null = null;
  let data: FundData | null = null;
  const pool = officePool();
  setOfficeDeps({
    ...(pool ? { data: () => (data ??= pgFundData(pool)) } : {}),
    async graphEdges() {
      if (!edges) {
        try {
          const g = (await import("../../../../packages/engine/data/graph-pit.json")) as unknown as { default?: { edges?: GraphEdge[] }; edges?: GraphEdge[] };
          edges = g.default?.edges ?? g.edges ?? [];
        } catch {
          edges = [];
        }
      }
      return edges;
    },
  });
}

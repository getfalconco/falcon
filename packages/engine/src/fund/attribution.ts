/**
 * The experiment's ledger: which departments and which data each decision
 * rested on. Every document lists its parents; a trade points at its
 * proposal. Walking the lineage back from each trade (and each idea) counts
 * contributions per department and per data source. Pure, shared with the
 * website.
 */

import { agentById, agentsOf, byGeneralist, GENERALIST_ROW } from "./roster.ts";
import type { DepartmentId } from "./roster.ts";
import type { FundDoc, Trade } from "./types.ts";

export type Attribution = {
  departments: { id: DepartmentId; docs: number; inTrades: number; inIdeas: number }[];
  sources: { key: string; label: string; ideas: number; trades: number }[];
  eventTypes: { key: string; ideas: number; trades: number }[];
  verdicts: { key: string; ideas: number; proposed: number; traded: number }[];
  /**
   * Per sector analyst: ideas written, tested by Quant, proposed by the PM,
   * traded. Day 1's generalist (before the split) has its own row
   * (`agentId` GENERALIST_ROW.id, `label` set), first, so day-1 ideas never
   * count under a sector.
   */
  analysts: { agentId: string; label?: string; sector: string | null; ideas: number; tested: number; proposed: number; traded: number }[];
  funnel: { stories: number; ideas: number; tested: number; proposed: number; approved: number; cleared: number; executed: number };
};

/** Every ancestor document id of `start` (the start included). Pure. */
export function ancestors(start: readonly string[], byId: ReadonlyMap<string, FundDoc>): Set<string> {
  const seen = new Set<string>();
  const stack = [...start];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const d = byId.get(id);
    if (d) stack.push(...d.parents);
  }
  return seen;
}

const deptOf = (d: FundDoc): DepartmentId | null => agentById(d.agentId)?.department ?? null;

function sourceKey(storyId: string): { key: string; label: string } {
  if (storyId.startsWith("filing:")) return { key: "filing", label: "SEC filings (EDGAR)" };
  if (storyId.startsWith("news:")) return { key: "news", label: "Company news (Finnhub)" };
  return { key: "other", label: "Other" };
}

export function attribution(docs: readonly FundDoc[], trades: readonly Trade[]): Attribution {
  const byId = new Map(docs.map((d) => [d.id, d]));
  // Quant reports hang off ideas; proposals rely on ideas and reports. Treat a report as a parent of anything relying on its idea.
  const reportsOf = new Map<string, string[]>();
  for (const d of docs) if (d.kind === "quant_report") reportsOf.set(String(d.body.ideaId), [...(reportsOf.get(String(d.body.ideaId)) ?? []), d.id]);

  const tradeChains = trades.map((t) => {
    const prop = byId.get(t.proposalId);
    const start = [t.proposalId, t.executionDocId, ...(prop?.parents ?? [])];
    const ideaId = prop ? String(prop.body.ideaId ?? "") : "";
    if (ideaId) start.push(ideaId, ...(reportsOf.get(ideaId) ?? []));
    // Risk and Compliance documents that ruled on the proposal.
    for (const d of docs) if ((d.kind === "risk_review" || d.kind === "compliance_record") && d.parents.includes(t.proposalId)) start.push(d.id);
    return ancestors(start, byId);
  });
  const ideas = docs.filter((d) => d.kind === "idea");
  const ideaChains = ideas.map((i) => ancestors([i.id, ...(reportsOf.get(i.id) ?? [])], byId));

  const depts = new Map<DepartmentId, { docs: number; inTrades: number; inIdeas: number }>();
  const bump = (id: DepartmentId, k: "docs" | "inTrades" | "inIdeas") => {
    const v = depts.get(id) ?? { docs: 0, inTrades: 0, inIdeas: 0 };
    v[k]++;
    depts.set(id, v);
  };
  for (const d of docs) {
    const dep = deptOf(d);
    if (dep) bump(dep, "docs");
  }
  for (const chain of tradeChains) {
    const hit = new Set<DepartmentId>();
    for (const id of chain) {
      const d = byId.get(id);
      const dep = d && deptOf(d);
      if (dep) hit.add(dep);
    }
    for (const dep of hit) bump(dep, "inTrades");
  }
  for (const chain of ideaChains) {
    const hit = new Set<DepartmentId>();
    for (const id of chain) {
      const d = byId.get(id);
      const dep = d && deptOf(d);
      if (dep) hit.add(dep);
    }
    for (const dep of hit) bump(dep, "inIdeas");
  }

  const tradedIdeas = new Set<string>();
  for (const t of trades) {
    const prop = byId.get(t.proposalId);
    if (prop?.body.ideaId) tradedIdeas.add(String(prop.body.ideaId));
  }
  const proposals = docs.filter((d) => d.kind === "proposal");
  const proposedIdeas = new Set(proposals.map((p) => String(p.body.ideaId ?? "")).filter(Boolean));

  const sources = new Map<string, { key: string; label: string; ideas: number; trades: number }>();
  const types = new Map<string, { key: string; ideas: number; trades: number }>();
  for (const i of ideas) {
    const sid = String(i.body.triggerStoryId ?? "");
    const s = sourceKey(sid);
    const v = sources.get(s.key) ?? { ...s, ideas: 0, trades: 0 };
    v.ideas++;
    if (tradedIdeas.has(i.id)) v.trades++;
    sources.set(s.key, v);
    const et = String(i.body.eventType ?? "other");
    const tv = types.get(et) ?? { key: et, ideas: 0, trades: 0 };
    tv.ideas++;
    if (tradedIdeas.has(i.id)) tv.trades++;
    types.set(et, tv);
  }

  const verdicts = new Map<string, { key: string; ideas: number; proposed: number; traded: number }>();
  for (const i of ideas) {
    const rep = (reportsOf.get(i.id) ?? []).map((id) => byId.get(id)).filter(Boolean).pop();
    const key = rep ? String(rep.body.verdict) : "untested";
    const v = verdicts.get(key) ?? { key, ideas: 0, proposed: 0, traded: 0 };
    v.ideas++;
    if (proposedIdeas.has(i.id)) v.proposed++;
    if (tradedIdeas.has(i.id)) v.traded++;
    verdicts.set(key, v);
  }

  const storyIds = new Set<string>();
  for (const d of docs) if (d.kind === "data_pack") for (const s of (d.body.stories as { id: string }[] | undefined) ?? []) storyIds.add(s.id);
  const status = (p: FundDoc) => String(p.body.status ?? "");
  const order: DepartmentId[] = ["data", "research", "quant", "macro", "pm", "committee", "risk", "trading", "operations", "ir", "compliance"];
  return {
    departments: order.map((id) => ({ id, ...(depts.get(id) ?? { docs: 0, inTrades: 0, inIdeas: 0 }) })),
    sources: [...sources.values()].sort((a, b) => b.ideas - a.ideas),
    eventTypes: [...types.values()].sort((a, b) => b.ideas - a.ideas),
    verdicts: [...verdicts.values()].sort((a, b) => b.ideas - a.ideas),
    analysts: (() => {
      const row = (mine: FundDoc[]) => ({
        ideas: mine.length,
        tested: mine.filter((i) => reportsOf.has(i.id)).length,
        proposed: mine.filter((i) => proposedIdeas.has(i.id)).length,
        traded: mine.filter((i) => tradedIdeas.has(i.id)).length,
      });
      const generalist = ideas.filter(byGeneralist);
      const sectors = agentsOf("research").map((a) => ({ agentId: a.id, sector: a.coverage?.[0] ?? null, ...row(ideas.filter((i) => i.agentId === a.id && !byGeneralist(i))) }));
      return generalist.length ? [{ agentId: GENERALIST_ROW.id, label: GENERALIST_ROW.label, sector: null, ...row(generalist) }, ...sectors] : sectors;
    })(),
    funnel: {
      stories: storyIds.size,
      ideas: ideas.length,
      tested: ideas.filter((i) => reportsOf.has(i.id)).length,
      proposed: proposals.length,
      approved: proposals.filter((p) => p.body.risk && (p.body.risk as { decision: string | null; rulesPass: boolean }).rulesPass && (p.body.risk as { decision: string | null }).decision === "approve").length,
      cleared: proposals.filter((p) => ["cleared", "executed", "deferred", "skipped"].includes(status(p)) && p.body.compliance && !(p.body.compliance as { halted: boolean }).halted).length,
      executed: proposals.filter((p) => status(p) === "executed").length,
    },
  };
}

/**
 * The Office's Activity page, computed from the Falcon Fund's stored state
 * (the FundView that /api/hedgefund serves, lib/fund/server.ts). Pure: the
 * day's records become a graph of who handed what to whom (stage columns,
 * left to right), the step table, the breakdown counts and the one item that
 * needs attention. Every number comes from the records.
 */

import type { FundView } from "@/lib/fund/server";

type Doc = FundView["docs"][number];
type Run = FundView["runs"][number];

export type Filter = "all" | "trades" | "wakes";

export type Tone = "up" | "down" | "warn" | "caution" | "quiet";

/** Who a node belongs to: a department, or "news" for a story. */
export type Owner = FundView["departments"][number]["id"] | "news";

export type GraphNode = { id: string; col: number; title: string; full: string; owner: Owner; who: string; at: string };
export type GraphEdge = { from: string; to: string; chip: { text: string; tone: Tone } | null; context: boolean };

/** Department colors for the graph and the chips (sRGB; tinted with alpha, so they read on light and dark). */
export const OWNER_COLOR: Record<Owner, string> = {
  news: "#8b9099",
  data: "#64748b",
  macro: "#0ea5e9",
  committee: "#6366f1",
  research: "#8b5cf6",
  quant: "#14b8a6",
  pm: "#f59e0b",
  risk: "#ef4444",
  compliance: "#ec4899",
  trading: "#22c55e",
  operations: "#94a3b8",
  ir: "#c2410c",
};

/** Short department names for chips and the legend. */
export const OWNER_NAME: Record<Owner, string> = {
  news: "News",
  data: "Data",
  macro: "Macro",
  committee: "Committee",
  research: "Research",
  quant: "Quant",
  pm: "PM",
  risk: "Risk",
  compliance: "Compliance",
  trading: "Trading",
  operations: "Operations",
  ir: "Investor Relations",
};

/** Stage columns, left to right. */
export const COLUMNS = ["Inputs", "Ideas", "Tests", "Proposals", "Checks and orders", "After the trade"] as const;

const COL_OF: Partial<Record<Doc["kind"], number>> = {
  data_pack: 0,
  macro_view: 0,
  committee_minutes: 0,
  idea: 1,
  wake_triage: 1,
  quant_report: 2,
  proposal: 3,
  risk_review: 4,
  execution: 4,
  daily_report: 5,
  letter: 5,
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The New York days that have runs or documents, newest first. */
export function daysOf(view: FundView): string[] {
  return [...new Set([...view.runs.map((r) => r.day), ...view.docs.map((d) => d.day)])].sort().reverse();
}

const agentName = (view: FundView, id: string) => view.agents.find((a) => a.id === id)?.name ?? id;
const deptOf = (view: FundView, agentId: string): Owner => (view.agents.find((a) => a.id === agentId)?.department as Owner | undefined) ?? "operations";

/** A compliance record written after a trade (a fill flag) or for the spend cap, as opposed to the pre-trade check. */
const afterTrade = (d: Doc) => d.kind === "compliance_record" && (d.status === "flagged" || d.status === "cap_skip" || Boolean(d.body.capSkip) || Boolean(d.body.flag));

function shortTitle(d: Doc): string {
  const b = d.body as Record<string, unknown>;
  const t = typeof b.ticker === "string" ? b.ticker : "";
  switch (d.kind) {
    case "data_pack":
      return "Data pack";
    case "macro_view":
      return `Macro view${typeof b.stance === "string" ? `: ${b.stance}` : ""}`;
    case "committee_minutes":
      return "Committee minutes";
    case "idea":
      return `${b.direction === "short" ? "Short" : "Long"} ${t}`;
    case "quant_report":
      return `${b.supersedes ? "Retest" : "Test"} of ${t}`;
    case "proposal":
      return d.title.replace(/ to [\d.]+% of NAV$/, "");
    case "risk_review":
      return d.title.replace(/^Risk review: /, "Risk review, ");
    case "execution":
      return d.title.replace(/^Execution: /, "Orders: ");
    case "compliance_record":
      if (b.capSkip) return "Cap skip";
      if (d.status === "flagged") return `Fill flag, ${t}`;
      return "Compliance check";
    default:
      return d.title;
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 3).trimEnd()}...` : s);

/** Outcome chips for an edge into `to` from `from`. */
function chipFor(from: Doc | null, to: Doc, story: { impact: string } | null): { text: string; tone: Tone } | null {
  const tb = to.body as Record<string, unknown>;
  if (story) return story.impact === "high" ? { text: "High", tone: "down" } : { text: "Mid", tone: "caution" };
  if (!from) return null;
  const fb = from.body as Record<string, unknown>;
  if (to.kind === "quant_report" && from.kind === "idea") {
    const v = String(tb.verdict ?? "");
    return v ? { text: cap(v), tone: v === "supports" ? "up" : v === "contradicts" ? "down" : "warn" } : null;
  }
  if (from.kind === "proposal" && to.kind === "risk_review") {
    const r = fb.risk as { decision?: string | null; rulesPass?: boolean } | undefined;
    if (!r) return null;
    return r.rulesPass && r.decision === "approve" ? { text: "Approved", tone: "up" } : { text: "Rejected", tone: "down" };
  }
  if (from.kind === "proposal" && to.kind === "compliance_record" && !afterTrade(to)) {
    const c = fb.compliance as { halted?: boolean } | undefined;
    return c ? (c.halted ? { text: "Halted", tone: "down" } : { text: "Cleared", tone: "up" }) : null;
  }
  if (from.kind === "proposal" && to.kind === "execution") {
    const f = ((tb.fills as { proposalId: string; executed: boolean; note?: string }[] | undefined) ?? []).find((x) => x.proposalId === from.id);
    if (!f) return null;
    if (f.executed) return { text: "Filled", tone: "up" };
    return /bad quote/i.test(f.note ?? "") ? { text: "Bad quote", tone: "down" } : { text: "Deferred", tone: "warn" };
  }
  if (to.kind === "compliance_record" && afterTrade(to) && from.kind === "execution") return { text: "Flagged", tone: "down" };
  if (to.kind === "proposal" && from.kind === "quant_report") return { text: cap(String(tb.orderSide ?? "trade")), tone: "quiet" };
  return null;
}

/** The graph of one day: nodes by stage column, edges from each record's parents (and from the story behind each idea). */
export function dayGraph(view: FundView, day: string, filter: Filter): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const all = view.docs.filter((d) => d.day === day && d.status !== "superseded" && d.kind !== "daily_report" && d.kind !== "letter");
  const byId = new Map(all.map((d) => [d.id, d]));
  const runs = new Map(view.runs.map((r) => [r.id, r]));
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  for (const d of all) {
    const col = afterTrade(d) ? 5 : d.kind === "compliance_record" ? 4 : COL_OF[d.kind] ?? 5;
    nodes.set(d.id, { id: d.id, col, title: clip(shortTitle(d), 26), full: d.title, owner: deptOf(view, d.agentId), who: agentName(view, d.agentId), at: d.at });
  }
  for (const d of all) {
    if (d.kind === "idea") {
      const sid = String(d.body.triggerStoryId ?? "");
      const src = d.sources.find((s) => s.id === sid);
      if (sid) {
        if (!nodes.has(sid)) {
          const label = src?.label ?? sid;
          const head = label.includes(":") ? label.slice(0, label.indexOf(":")) : label;
          nodes.set(sid, { id: sid, col: 0, title: clip(head.length > 4 ? head : label, 26), full: label, owner: "news", who: sid.startsWith("filing:") ? "SEC filing" : "Company news", at: src?.asOf ?? d.at });
        }
        edges.push({ from: sid, to: d.id, chip: chipFor(null, d, { impact: String(d.body.impact ?? "") }), context: false });
      }
    }
    for (const p of d.parents) {
      const parent = byId.get(p);
      if (!parent || nodes.get(p)!.col >= nodes.get(d.id)!.col) continue;
      // The data pack and the macro view feed everyone: drawn as faint context lines, without chips.
      const context = parent.kind === "data_pack" || parent.kind === "macro_view" || parent.kind === "committee_minutes";
      // Context lines go to the next column only (a line across the page would cut through every card on its way).
      if (context && nodes.get(d.id)!.col - nodes.get(p)!.col > 1) continue;
      // A fill flag hangs off the order that filled, not the proposal behind it.
      if (afterTrade(d) && parent.kind === "proposal" && d.parents.some((x) => byId.get(x)?.kind === "execution")) continue;
      // An idea and its test both feed the proposal: keep the test's line, drop the idea's (it already runs through the test).
      if (d.kind === "proposal" && parent.kind === "idea" && d.parents.some((x) => byId.get(x)?.kind === "quant_report")) continue;
      edges.push({ from: p, to: d.id, chip: context ? null : chipFor(parent, d, null), context });
    }
  }
  let keep: Set<string> | null = null;
  if (filter === "trades") {
    const tradeProps = new Set(view.trades.filter((t) => t.day === day).map((t) => t.proposalId));
    keep = new Set<string>();
    for (const id of tradeProps) keep.add(id);
    for (const t of view.trades.filter((x) => x.day === day)) keep.add(t.executionDocId);
    for (const d of all) if (d.parents.some((p) => tradeProps.has(p))) keep.add(d.id);
  } else if (filter === "wakes") {
    keep = new Set<string>();
    for (const d of all) {
      const r = d.runId ? runs.get(d.runId) : undefined;
      if (d.body.wake === true || r?.trigger.kind === "wake") keep.add(d.id);
    }
    for (const d of all) if (d.parents.some((p) => keep!.has(p) && byId.get(p)?.kind === "idea")) keep.add(d.id);
  }
  if (keep) {
    // Walk back to the records each kept one was built on (context inputs included, so the chain reads from its start).
    const stack = [...keep];
    while (stack.length) {
      const id = stack.pop()!;
      for (const e of edges) if (e.to === id && !keep.has(e.from)) {
        keep.add(e.from);
        stack.push(e.from);
      }
    }
    for (const id of [...nodes.keys()]) if (!keep.has(id)) nodes.delete(id);
  }
  return { nodes: [...nodes.values()], edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)) };
}

export type Placed = GraphNode & { x: number; y: number };

/** Positions: one column per stage (empty stages dropped), rows ordered by where their inputs sit (fewer crossings), each column centered. */
export function layout(g: { nodes: GraphNode[]; edges: GraphEdge[] }, size: { w: number; h: number; gapX: number; gapY: number; pad: number }): { nodes: Placed[]; width: number; height: number; columns: { label: string; x: number }[] } {
  const used = [...new Set(g.nodes.map((n) => n.col))].sort((a, b) => a - b);
  const rank = new Map<string, number>();
  const cols = used.map((c) => g.nodes.filter((n) => n.col === c));
  const kindOrder = (n: GraphNode) => (n.owner === "data" ? 0 : n.owner === "macro" ? 1 : n.owner === "committee" ? 2 : 3);
  cols.forEach((list, i) => {
    const score = (n: GraphNode) => {
      const ins = g.edges.filter((e) => e.to === n.id && !e.context && rank.has(e.from)).map((e) => rank.get(e.from)!);
      return ins.length ? ins.reduce((s, x) => s + x, 0) / ins.length : Number.POSITIVE_INFINITY;
    };
    if (i === 0) {
      // Stories in the order their ideas come, after the shared inputs.
      list.sort((a, b) => kindOrder(a) - kindOrder(b) || (a.at < b.at ? -1 : 1));
    } else list.sort((a, b) => score(a) - score(b) || (a.at < b.at ? -1 : 1));
    list.forEach((n, k) => rank.set(n.id, k));
  });
  const tallest = Math.max(1, ...cols.map((c) => c.length));
  const height = size.pad * 2 + tallest * size.h + (tallest - 1) * size.gapY;
  const placed: Placed[] = [];
  cols.forEach((list, i) => {
    const colH = list.length * size.h + (list.length - 1) * size.gapY;
    const top = size.pad + (height - size.pad * 2 - colH) / 2;
    list.forEach((n, k) => placed.push({ ...n, x: size.pad + i * (size.w + size.gapX), y: top + k * (size.h + size.gapY) }));
  });
  const width = size.pad * 2 + used.length * size.w + Math.max(0, used.length - 1) * size.gapX;
  return { nodes: placed, width, height, columns: used.map((c, i) => ({ label: COLUMNS[c] ?? "", x: size.pad + i * (size.w + size.gapX) })) };
}

export type StepRow = { id: string; at: string; owner: Owner; agent: string; item: string; outcome: { text: string; tone: Tone } };

/** One row per agent run of the day: when, who, what it produced, and how it ended. */
export function daySteps(view: FundView, day: string, filter: Filter, shown: ReadonlySet<string>): StepRow[] {
  const docs = new Map(view.docs.map((d) => [d.id, d]));
  return view.runs
    .filter((r) => r.day === day)
    .filter((r) => filter === "all" || (filter === "wakes" ? r.trigger.kind === "wake" : r.outputs.some((o) => shown.has(o))))
    .sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
    .map((r) => {
      const out = r.outputs.map((o) => docs.get(o)).filter((d): d is Doc => Boolean(d));
      return { id: r.id, at: r.startedAt, owner: r.department as Owner, agent: agentName(view, r.agentId), item: out[0]?.title ?? itemOf(r), outcome: outcomeOf(r, out) };
    });
}

function itemOf(r: Run): string {
  if (r.status === "skipped") return r.notes[0] ?? "Skipped";
  if (r.status === "failed") return r.error ?? "Failed";
  const a = (r.answer ?? {}) as Record<string, unknown>;
  const text = [a.summary, a.no_trade_reason, r.reasoning].find((x): x is string => typeof x === "string" && x.trim().length > 0);
  const one = text?.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/)[0];
  return one ? clip(one, 120) : r.trigger.kind === "wake" ? "Read the wake-up stories" : "No document";
}

function outcomeOf(r: Run, out: Doc[]): { text: string; tone: Tone } {
  if (r.status === "skipped") return r.skipReason === "daily_cap" || /daily cap|model spend/i.test(r.notes[0] ?? "") ? { text: "Daily cap", tone: "down" } : { text: "Skipped", tone: "quiet" };
  if (r.status === "failed") return { text: "Failed", tone: "down" };
  if (r.status === "running") return { text: "Running", tone: "caution" };
  const d = out[0];
  if (!d) return { text: r.trigger.kind === "wake" ? "No idea" : "Done", tone: "quiet" };
  const b = d.body as Record<string, unknown>;
  switch (d.kind) {
    case "idea":
      return { text: out.length > 1 ? `${out.length} ideas` : "Idea", tone: "up" };
    case "quant_report": {
      const v = String(b.verdict ?? "done");
      return { text: cap(v), tone: v === "supports" ? "up" : v === "contradicts" ? "down" : "warn" };
    }
    case "proposal":
      return { text: `${out.length} proposed`, tone: "up" };
    case "risk_review": {
      // Each entry: the rule checks and Risk's decision ({ decision: "approve" | "reject", reason }).
      const list = (b.proposals as { checks?: { pass: boolean }[]; decision?: { decision?: string } | string | null }[] | undefined) ?? [];
      const ok = list.filter((x) => (x.checks ?? []).every((c) => c.pass) && (typeof x.decision === "string" ? x.decision : x.decision?.decision) === "approve").length;
      return ok === list.length ? { text: `${ok} approved`, tone: "up" } : { text: `${list.length - ok} rejected`, tone: "down" };
    }
    case "compliance_record": {
      if (d.status === "flagged") return { text: `${out.length} flagged`, tone: "down" };
      const o = (b.outcome as { halted: boolean }[] | undefined) ?? [];
      const halted = o.filter((x) => x.halted).length;
      return halted ? { text: `${halted} halted`, tone: "down" } : { text: `${o.length} cleared`, tone: "up" };
    }
    case "execution": {
      const fills = (b.fills as { executed: boolean }[] | undefined) ?? [];
      const n = fills.filter((f) => f.executed).length;
      return n ? { text: `${n} filled`, tone: "up" } : { text: `${fills.length} deferred`, tone: "warn" };
    }
    default:
      return { text: "Done", tone: "quiet" };
  }
}

/** Record text as stored can carry ISO stamps; show them as New York times. */
function tidy(text: string): string {
  return text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (iso) => `${new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })} ET`);
}

export type Alert = { tone: Tone; title: string; body: string; at: string } | null;

/** The one item of the day that most needs a look: a cap skip, then a compliance halt or fill flag, then a Risk rejection, then the largest trade. */
export function dayAlert(view: FundView, day: string): Alert {
  const docs = view.docs.filter((d) => d.day === day);
  const capped = docs.filter((d) => d.kind === "compliance_record" && d.body.capSkip);
  if (capped.length) return { tone: "down", title: capped.length === 1 ? capped[0]!.title : `${view.method.capLabel} daily cap reached: ${capped.length} steps skipped`, body: tidy(capped[0]!.summary), at: capped[0]!.at };
  const flags = docs.filter((d) => d.kind === "compliance_record" && d.status === "flagged");
  if (flags.length) {
    const badQuote = flags.every((f) => f.body.flag === "bad_quote");
    const kept = flags.every((f) => f.body.kept === true);
    const lines = flags.map((f) => (typeof f.body.reason === "string" ? `${String(f.body.ticker ?? "")}: ${f.body.reason}.` : tidy(f.summary)));
    return {
      tone: "down",
      title: flags.length === 1 ? flags[0]!.title : `Compliance flagged ${flags.length} fills${badQuote ? " on a bad quote" : ""}`,
      body: `${lines.join(" ")}${kept ? ` The ${flags.length === 1 ? "trade stays" : "trades stay"} on the record unchanged, with the flag beside it.` : ""}`,
      at: flags[0]!.at,
    };
  }
  const props = docs.filter((d) => d.kind === "proposal");
  const halted = props.filter((p) => (p.body.compliance as { halted?: boolean } | undefined)?.halted);
  if (halted.length) return { tone: "down", title: `Compliance halted ${halted.map((p) => p.title).join(", ")}`, body: ((halted[0]!.body.compliance as { reasons?: string[] }).reasons ?? []).join(" "), at: halted[0]!.at };
  const rejected = props.filter((p) => {
    const r = p.body.risk as { decision?: string | null; rulesPass?: boolean } | undefined;
    return r && !(r.rulesPass && r.decision === "approve");
  });
  if (rejected.length) return { tone: "warn", title: `Risk rejected ${rejected.map((p) => p.title).join(", ")}`, body: String((rejected[0]!.body.risk as { reason?: string }).reason ?? ""), at: rejected[0]!.at };
  const trades = view.trades.filter((t) => t.day === day).sort((a, b) => b.notional - a.notional);
  if (trades[0]) {
    const t = trades[0];
    return { tone: "quiet", title: `Largest trade: ${cap(t.side)} ${t.shares.toLocaleString("en-US")} ${t.ticker}`, body: `Filled at $${t.fillPrice.toFixed(2)} for $${Math.round(t.notional).toLocaleString("en-US")}, ${t.slippageBps.toFixed(1)} bps against the quote.`, at: t.at };
  }
  return null;
}

export type Breakdown = {
  runsByDept: { owner: Owner; runs: number }[];
  ideas: number;
  tests: number;
  proposals: number;
  approved: number;
  rejected: number;
  fills: number;
  skipped: number;
  spendUsd: number;
  capUsd: number;
};

export function dayBreakdown(view: FundView, day: string): Breakdown {
  const runs = view.runs.filter((r) => r.day === day);
  const counts = new Map<Owner, number>();
  for (const r of runs) if (r.status !== "skipped") counts.set(r.department as Owner, (counts.get(r.department as Owner) ?? 0) + 1);
  const docs = view.docs.filter((d) => d.day === day);
  const props = docs.filter((d) => d.kind === "proposal");
  const ok = (p: Doc) => {
    const r = p.body.risk as { decision?: string | null; rulesPass?: boolean } | undefined;
    return Boolean(r && r.rulesPass && r.decision === "approve");
  };
  return {
    runsByDept: view.departments.map((d) => ({ owner: d.id as Owner, runs: counts.get(d.id as Owner) ?? 0 })).filter((x) => x.runs > 0).sort((a, b) => b.runs - a.runs),
    ideas: docs.filter((d) => d.kind === "idea").length,
    tests: docs.filter((d) => d.kind === "quant_report" && d.status !== "superseded").length,
    proposals: props.length,
    approved: props.filter((p) => p.body.risk && ok(p)).length,
    rejected: props.filter((p) => p.body.risk && !ok(p)).length,
    fills: view.trades.filter((t) => t.day === day).length,
    skipped: runs.filter((r) => r.status === "skipped").length,
    spendUsd: runs.filter((r) => !r.dryRun).reduce((s, r) => s + (r.usage?.costUsd ?? 0), 0),
    capUsd: view.method.dailyCapUsd,
  };
}

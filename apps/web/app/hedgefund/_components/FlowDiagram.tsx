"use client";

import type { FundView } from "@/lib/fund/server";
import { Section } from "./ui";
import { MONO, nyTime } from "./format";

type Node = { id: string; x: number; y: number; label: string };

const NW = 150;
const NH = 58;

const NODES: Node[] = [
  { id: "data", x: 20, y: 196, label: "Data" },
  { id: "research", x: 215, y: 96, label: "Research" },
  { id: "quant", x: 215, y: 196, label: "Quant Research" },
  { id: "macro", x: 215, y: 296, label: "Macro and Strategy" },
  { id: "committee", x: 420, y: 36, label: "Committee" },
  { id: "pm", x: 420, y: 196, label: "Portfolio Manager" },
  { id: "risk", x: 620, y: 196, label: "Risk" },
  { id: "compliance", x: 620, y: 66, label: "Compliance" },
  { id: "trading", x: 820, y: 196, label: "Trading" },
  { id: "operations", x: 820, y: 336, label: "Operations" },
  { id: "ir", x: 620, y: 336, label: "Investor Relations" },
];

const EDGES: [string, string, string][] = [
  ["data", "research", "data pack"],
  ["data", "macro", "data pack"],
  ["research", "quant", "ideas"],
  ["quant", "pm", "tests"],
  ["research", "pm", "ideas"],
  ["macro", "pm", "view"],
  ["committee", "pm", "limits"],
  ["pm", "risk", "proposals"],
  ["risk", "compliance", "approved"],
  ["compliance", "trading", "cleared"],
  ["trading", "operations", "fills"],
  ["operations", "ir", "reports"],
];

const pos = (id: string) => NODES.find((n) => n.id === id)!;

function edgePath(a: Node, b: Node): string {
  const ax = a.x + NW / 2;
  const ay = a.y + NH / 2;
  const bx = b.x + NW / 2;
  const by = b.y + NH / 2;
  // Leave and enter at the box edges facing each other.
  const horizontal = Math.abs(bx - ax) > Math.abs(by - ay) * 1.2;
  if (horizontal) {
    const sx = ax + (Math.sign(bx - ax) * NW) / 2;
    const ex = bx - (Math.sign(bx - ax) * NW) / 2;
    const mx = (sx + ex) / 2;
    return `M${sx},${ay} C${mx},${ay} ${mx},${by} ${ex},${by}`;
  }
  const sy = ay + (Math.sign(by - ay) * NH) / 2;
  const ey = by - (Math.sign(by - ay) * NH) / 2;
  const my = (sy + ey) / 2;
  return `M${ax},${sy} C${ax},${my} ${bx},${my} ${bx},${ey}`;
}

export default function FlowDiagram({ view, now, onAgent }: { view: FundView; now: number; onAgent: (id: string) => void }) {
  const today = view.schedule.day;
  const deptOfAgent = new Map(view.agents.map((a) => [a.id, a.department as string]));
  const workingDepts = new Set(view.agents.filter((a) => a.status === "working").map((a) => a.department as string));
  const ranToday = new Set(view.runs.filter((r) => r.day === today && r.status === "ok").map((r) => r.department as string));
  // The agent who last ran in each department today (runs are sorted by start), so Research shows the analyst who actually worked.
  const lastRun = new Map<string, { agentId: string; at: string }>();
  for (const r of view.runs) if (r.day === today && r.status !== "skipped") lastRun.set(r.department, { agentId: r.agentId, at: r.finishedAt ?? r.startedAt });
  const active = new Set<string>();
  for (const m of view.messages) {
    if (m.day !== today) continue;
    const from = deptOfAgent.get(m.from) ?? m.from;
    for (const [a, b] of EDGES) if (a === from && (m.to === b || m.to === "all")) active.add(`${a}>${b}`);
  }
  // Risk hands to Compliance and Compliance to Trading through the proposals themselves.
  if (view.docs.some((d) => d.day === today && d.kind === "compliance_record")) active.add("risk>compliance");
  if (view.trades.some((t) => t.day === today)) active.add("compliance>trading");

  return (
    <Section
      id="flow"
      label="How work flows"
      title="From data to trades, and who watches"
      intro={<p>Lines light up when work passed between departments today. Compliance checks every step: look-ahead, sources, unsourced figures and limits. Select a department to open its agent.</p>}
    >
      <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
        <svg viewBox="0 0 1000 420" className="h-auto w-full min-w-[760px]" role="img" aria-label="Flow of work between the fund's departments">
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#bdbdbd" />
            </marker>
            <marker id="arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#e8692c" />
            </marker>
          </defs>
          {EDGES.map(([a, b, label]) => {
            const on = active.has(`${a}>${b}`);
            const d = edgePath(pos(a), pos(b));
            return (
              <g key={`${a}>${b}`}>
                <path d={d} fill="none" stroke={on ? "#e8692c" : "#d6d6d6"} strokeWidth={on ? 2 : 1.4} markerEnd={`url(#${on ? "arrow-on" : "arrow"})`} className={on ? "fund-flow-on" : undefined} />
                <title>{label}</title>
              </g>
            );
          })}
          {["pm", "risk", "trading", "research"].map((t) => (
            <path key={`c-${t}`} d={`M${pos("compliance").x + NW / 2},${pos("compliance").y + NH} L${pos(t).x + NW / 2},${pos(t).y}`} stroke="#e6e6e6" strokeDasharray="2 5" fill="none" />
          ))}
          {NODES.map((n) => {
            const staff = view.agents.filter((a) => a.department === n.id);
            const last = lastRun.get(n.id);
            const agent = (last && staff.find((a) => a.id === last.agentId)) ?? staff[0];
            const who = last ? `${agent?.name ?? ""}, ${nyTime(last.at)}` : staff.length > 1 ? `${staff.length} sector analysts` : (agent?.name ?? "");
            const working = workingDepts.has(n.id);
            const ran = ranToday.has(n.id);
            return (
              <g
                key={n.id}
                transform={`translate(${n.x},${n.y})`}
                role="button"
                tabIndex={0}
                aria-label={`${n.label}: ${last ? `${agent?.name ?? ""} ran last` : who}, ${working ? "working" : ran ? "worked today" : "not yet today"}`}
                onClick={() => agent && onAgent(agent.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && agent && onAgent(agent.id)}
                className="cursor-pointer focus:outline-none"
              >
                <rect width={NW} height={NH} rx="10" fill={working ? "#fdeee6" : "#ffffff"} stroke={working ? "#e8692c" : ran ? "#111" : "#e2e2e2"} strokeWidth={working || ran ? 1.5 : 1} />
                {working ? <circle cx={NW - 12} cy="12" r="4" fill="#e8692c" className="animate-pulse" /> : null}
                <text x="12" y="24" fontSize="13" fill="#111" style={{ fontFamily: "var(--font-inter), sans-serif", fontWeight: 500 }}>
                  {n.label}
                </text>
                <text x="12" y="43" fontSize="11" fill="#8a8a8a" style={{ fontFamily: MONO }}>
                  {who}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <style>{`.fund-flow-on{stroke-dasharray:6 6;animation:fundflow 1.2s linear infinite}@keyframes fundflow{to{stroke-dashoffset:-12}}@media (prefers-reduced-motion: reduce){.fund-flow-on{animation:none}}`}</style>
      <p className="sr-only">As of {nyTime(now)} New York.</p>
    </Section>
  );
}

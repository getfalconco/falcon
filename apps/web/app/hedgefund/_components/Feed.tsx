"use client";

import { useContext, useMemo, useState } from "react";
import type { FundView } from "@/lib/fund/server";
import AgentAvatar from "./AgentAvatar";
import { runHeadline } from "./RunCard";
import { DocTitles, Empty, Section, Tag, plainText } from "./ui";
import { MONO, ago, clipSentences, money, nyDateTime, partyName, usd4 } from "./format";

type Kind = "run" | "message" | "document" | "trade";
type Item = { key: string; at: string; kind: Kind; agentId: string | null; dept: string | null; title: string; body: string; onOpen?: () => void; href?: string; tone?: "good" | "bad" | "warn" | "accent" | "neutral" };

const KINDS: [Kind, string][] = [
  ["run", "Agent runs"],
  ["message", "Messages"],
  ["document", "Documents"],
  ["trade", "Trades"],
];

export default function Feed({ view, now, onAgent }: { view: FundView; now: number; onAgent: (id: string, runId?: string) => void }) {
  const [dept, setDept] = useState("all");
  const [agent, setAgent] = useState("all");
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(["run", "message", "document", "trade"]));
  const [limit, setLimit] = useState(15);
  const titles = useContext(DocTitles);
  const items = useMemo(() => {
    const name = (id: string) => partyName(view, id, true);
    const out: Item[] = [];
    const deptOf = (id: string | null) => view.agents.find((a) => a.id === id)?.department ?? null;
    for (const r of view.runs) {
      const a = view.agents.find((x) => x.id === r.agentId);
      const doc = view.docs.find((d) => r.outputs.includes(d.id));
      out.push({
        key: `r${r.id}`,
        at: r.finishedAt ?? r.startedAt,
        kind: "run",
        agentId: r.agentId,
        dept: r.department,
        title: `${a?.name ?? r.agentId} ${r.status === "running" ? "is working" : r.status === "failed" ? "failed" : r.status === "skipped" ? (r.skipReason === "daily_cap" ? `was skipped: daily cap ${view.method.capLabel} reached` : "was skipped") : "finished"}${r.trigger.kind === "wake" ? " (news wake-up)" : ""}`,
        body: runHeadline(r, doc?.title),
        onOpen: () => onAgent(r.agentId, r.id),
        tone: r.status === "failed" ? "bad" : r.status === "skipped" ? "warn" : r.status === "running" ? "accent" : "neutral",
      });
    }
    for (const m of view.messages) out.push({ key: `m${m.id}`, at: m.at, kind: "message", agentId: view.agents.some((a) => a.id === m.from) ? m.from : null, dept: deptOf(m.from), title: `${name(m.from)} to ${name(m.to)}: ${plainText(m.subject, titles)}`, body: m.body, onOpen: m.runId && view.agents.some((a) => a.id === m.from) ? () => onAgent(m.from, m.runId!) : undefined, tone: m.kind === "alert" ? "warn" : m.kind === "decision" ? "accent" : "neutral" });
    for (const d of view.docs) out.push({ key: `d${d.id}`, at: d.at, kind: "document", agentId: d.agentId, dept: deptOf(d.agentId), title: `${name(d.agentId)} wrote: ${d.title}`, body: d.summary, href: `#doc-${d.id}` });
    for (const t of view.trades) out.push({ key: `t${t.id}`, at: t.at, kind: "trade", agentId: "sam-reyes", dept: "trading", title: `${t.side[0]!.toUpperCase()}${t.side.slice(1)} ${t.shares.toLocaleString("en-US")} ${t.ticker} at ${money(t.fillPrice, 2)}`, body: `Quote ${money(t.quotePrice, 2)} at ${nyDateTime(t.quoteAt)}, cost ${t.slippageBps.toFixed(1)} bps against the last price, commission ${money(t.commission, 2)}, notional ${money(t.notional)}.`, tone: "good" });
    for (const i of out) i.body = clipSentences(plainText(i.body, titles), 280);
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [view, onAgent, titles]);

  const shown = items.filter((i) => kinds.has(i.kind) && (dept === "all" || i.dept === dept) && (agent === "all" || i.agentId === agent));

  return (
    <Section
      id="activity"
      label="Activity"
      title="Everything that happened, as it happens"
      intro={<p>Runs, messages between departments, documents and trades, newest first. The page checks for new work every half minute.</p>}
    >
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <label className="text-[13px] text-[#555]">
          <span className="sr-only">Department</span>
          <select value={dept} onChange={(e) => setDept(e.target.value)} className="rounded-lg border border-[#e2e2e2] bg-white px-3 py-1.5 text-[13px]">
            <option value="all">All departments</option>
            {view.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[13px] text-[#555]">
          <span className="sr-only">Agent</span>
          <select value={agent} onChange={(e) => setAgent(e.target.value)} className="rounded-lg border border-[#e2e2e2] bg-white px-3 py-1.5 text-[13px]">
            <option value="all">All agents</option>
            {view.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Types">
          {KINDS.map(([k, label]) => {
            const on = kinds.has(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => setKinds((prev) => {
                  const n = new Set(prev);
                  if (n.has(k)) n.delete(k);
                  else n.add(k);
                  return n;
                })}
                className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${on ? "border-[#111] bg-[#111] text-white" : "border-[#e2e2e2] bg-white text-[#555] hover:border-[#bbb]"}`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <span className="text-[12px] text-[#9a9a9a]">{shown.length} items, spend so far {usd4(view.costs.totalUsd)}</span>
      </div>
      {shown.length ? (
        <ol className="space-y-2">
          {shown.slice(0, limit).map((i) => {
            const a = i.agentId ? view.agents.find((x) => x.id === i.agentId) : null;
            const inner = (
              <>
                {a ? <AgentAvatar seed={a.id} name={a.name} size={40} className="mt-0.5 shrink-0" /> : <span className="mt-0.5 h-10 w-10 shrink-0 rounded-full bg-[#f0f0f0]" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                    <span>{nyDateTime(i.at)}</span>
                    <span>{ago(i.at, now)}</span>
                    <Tag tone={i.tone ?? "neutral"}>{i.kind}</Tag>
                  </span>
                  <span className="mt-0.5 block text-[14px] font-medium text-[#111]">{i.title}</span>
                  {i.body ? <span className="mt-0.5 block text-[13px] leading-snug text-[#555]">{i.body}</span> : null}
                </span>
              </>
            );
            const cls = "flex w-full gap-3 rounded-xl border border-[#ececec] bg-white p-3 text-left transition-colors hover:border-[#d0d0d0]";
            return (
              <li key={i.key}>
                {i.onOpen ? (
                  <button type="button" onClick={i.onOpen} className={cls}>
                    {inner}
                  </button>
                ) : i.href ? (
                  <a href={i.href} className={cls}>
                    {inner}
                  </a>
                ) : (
                  <div className={cls}>{inner}</div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty>Nothing matches these filters yet.</Empty>
      )}
      {shown.length > limit ? (
        <button type="button" onClick={() => setLimit((l) => l + 60)} className="mt-4 rounded-full border border-[#e2e2e2] px-4 py-2 text-[13px] text-[#555] hover:border-[#bbb] hover:text-[#111]">
          Show more
        </button>
      ) : null}
    </Section>
  );
}

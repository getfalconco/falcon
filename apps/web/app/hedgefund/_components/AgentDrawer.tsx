"use client";

import { useContext, useEffect, useRef, useState } from "react";
import type { FundView } from "@/lib/fund/server";
import AgentAvatar from "./AgentAvatar";
import RunCard from "./RunCard";
import { DocTitles, Empty, Label, Prose, StatusPill, Tag, plainText } from "./ui";
import { HEADING, MONO, clipSentences, modelLabel, nyDateTime, partyName, usd4 } from "./format";

type Tab = "runs" | "messages" | "documents";

export default function AgentDrawer({ view, agentId, focusRun, now, onClose, onAgent }: { view: FundView; agentId: string | null; focusRun: string | null; now: number; onClose: () => void; onAgent: (id: string, runId?: string) => void }) {
  const [tab, setTab] = useState<Tab>("runs");
  const titles = useContext(DocTitles);
  const closeRef = useRef<HTMLButtonElement>(null);
  const agent = view.agents.find((a) => a.id === agentId) ?? null;

  useEffect(() => {
    if (!agent) return;
    setTab("runs");
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // Following a link to a document closes the profile so the page can scroll to it.
    const onHash = () => window.location.hash.startsWith("#doc-") && onClose();
    document.addEventListener("keydown", onKey);
    window.addEventListener("hashchange", onHash);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onHash);
      document.body.style.overflow = prev;
    };
  }, [agent, onClose]);

  useEffect(() => {
    if (focusRun) requestAnimationFrame(() => document.getElementById(`run-${focusRun}`)?.scrollIntoView({ block: "start" }));
  }, [focusRun, agentId]);

  if (!agent) return null;
  const dept = view.departments.find((d) => d.id === agent.department)!;
  const runs = view.runs.filter((r) => r.agentId === agent.id).reverse();
  const dKey = agent.department as string;
  const messages = view.messages.filter((m) => m.from === agent.id || m.to === dKey || m.to === "all" || m.to === agent.id).reverse().slice(0, 80);
  const docs = view.docs.filter((d) => d.agentId === agent.id).reverse();
  const nameOf = (id: string) => partyName(view, id);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="agent-title">
      <button type="button" className="absolute inset-0 bg-black/30" aria-label="Close profile" onClick={onClose} tabIndex={-1} />
      <div className="relative flex h-full w-full max-w-[720px] flex-col overflow-hidden bg-[#fdfdfd] shadow-2xl">
        <div className="flex items-start gap-4 border-b border-[#ececec] p-5 sm:p-6">
          <AgentAvatar seed={agent.id} name={agent.name} size={80} status={agent.status} speaking={agent.speaking} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <Label>{dept.name}</Label>
            <h2 id="agent-title" className="mt-1 text-[26px] leading-tight text-[#111]" style={{ fontFamily: HEADING }}>
              {agent.name}
            </h2>
            <p className="text-[14px] text-[#555]">{agent.title}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-[#8a8a8a]">
              <StatusPill status={agent.startsLater ? "later" : agent.status} />
              <span>{agent.statusNote}</span>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} className="rounded-full border border-[#e2e2e2] px-3 py-1 text-[13px] text-[#555] hover:border-[#bbb] hover:text-[#111]">
            Close
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          <p className="text-[14px] leading-relaxed text-[#333]">{agent.bio}</p>
          <dl className="mt-5 grid gap-4 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>Reads</dt>
              <dd className="mt-1 text-[#444]">{dept.inputs.join("; ")}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>Writes</dt>
              <dd className="mt-1 text-[#444]">{dept.outputs.join("; ")}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>Model</dt>
              <dd className="mt-1 text-[#444]">
                {modelLabel(agent.model)}, effort {agent.effort}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>Cost so far</dt>
              <dd className="mt-1 text-[#444]">
                {usd4(agent.costUsd)} over {runs.filter((r) => r.model).length} run{runs.filter((r) => r.model).length === 1 ? "" : "s"}
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex gap-1 border-b border-[#ececec]" role="tablist">
            {(["runs", "messages", "documents"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`-mb-px border-b-2 px-3 py-2 text-[13px] capitalize ${tab === t ? "border-[#111] text-[#111]" : "border-transparent text-[#8a8a8a] hover:text-[#111]"}`}
              >
                {t === "runs" ? `Runs (${runs.length})` : t === "messages" ? `Messages (${messages.length})` : `Documents (${docs.length})`}
              </button>
            ))}
          </div>

          <div className="mt-4 space-y-3">
            {tab === "runs" ? (
              runs.length ? (
                runs.map((r, i) => <RunCard key={r.id} run={r} view={view} defaultOpen={r.id === focusRun || (!focusRun && i === 0)} />)
              ) : (
                <Empty>No runs yet.</Empty>
              )
            ) : null}
            {tab === "messages" ? (
              messages.length ? (
                <ul className="space-y-2">
                  {messages.map((m) => (
                    <li key={m.id} className="rounded-xl border border-[#ececec] bg-white p-3">
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#8a8a8a]">
                        <span style={{ fontFamily: MONO }}>{nyDateTime(m.at)}</span>
                        <Tag tone={m.kind === "alert" ? "warn" : m.kind === "decision" ? "accent" : "neutral"}>{m.kind}</Tag>
                        <span>
                          {nameOf(m.from)} to {nameOf(m.to)}
                        </span>
                      </div>
                      <p className="mt-1 text-[14px] font-medium text-[#111]">{plainText(m.subject, titles)}</p>
                      <Prose text={m.body} className="mt-1 text-[#444]" />
                      {m.runId && m.from !== agent.id ? (
                        <button type="button" className="mt-1 text-[12px] text-[#555] underline decoration-[#ccc] underline-offset-2 hover:text-[#111]" onClick={() => onAgent(m.from, m.runId ?? undefined)}>
                          See {nameOf(m.from)}&apos;s run
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No messages yet.</Empty>
              )
            ) : null}
            {tab === "documents" ? (
              docs.length ? (
                <ul className="space-y-2">
                  {docs.map((d) => (
                    <li key={d.id} className="rounded-xl border border-[#ececec] bg-white p-3">
                      <p className="text-[12px] text-[#8a8a8a]" style={{ fontFamily: MONO }}>
                        {d.kind.replace(/_/g, " ")}, {nyDateTime(d.at)}
                      </p>
                      <a href={`#doc-${d.id}`} onClick={onClose} className="mt-1 block text-[14px] font-medium text-[#111] underline decoration-[#ddd] underline-offset-2 hover:decoration-[#111]">
                        {plainText(d.title, titles)}
                      </a>
                      <p className="mt-1 text-[13px] text-[#555]">{clipSentences(plainText(d.summary, titles), 320)}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No documents yet.</Empty>
              )
            ) : null}
          </div>
          <p className="mt-6 text-[11px] text-[#9a9a9a]">Updated {nyDateTime(now)} New York.</p>
        </div>
      </div>
    </div>
  );
}

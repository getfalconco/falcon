"use client";

import type { FundView } from "@/lib/fund/server";
import AgentAvatar from "./AgentAvatar";
import { useContext } from "react";
import { Card, DocTitles, Label, Section, StatusPill, plainText } from "./ui";
import { ago, modelLabel, usd4 } from "./format";

export default function Office({ view, now, onAgent }: { view: FundView; now: number; onAgent: (id: string) => void }) {
  const titles = useContext(DocTitles);
  return (
    <Section
      id="office"
      label="The office"
      title="Eleven departments, one agent each"
      intro={<p>Each department has its own job, inputs and outputs, and talks to the others through messages and documents. Select anyone to see what they read, what they thought, and what they decided.</p>}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {view.departments.map((d) => {
          const staff = view.agents.filter((a) => a.department === d.id);
          return (
            <Card key={d.id} className="flex flex-col p-5">
              <Label>{d.name}</Label>
              <p className="mt-2 text-[13px] leading-relaxed text-[#666]">{d.purpose}</p>
              <ul className="mt-4 space-y-2">
                {staff.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => onAgent(a.id)}
                      className="group flex w-full items-start gap-3 rounded-lg border border-transparent p-2 text-left transition-colors hover:border-[#ececec] hover:bg-[#fafafa] focus-visible:border-[#bbb] focus-visible:outline-none"
                      aria-label={`${a.name}, ${a.title}: open profile`}
                    >
                      <AgentAvatar seed={a.id} name={a.name} size={44} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[15px] font-medium text-[#111]">{a.name}</span>
                          <StatusPill status={a.status} />
                        </span>
                        <span className="block truncate text-[12px] text-[#8a8a8a]">{a.title}</span>
                        <span className="mt-1.5 block text-[13px] leading-snug text-[#444]">{a.lastAction ? plainText(a.lastAction, titles) : "No work yet."}</span>
                        <span className="mt-1.5 block text-[11px] text-[#9a9a9a]">
                          {modelLabel(a.model)}
                          {a.lastActionAt ? `, ${ago(a.lastActionAt, now)}` : ""}
                          {a.costUsd > 0 ? `, ${usd4(a.costUsd)} so far` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>
    </Section>
  );
}

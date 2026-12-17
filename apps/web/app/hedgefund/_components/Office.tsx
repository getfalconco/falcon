"use client";

import type { FundView } from "@/lib/fund/server";
import AgentAvatar from "./AgentAvatar";
import { useContext } from "react";
import { Card, DocTitles, Label, Section, StatusPill, plainText } from "./ui";
import { ago, modelLabel, usd4 } from "./format";

type Agent = FundView["agents"][number];

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];

function AgentButton({ a, now, onAgent, titles, animate }: { a: Agent; now: number; onAgent: (id: string) => void; titles: ReadonlyMap<string, string>; animate: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onAgent(a.id)}
      className="group flex w-full items-start gap-3 rounded-lg border border-transparent p-2 text-left transition-colors hover:border-[#ececec] hover:bg-[#fafafa] focus-visible:border-[#bbb] focus-visible:outline-none"
      aria-label={`${a.name}, ${a.title}: open profile`}
    >
      <AgentAvatar seed={a.id} name={a.name} size={48} status={a.status} speaking={a.speaking} animate={animate} className="shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-[15px] font-medium text-[#111]">{a.name}</span>
          <StatusPill status={a.startsLater ? "later" : a.status} />
        </span>
        <span className="block truncate text-[12px] text-[#8a8a8a]">{a.title}</span>
        <span className="mt-1.5 block text-[13px] leading-snug text-[#444]">{a.lastAction ? plainText(a.lastAction, titles) : a.startsLater ? "Not active yet: this sector is not covered for now." : "No work yet."}</span>
        <span className="mt-1.5 block text-[11px] text-[#9a9a9a]">
          {modelLabel(a.model)}
          {a.lastActionAt ? `, ${ago(a.lastActionAt, now)}` : ""}
          {a.costUsd > 0 ? `, ${usd4(a.costUsd)} so far` : ""}
        </span>
      </span>
    </button>
  );
}

export default function Office({ view, now, onAgent }: { view: FundView; now: number; onAgent: (id: string) => void }) {
  const titles = useContext(DocTitles);
  return (
    <Section
      id="office"
      label="The office"
      title={`Eleven departments, ${view.agents.length === 21 ? "twenty-one" : view.agents.length} agents`}
      intro={<p>Each department has its own job, inputs and outputs, and talks to the others through messages and documents. Research has one analyst per sector; {NUMBER_WORDS[view.method.activeSectors.length] ?? view.method.activeSectors.length} sectors are covered for now ({view.method.activeSectors.join(", ")}), and the other analysts start later. Every other department has one agent. Select anyone to see what they read, what they thought, and what they decided.</p>}
    >
      <div className="grid grid-flow-row-dense gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {view.departments.map((d) => {
          const staff = view.agents.filter((a) => a.department === d.id);
          const many = staff.length > 1;
          return (
            <Card key={d.id} className={`flex flex-col p-5 ${many ? "sm:col-span-2 lg:col-span-3" : ""}`}>
              <Label>
                {d.name}
                {many ? `, ${staff.length} sector analysts` : ""}
              </Label>
              <p className="mt-2 text-[13px] leading-relaxed text-[#666]">{d.purpose}</p>
              <ul className={`mt-4 ${many ? "grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3" : "space-y-2"}`}>
                {staff.map((a) => (
                  <li key={a.id}>
                    <AgentButton a={a} now={now} onAgent={onAgent} titles={titles} animate={a.status === "working" || a.status === "waiting" || a.speaking} />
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

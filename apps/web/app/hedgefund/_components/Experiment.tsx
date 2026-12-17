"use client";

import type { FundView } from "@/lib/fund/server";
import { Card, Label, Section } from "./ui";
import { MONO, titleCase } from "./format";

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#f0f0f0]">
      <div className="h-full rounded-full bg-[#111]" style={{ width: `${max > 0 ? Math.max(value ? 4 : 0, (value / max) * 100) : 0}%` }} />
    </div>
  );
}

export default function Experiment({ view }: { view: FundView }) {
  const a = view.attribution;
  const f = a.funnel;
  const steps: [string, number][] = [
    ["High impact stories read", f.stories],
    ["Ideas written", f.ideas],
    ["Ideas tested by Quant", f.tested],
    ["Proposals by the PM", f.proposed],
    ["Approved by Risk", f.approved],
    ["Cleared by Compliance", f.cleared],
    ["Executed", f.executed],
  ];
  const maxStep = Math.max(1, ...steps.map((s) => s[1]));
  const maxDept = Math.max(1, ...a.departments.map((d) => d.docs));
  const deptName = (id: string) => view.departments.find((d) => d.id === id)?.name ?? id;
  return (
    <Section
      id="experiment"
      label="The experiment"
      title="Which departments and data actually matter"
      intro={
        <p>
          Every document names the documents it was built on, and every trade points at its proposal. Walking that lineage back from each trade shows which departments and which data sources each decision rested on. Over time, with the idea results, this is the record of what helps and what is noise.
        </p>
      }
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <Label>From story to trade</Label>
          <ol className="mt-4 space-y-3">
            {steps.map(([k, v]) => (
              <li key={k}>
                <div className="flex justify-between text-[13px]">
                  <span className="text-[#333]">{k}</span>
                  <span className="tabular-nums text-[#111]">{v}</span>
                </div>
                <Bar value={v} max={maxStep} />
              </li>
            ))}
          </ol>
        </Card>
        <Card className="p-5">
          <Label>Departments behind the trades</Label>
          <table className="mt-4 w-full text-[13px]">
            <thead className="text-[10px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
              <tr>
                <th className="pb-2 text-left font-normal">Department</th>
                <th className="pb-2 text-right font-normal">Documents</th>
                <th className="pb-2 text-right font-normal">In ideas</th>
                <th className="pb-2 text-right font-normal">In trades</th>
              </tr>
            </thead>
            <tbody>
              {a.departments.map((d) => (
                <tr key={d.id} className="border-t border-[#f4f4f4]">
                  <td className="py-1.5">
                    {deptName(d.id)}
                    <Bar value={d.docs} max={maxDept} />
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{d.docs}</td>
                  <td className="py-1.5 text-right tabular-nums">{d.inIdeas}</td>
                  <td className="py-1.5 text-right tabular-nums">{d.inTrades}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card className="p-5">
          <Label>Data sources and catalysts</Label>
          <ul className="mt-4 space-y-2 text-[13px]">
            {a.sources.length ? (
              a.sources.map((s) => (
                <li key={s.key} className="flex justify-between">
                  <span className="text-[#333]">{s.label}</span>
                  <span className="tabular-nums text-[#555]">
                    {s.ideas} idea{s.ideas === 1 ? "" : "s"}, {s.trades} traded
                  </span>
                </li>
              ))
            ) : (
              <li className="text-[#8a8a8a]">No ideas yet.</li>
            )}
          </ul>
          <ul className="mt-4 space-y-1.5 border-t border-[#f0f0f0] pt-4 text-[13px]">
            {a.eventTypes.map((e) => (
              <li key={e.key} className="flex justify-between">
                <span className="text-[#333]">{titleCase(e.key)}</span>
                <span className="tabular-nums text-[#555]">
                  {e.ideas}, {e.trades} traded
                </span>
              </li>
            ))}
          </ul>
          <ul className="mt-4 space-y-1.5 border-t border-[#f0f0f0] pt-4 text-[13px]">
            <li className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
              By quant verdict
            </li>
            {a.verdicts.map((v) => (
              <li key={v.key} className="flex justify-between">
                <span className="text-[#333]">{titleCase(v.key)}</span>
                <span className="tabular-nums text-[#555]">
                  {v.ideas} ideas, {v.proposed} proposed, {v.traded} traded
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5 lg:col-span-3">
          <Label>Sector analysts</Label>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-[13px]">
              <thead className="text-[10px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                <tr>
                  <th className="pb-2 text-left font-normal">Analyst</th>
                  <th className="pb-2 text-left font-normal">Sector</th>
                  <th className="pb-2 text-right font-normal">Ideas</th>
                  <th className="pb-2 text-right font-normal">Tested</th>
                  <th className="pb-2 text-right font-normal">Proposed</th>
                  <th className="pb-2 text-right font-normal">Traded</th>
                </tr>
              </thead>
              <tbody>
                {(a.analysts ?? []).map((x) => (
                  <tr key={x.agentId} className="border-t border-[#f4f4f4]">
                    <td className="py-1.5 text-[#111]">{x.label ?? view.agents.find((g) => g.id === x.agentId)?.name ?? x.agentId}</td>
                    <td className="py-1.5 text-[#555]">
                      {x.sector ?? "All sectors"}
                      {view.agents.find((g) => g.id === x.agentId)?.startsLater ? <span className="text-[#9a9a9a]">, starts later</span> : null}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{x.ideas}</td>
                    <td className="py-1.5 text-right tabular-nums">{x.tested}</td>
                    <td className="py-1.5 text-right tabular-nums">{x.proposed}</td>
                    <td className="py-1.5 text-right tabular-nums">{x.traded}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] text-[#9a9a9a]">Day 1 (Dec 17) ran with one generalist covering every sector (Theo Marsh, before Research was split). His ideas count on their own row, not under Industrials, the sector he took after the split.</p>
        </Card>
      </div>
    </Section>
  );
}

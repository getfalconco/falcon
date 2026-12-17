"use client";

import type { FundView } from "@/lib/fund/server";
import { Card, Label, Prose, Section } from "./ui";
import { MONO, modelLabel, money, nyDateTime, pct, usd4 } from "./format";

export default function Method({ view }: { view: FundView }) {
  const m = view.method;
  const L = view.fund.limits;
  const models = Object.entries(view.costs.byModel);
  // Departments by model, from the roster ("Research, the Portfolio Manager and the Investment Committee").
  const byModel = (model: string) => {
    const names = view.departments.filter((d) => view.agents.some((a) => a.department === d.id && a.model === model)).map((d) => (d.id === "research" ? "Research (every sector analyst)" : d.name));
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "Nobody");
    return list;
  };
  const rules: [string, string][] = [
    ["Paper money", `The fund starts with ${money(view.fund.capital)} of paper money${view.fund.inceptionAt ? ` on ${nyDateTime(view.fund.inceptionAt)} New York` : ""} and is measured against ${view.fund.benchmark.name} from the same moment. No real orders are ever placed.`],
    ["Live prices", `${m.priceSource.live}. ${m.priceSource.delay}. ${m.priceSource.close}. ${m.priceSource.limits}.`],
    [
      "Fills",
      `Market orders only. A buy fills at the ask and a sell at the bid when the quote is a market no wider than ${m.fill.maxSpreadBps} bps that brackets the last trade; otherwise at the last price moved ${m.fill.fallbackSlippageBps} bps against the fund. Another ${m.fill.impactBps} bps is added for market impact. Commission is $${m.fill.commissionPerShare} a share, at least $${m.fill.commissionMin}, at most ${pct(m.fill.commissionMaxPct, 0)} of the trade. Every fill stores the quote, its time, the cost and the commission.`,
    ],
    ["No look-ahead", "Every input carries the time it became available: a story its classification time, a daily bar 18:00 New York on its date, a quote its own timestamp. An agent only receives data stamped before its run started, quant tests only use past events whose outcome was known by then, and Compliance halts any trade whose chain shows otherwise."],
    ["Numbers come from code", "No model writes a number. Agents cite figures as placeholders that code fills from computed facts (each with its source and time), or quote a source word for word. Code checks every answer for figures without a source and sends it back once; anything left is flagged on the record. Weights the PM proposes are clamped to the limits by code, and Risk's rules are code."],
    ["Copy rules", "Agents are told to write plain English without em dashes, middle dots, emojis or hype; code cleans what slips through."],
    [
      "The experiment's rules",
      `${m.experimentRules.shortSelling ? "Short selling is allowed." : "No short selling."} No single position above ${pct(m.experimentRules.maxPositionPct, 0)} of NAV, no sector above ${pct(m.experimentRules.maxSectorPct, 0)}, and no new risk after a ${pct(m.experimentRules.dailyLossLimitPct, 0)} daily loss. These are fixed for the experiment: the Investment Committee sets the other limits and cannot change these, and code holds every limit to them.`,
    ],
    [
      "Risk limits",
      L
        ? `Largest position ${pct(L.maxPositionPct, 1)} of NAV, gross ${pct(L.maxGrossPct, 0)}, ${L.maxShortPct > 0 ? `shorts ${pct(L.maxShortPct, 0)}` : "no shorts"}, one sector ${pct(L.maxSectorPct, 0)}, at most ${L.maxNames} names, cash at least ${pct(L.minCashPct, 1)}, no new risk after a ${pct(L.dailyLossLimitPct, 1)} daily loss, no stock under ${money(L.minPrice, 2)}, positions at most ${pct(L.maxAdvPct, 1)} of 20-day dollar volume, and a worst case per position of ${pct(L.maxStressLossPct, 1)} of NAV (the larger of a ${pct(m.stress.gap, 0)} gap or ${m.stress.sigmas} daily moves). Set by ${L.setBy}.`
        : "Set by the Investment Committee at its first meeting.",
    ],
    [
      "Models and cost",
      `${byModel("claude-opus-5-5")} on ${modelLabel("claude-opus-5-5")}, where ideas start and capital is committed. ${byModel("claude-sonnet-5-5")} on ${modelLabel("claude-sonnet-5-5")}, for judgment over reports that code computes (Compliance's look-ahead, source and limit checks run in code; it reads their report and decides). ${byModel("claude-haiku-5-5")} on ${modelLabel("claude-haiku-5-5")}, for routine summaries of computed records. ${(["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "All"][m.activeSectors.length] ?? m.activeSectors.length)} of the eleven sectors have a working analyst for now (${m.activeSectors.join(", ")}); the others start later, and their stories are recorded as not covered. Model spend is capped at ${m.capLabel} a day: a step that would pass the cap is skipped, and the schedule, the activity feed and a Compliance record name the step and the reason. The website only reads what the office stored: it never runs an agent.`,
    ],
  ];
  return (
    <Section id="method" label="Rules" title="How the experiment is run">
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card className="divide-y divide-[#f0f0f0]">
          {rules.map(([k, v]) => (
            <div key={k} className="p-5">
              <h3 className="text-[15px] font-medium text-[#111]">{k}</h3>
              <Prose text={v} className="mt-1.5 text-[#555]" />
            </div>
          ))}
        </Card>
        <div className="space-y-4">
          <Card className="p-5">
            <Label>Model spend so far</Label>
            <p className="mt-2 text-[28px] tabular-nums text-[#111]">{usd4(view.costs.totalUsd)}</p>
            <p className="text-[12px] text-[#8a8a8a]">
              {view.costs.calls} model calls over {view.costs.days} day{view.costs.days === 1 ? "" : "s"}, {usd4(view.costs.todayUsd)} today
            </p>
            <table className="mt-4 w-full text-[13px]">
              <thead className="text-[10px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                <tr>
                  <th className="pb-2 text-left font-normal">Model</th>
                  <th className="pb-2 text-right font-normal">Calls</th>
                  <th className="pb-2 text-right font-normal">Tokens in / out</th>
                  <th className="pb-2 text-right font-normal">Cost</th>
                </tr>
              </thead>
              <tbody>
                {models.map(([k, v]) => (
                  <tr key={k} className="border-t border-[#f4f4f4]">
                    <td className="py-1.5">{modelLabel(k)}</td>
                    <td className="py-1.5 text-right tabular-nums">{v.calls}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {(v.inputTokens + v.cacheReadTokens).toLocaleString("en-US")} / {v.outputTokens.toLocaleString("en-US")}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{usd4(v.usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="p-5">
            <Label>Who uses which model</Label>
            <ul className="mt-3 space-y-1.5 text-[13px]">
              {view.agents.map((a) => (
                <li key={a.id} className="flex justify-between gap-3">
                  <span className="text-[#333]">
                    {a.name} <span className="text-[#9a9a9a]">{view.departments.find((d) => d.id === a.department)?.name}</span>
                  </span>
                  <span className="text-[#555]">{modelLabel(a.model)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-[12px] leading-relaxed text-[#8a8a8a]">An experiment with paper money, not investment advice. Past results of the fund or its tests say nothing certain about the future.</p>
        </div>
      </div>
    </Section>
  );
}

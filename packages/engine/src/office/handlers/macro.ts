/**
 * Macro (spec section 4: Sonnet): the day's market view, shared. Code reads
 * what the Falcon Fund's Macro desk reads (fund/desk-morning.ts macroStep):
 * rates, inflation and jobs from FRED, the index and sector fund tape from
 * stored closes, live index, volatility, dollar, oil and gold quotes, the
 * macro calendar and market-wide stories; every figure a fact. Sonnet writes
 * the stance and which sectors have a tailwind or a headwind (a description
 * of conditions, never an allocation), Compliance clears it.
 */

import { addDays } from "../../study/abnormal.ts";
import { BENCHMARK } from "../../fund/config.ts";
import { lastReadableBarDate } from "../../fund/data.ts";
import { MACRO_QUOTES, sincePriorClose } from "../../fund/desk-morning.ts";
import { FactBook } from "../../fund/facts.ts";
import { FRED_SERIES } from "../../fund/market.ts";
import { barsInput, priceContext, priceFacts, storyInput, storyLine, storyText } from "../../fund/material.ts";
import { leadOf } from "../../fund/roster.ts";
import { SECTOR_ETFS, SECTOR_NAMES } from "../../fund/sectors.ts";
import type { InputRef } from "../../fund/types.ts";
import { nyDay } from "../keys.ts";
import type { OfficeDeps } from "./deps.ts";
import type { OfficeAgent } from "./model.ts";
import { knownAtOf, phasedHandler, reviewPhase, writePhase, type CardStep, type Material } from "./pipeline.ts";

export const MACRO_AGENT: OfficeAgent = (() => {
  const a = leadOf("macro");
  return { id: a.id, name: a.name, title: a.title, model: a.model, effort: "low", maxTokens: 6000 };
})();

export const macroCard = (): CardStep[] => [
  { key: "collect", label: "Reading rates, inflation and the market tape" },
  { key: "write", label: "Writing the market view" },
  { key: "check", label: "Checking the view's figures and wording" },
];

const str = { type: "string" } as const;
export const MACRO_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["stance", "title", "summary", "overnight", "tilts", "risks", "reasoning"],
  properties: {
    stance: { type: "string", enum: ["risk_on", "neutral", "risk_off"] },
    title: str,
    summary: str,
    overnight: str,
    tilts: { type: "array", items: { type: "object", additionalProperties: false, required: ["sector", "tilt", "why"], properties: { sector: { type: "string", enum: [...SECTOR_NAMES] }, tilt: { type: "string", enum: ["tailwind", "neutral", "headwind"] }, why: str } } },
    risks: { type: "array", items: str },
    reasoning: str,
  },
};

export const MACRO_ROLE = `You read rates, inflation, jobs, volatility, the dollar, oil, gold and the index and sector fund tape (all given as facts), plus the macro calendar and a few market-wide stories. Describe the market's mood with one stance (risk_on, neutral or risk_off), summarize the overnight session, and name the sectors that have a clear tailwind or headwind from these conditions, with the reason; leave the rest out. Name the risks that would change the view. A stance describes conditions; it is not a forecast of a number and not an allocation. Title: a plain headline without figures. Summary: two or three sentences.`;

const lastPoint = (pts: { date: string; value: number }[], back = 0) => pts[pts.length - 1 - back] ?? null;

/** The macro material at t0. */
export async function macroMaterial(deps: OfficeDeps): Promise<Material> {
  const t0 = deps.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const data = deps.data();
  const facts = new FactBook();
  const inputs: InputRef[] = [];
  const lines: string[] = [];

  const etfs = [BENCHMARK.symbol, ...Object.values(SECTOR_ETFS)];
  const [fred, pc, quotes, cal, stories] = await Promise.all([
    data.fred(["DGS10", "DGS2", "DFF", "UNRATE", "CPIAUCSL", "CPILFESL", "PAYEMS"].filter((id) => FRED_SERIES[id]), addDays(day, -800)).catch(() => new Map()),
    priceContext(data, etfs, t0),
    data.quotes(Object.keys(MACRO_QUOTES)).catch(() => new Map()),
    data.macroCalendar(day, addDays(day, 14)).catch(() => []),
    data.stories({ from: sincePriorClose(day), to: t0, asOf: t0, impacts: ["high", "mid"] }).catch(() => []),
  ]);

  const fredFact = (id: string, label: string) => {
    const s = fred.get(id);
    const p = s && lastPoint(s.points);
    if (!s || !p) return null;
    inputs.push({ kind: "macro", id: `fred:${id}`, label: FRED_SERIES[id]!, asOf: s.fetchedAt < t0 ? s.fetchedAt : t0 });
    return `{${facts.add(`${label}, ${p.date}`, p.value, "level", `FRED ${id}`, s.fetchedAt < t0 ? s.fetchedAt : t0)}}`;
  };
  const yoy = (id: string, label: string) => {
    const s = fred.get(id);
    const p = s && lastPoint(s.points);
    if (!s || !p) return null;
    const target = `${Number(p.date.slice(0, 4)) - 1}${p.date.slice(4)}`;
    const y = [...s.points].reverse().find((x: { date: string }) => x.date <= target);
    if (!y) return null;
    const at = s.fetchedAt < t0 ? s.fetchedAt : t0;
    inputs.push({ kind: "macro", id: `fred:${id}`, label: FRED_SERIES[id]!, asOf: at });
    return `{${facts.add(`${label}, 12 months to ${p.date}`, p.value / y.value - 1, "ret", `FRED ${id}`, at)}}`;
  };
  const rates = [
    `10-year Treasury ${fredFact("DGS10", "10-year Treasury yield, percent") ?? "n/a"}`,
    `2-year ${fredFact("DGS2", "2-year Treasury yield, percent") ?? "n/a"}`,
    `fed funds ${fredFact("DFF", "Effective federal funds rate, percent") ?? "n/a"}`,
    `unemployment ${fredFact("UNRATE", "Unemployment rate, percent") ?? "n/a"}`,
    `CPI inflation ${yoy("CPIAUCSL", "CPI inflation") ?? "n/a"}`,
    `core CPI ${yoy("CPILFESL", "Core CPI inflation") ?? "n/a"}`,
  ];
  lines.push(`RATES, INFLATION, JOBS (FRED): ${rates.join(", ")}.`);

  inputs.push(barsInput(etfs, pc.lastBarDate));
  const etfName = Object.fromEntries(Object.entries(SECTOR_ETFS).map(([s, e]) => [e, s]));
  lines.push(`INDEX AND SECTOR FUNDS (stored closes):\n${etfs.map((e) => { const p = pc.ctx.get(e); return p ? `${etfName[e] ?? "S&P 500"}: ${priceFacts(facts, p)}` : null; }).filter(Boolean).join("\n") || "none"}`);

  const q: string[] = [];
  for (const [sym, name] of Object.entries(MACRO_QUOTES)) {
    const x = quotes.get(sym) as { price: number; previousClose: number | null; at: string } | undefined;
    if (!x || Date.parse(x.at) > Date.parse(t0) + 60_000) continue;
    inputs.push({ kind: "quote", id: `quote:${sym}`, label: `${sym} quote`, asOf: x.at });
    const lvl = facts.add(`${name} (${sym}) at ${x.at}`, x.price, sym.startsWith("^") || sym === "DX-Y.NYB" ? "level" : "usd", "Yahoo Finance quote", x.at);
    const chg = x.previousClose ? facts.add(`${name} (${sym}) change since the previous close, at ${x.at}`, x.price / x.previousClose - 1, "ret", "Yahoo Finance quote", x.at) : null;
    q.push(`${name}: {${lvl}}${chg ? `, since the previous close {${chg}}` : ""}`);
  }
  lines.push(`QUOTES (live or latest; each fact carries its time):\n${q.join("\n") || "none"}`);

  inputs.push({ kind: "calendar", id: `macro:${day}`, label: "Macro calendar, next two weeks", asOf: t0 });
  lines.push(`MACRO CALENDAR (next two weeks): ${cal.map((c: { date: string; time: string | null; title: string }) => `${c.date} ${c.time ?? ""} ${c.title}`).join("; ") || "nothing scheduled"}.`);

  const wide = stories.filter((s: { eventType: string; ticker: string | null }) => s.eventType === "macro" || !s.ticker).slice(0, 10);
  for (const s of wide) inputs.push(storyInput(s));
  lines.push(`MARKET-WIDE STORIES SINCE THE PRIOR CLOSE:\n${wide.map(storyLine).join("\n") || "none"}`);
  lines.push(`Stories after ${lastReadableBarDate(t0)} are not in the stored closes.`);

  return {
    t0,
    knownAt: knownAtOf(t0, facts.facts, inputs),
    user: lines.join("\n\n"),
    facts: facts.facts,
    inputs,
    sourceTexts: wide.map(storyText),
    docInputs: [],
    tickers: [],
    body: { day },
  };
}

export const macroHandler = phasedHandler("macro", {
  card: macroCard,
  phases: [
    { key: "collect", card: "collect", run: async (c) => (c.payload.macroMaterial ? { kind: "next" } : { kind: "next", payload: { macroMaterial: await macroMaterial(c.deps) } }) },
    writePhase({
      key: "view_write",
      card: "write",
      material: "macroMaterial",
      docKey: "viewId",
      kind: "macro_view",
      scope: "shared",
      agent: () => MACRO_AGENT,
      role: MACRO_ROLE,
      schema: MACRO_SCHEMA,
      toDraft: (a, m) => ({
        title: String(a.title ?? `Market view, ${m.body.day}`),
        summary: String(a.summary ?? ""),
        body: { ...m.body, text: [a.summary, a.overnight].filter(Boolean).join("\n\n"), stance: a.stance, overnight: a.overnight, tilts: a.tilts, risks: a.risks },
      }),
      mock: () => ({ stance: "neutral", title: "Mock market view", summary: "Mock.", overnight: "Mock.", tilts: [], risks: [], reasoning: "Mock." }),
    }),
    reviewPhase({ key: "view_review", card: "check", material: "macroMaterial", docKey: "viewId", rewrite: "view_write" }),
    { key: "finish", card: "check", run: async (c) => ({ kind: "done", resultDocId: (c.payload.viewId as string) ?? null }) },
  ],
});

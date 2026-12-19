/**
 * Data (spec section 4: code + Haiku): one stock's data pack, written once a
 * day and shared. Code gathers the material (sources.ts) and builds the
 * pack's body; Haiku writes the short summary and picks what matters, citing
 * facts; Compliance clears it. The research job runs the same phases before
 * the analyst's note (or reuses today's cleared pack).
 */

import { leadOf } from "../../fund/roster.ts";
import type { Db } from "../db.ts";
import { searchDocs } from "../docs.ts";
import { nyDay } from "../keys.ts";
import type { Job } from "../types.ts";
import type { OfficeDeps } from "./deps.ts";
import type { OfficeAgent } from "./model.ts";
import { knownAtOf, phasedHandler, reviewPhase, writePhase, type CardStep, type Material, type Phase } from "./pipeline.ts";
import { gatherTicker, storyCard } from "./sources.ts";

export const DATA_AGENT: OfficeAgent = (() => {
  const a = leadOf("data");
  return { id: a.id, name: a.name, title: "Head of Data", model: a.model, effort: "low", maxTokens: 4000 };
})();

const str = { type: "string" } as const;
export const DATA_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "highlights", "gaps", "reasoning"],
  properties: {
    summary: str,
    highlights: { type: "array", items: { type: "object", additionalProperties: false, required: ["story_id", "why"], properties: { story_id: str, why: str } } },
    gaps: { type: "array", items: str },
    reasoning: str,
  },
};

export const DATA_ROLE = `Code has gathered one stock's data pack: recent stories and SEC filings with Falcon's labels, price moves, the earnings calendar and recent quarters, options and short interest figures. Write a short summary (two to four sentences) of what is in it: what happened recently, how the stock has moved, what is coming up. Pick at most five stories or filings that matter most, each with a one-sentence reason. List the gaps exactly as code found them; do not invent new ones.`;

/** The ticker a job is about (its first). */
export function tickerOf(job: Pick<Job, "tickers">): string | null {
  return job.tickers[0] ?? null;
}

/** Today's cleared shared data pack on a ticker, if any. */
export async function todaysPack(db: Db, ticker: string, nowMs: number): Promise<string | null> {
  const found = await searchDocs(db, { viewer: { userId: null, system: true }, tickers: [ticker], kinds: ["data_pack"], day: nyDay(nowMs), limit: 1 });
  return found.find((d) => d.origin === "office")?.id ?? null;
}

/** The pack's material from a gather. */
export async function packMaterial(db: Db, deps: OfficeDeps, ticker: string, signal?: AbortSignal): Promise<Material> {
  const t0 = deps.now().toISOString();
  const g = await gatherTicker(db, deps, ticker, t0, signal);
  const user = [
    `STOCK: ${ticker}${g.sector ? `, ${g.sector}` : ""}${g.industry ? ` (${g.industry})` : ""}. Sector fund for comparison: ${g.etf}.`,
    g.business ? `WHAT THE COMPANY DOES (Yahoo Finance profile): ${g.business}` : null,
    ...g.lines,
    `GAPS FOUND BY CODE:\n${g.gaps.map((x) => `- ${x}`).join("\n") || "- none"}`,
    `Highlight story ids must be among the stories above.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    t0,
    knownAt: knownAtOf(t0, g.book.facts, g.inputs),
    user,
    facts: g.book.facts,
    inputs: g.inputs,
    sourceTexts: [...g.sourceTexts, g.business ?? ""],
    docInputs: [],
    tickers: [ticker],
    body: {
      ticker,
      sector: g.sector,
      industry: g.industry,
      sectorEtf: g.etf,
      lastBarDate: g.lastBarDate,
      nextEarnings: g.nextEarnings ? { date: g.nextEarnings.date, time: g.nextEarnings.time, status: g.nextEarnings.status } : null,
      // Under `sources`: headlines are the sources' own words, not office text (docs.ts docTexts skips this key).
      sources: g.stories.map(storyCard),
      gaps: g.gaps,
    },
  };
}

/** The pack's three phases (gather, write, review) on card step `card`; `after` is the phase that follows a reused pack. */
export function packPhases(card: string, opts: { after: string | null }): Phase[] {
  return [
    {
      key: "pack_gather",
      card,
      async run(c) {
        const ticker = tickerOf(c.job);
        if (!ticker) return { kind: "fail", error: "the job names no ticker", retryable: false };
        if (!c.payload.packId) {
          const today = await todaysPack(c.db, ticker, c.deps.now().getTime());
          if (today) return opts.after ? { kind: "next", to: opts.after, payload: { packId: today, packReused: true } } : { kind: "done", resultDocId: today };
        }
        if (c.payload.packMaterial || c.payload.packId) return { kind: "next" };
        return { kind: "next", payload: { packMaterial: await packMaterial(c.db, c.deps, ticker, c.signal) } };
      },
    },
    writePhase({
      key: "pack_write",
      card,
      material: "packMaterial",
      docKey: "packId",
      kind: "data_pack",
      scope: "shared",
      agent: () => DATA_AGENT,
      role: DATA_ROLE,
      schema: DATA_SCHEMA,
      toDraft: (a, m) => {
        const ids = new Set(((m.body.sources as { id: string }[]) ?? []).map((s) => s.id));
        const highlights = ((a.highlights as { story_id: string; why: string }[]) ?? []).filter((h) => ids.has(h.story_id)).slice(0, 5);
        return { title: `Data pack: ${m.tickers[0]}, ${nyDay(Date.parse(m.t0))}`, summary: String(a.summary ?? ""), body: { ...m.body, text: String(a.summary ?? ""), highlights, agentGaps: a.gaps ?? [] } };
      },
      mock: (m) => ({ summary: `The pack on ${m.tickers[0]} holds the recent stories, prices and calendar.`, highlights: [], gaps: [], reasoning: "Mock." }),
    }),
    reviewPhase({ key: "pack_review", card, material: "packMaterial", docKey: "packId", rewrite: "pack_write" }),
  ];
}

export const dataCard = (job: Job): CardStep[] => {
  const t = tickerOf(job) ?? "the stock";
  return [
    { key: "collect", label: `Collecting ${t}'s prices, news and filings` },
    { key: "summary", label: `Summarizing ${t}'s data` },
  ];
};

const [gather, write, review] = packPhases("collect", { after: null });

export const dataHandler = phasedHandler("data", {
  card: dataCard,
  phases: [gather!, { ...write!, card: "summary" }, { ...review!, card: "summary" }, { key: "finish", card: "summary", run: async (c) => ({ kind: "done", resultDocId: (c.payload.packId as string) ?? null }) }],
});

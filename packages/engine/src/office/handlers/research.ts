/**
 * Research (spec section 4, "Sektör analisti", Opus): one stock's research
 * note (event_note), shared with every member. Flow D: today's data pack
 * (reused, or gathered and written now), the sector analyst's note on fresh
 * material plus the pack, today's macro view and earlier research on the
 * stock, Compliance, then the Quant test queued as a follow-up (not charged
 * to the member).
 *
 * The analyst is the Falcon Fund's sector analyst for the stock's sector
 * (fund/roster.ts), on Opus as the spec says: estimate.ts prices one call at
 * about $0.23 with margin (RESEARCH_FIT), inside the member-started budget.
 * Effort is low and output capped so one call fits one runner step.
 *
 * Shared work from a member's request: the question steers the note as a
 * focus the analyst may not quote or mention (Compliance checks the text for
 * it); no holdings are read here.
 */

import { renderFacts } from "../../fund/facts.ts";
import { agentsOf, type AgentSpec } from "../../fund/roster.ts";
import { officeConfig } from "../budget.ts";
import type { Db } from "../db.ts";
import { renderDoc, searchDocs } from "../docs.ts";
import { nyDay } from "../keys.ts";
import { enqueueJob, plannedSteps } from "../queue.ts";
import type { Job } from "../types.ts";
import { packPhases, tickerOf } from "./data.ts";
import type { OfficeAgent } from "./model.ts";
import { knownAtOf, loadDoc, phasedHandler, reviewPhase, writePhase, type CardStep, type Material, type PhaseCtx } from "./pipeline.ts";
import { quantCard } from "./quant.ts";
import { gatherTicker, storyCard } from "./sources.ts";

/** The fund's sector analyst for a sector (Theo Marsh, who covered every sector on the fund's first day, for an unknown one). */
export function analystSpecFor(sector: string | null): AgentSpec {
  const all = agentsOf("research");
  return all.find((x) => sector && x.coverage?.includes(sector)) ?? all.find((x) => x.coverage?.includes("Industrials")) ?? all[0]!;
}

/** That analyst on the office's terms: Opus, low effort and a capped output so one call fits one runner step. */
export function analystFor(sector: string | null): OfficeAgent {
  const a = analystSpecFor(sector);
  return { id: a.id, name: a.name, title: a.title, model: a.model, effort: "low", maxTokens: 9000 };
}

const sectorOfMaterial = (c: PhaseCtx) => ((c.payload.noteMaterial as Material | undefined)?.body.sector as string | null | undefined) ?? null;

const str = { type: "string" } as const;
const strArr = { type: "array", items: str } as const;
export const NOTE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "what_happened", "why_it_matters", "read", "horizon_sessions", "trigger_story_id", "key_points", "risks", "what_would_change_it", "open_questions", "confidence", "sources", "reasoning"],
  properties: {
    title: str,
    summary: str,
    what_happened: str,
    why_it_matters: str,
    read: { type: "string", enum: ["positive", "negative", "mixed", "unclear"] },
    horizon_sessions: { type: "integer", enum: [1, 5, 10, 20] },
    trigger_story_id: str,
    key_points: strArr,
    risks: strArr,
    what_would_change_it: str,
    open_questions: strArr,
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    sources: strArr,
    reasoning: str,
  },
};

export function noteRole(agent: { coverage?: string[]; focus?: string } | null): string {
  const sector = agent?.coverage?.length ? ` You cover ${agent.coverage.join(" and ")}: ${agent.focus ?? "the companies in it"}.` : "";
  return `You write a research note on one stock for Falcon's members.${sector} Cover what happened recently (stories, filings, earnings, the price), why it matters for the business and the stock, your read of the evidence for the stock (positive, negative, mixed or unclear) over a horizon in trading sessions, the main risks, and what would change your view. Name the one story or filing that matters most as the trigger, by its id, or leave it empty when nothing stands out. Use earlier research as background and say where you differ. Falcon's own tests found that news at one company did not reliably move linked companies' prices with a delay, so do not build a read on supplier or customer ripples alone. Earlier documents from the Falcon Fund, a separate paper-money experiment, may call an idea long or short: those are that fund's paper positions; never present them as advice. Title: a plain headline without figures. Summary: two sentences. Key points: at most four. Keep the whole note short.`;
}

export const researchCard = (job: Pick<Job, "tickers">): CardStep[] => {
  const t = tickerOf(job) ?? "the stock";
  return [
    { key: "collect", label: `Collecting ${t}'s prices, news and filings` },
    { key: "write", label: `Writing the analyst note on ${t}` },
    { key: "check", label: "Checking the note's figures, sources and wording" },
    { key: "quant", label: "Queuing a test against similar past events" },
  ];
};

/** Earlier documents on the stock (office notes and tests, fund ideas and tests, last 10 days) and today's macro view, rendered. */
async function related(db: Db, ticker: string, nowMs: number): Promise<{ lines: string[]; ids: string[]; texts: string[]; asOf: { id: string; label: string; asOf: string }[] }> {
  const system = { userId: null, system: true };
  const from = new Date(nowMs - 10 * 86_400_000).toISOString();
  const [earlier, macro] = await Promise.all([
    searchDocs(db, { viewer: system, tickers: [ticker], kinds: ["event_note", "test_report"], from, limit: 6 }),
    searchDocs(db, { viewer: system, kinds: ["macro_view"], from: new Date(nowMs - 3 * 86_400_000).toISOString(), limit: 1 }),
  ]);
  const lines: string[] = [];
  const ids: string[] = [];
  const texts: string[] = [];
  const asOf: { id: string; label: string; asOf: string }[] = [];
  for (const s of [...macro, ...earlier]) {
    let summary = s.summary;
    if (/\{F\d+\}/.test(summary)) {
      const d = await loadDoc(db, s.id);
      summary = d ? renderDoc(d).summary : renderFacts(summary, []).text;
    }
    const who = s.origin === "fund" ? "Falcon Fund (paper experiment)" : "Falcon office";
    lines.push(`[${s.id}] ${s.kind} by ${who}, ${s.createdAt}: ${s.title}\n  ${summary}`);
    ids.push(s.id);
    texts.push(`${s.title}\n${summary}`);
    asOf.push({ id: s.id, label: s.title.slice(0, 120), asOf: s.knownAt < s.createdAt ? s.knownAt : s.createdAt });
  }
  return { lines, ids, texts, asOf };
}

/** A member's question as the analyst's focus: no figures, short. Pure. */
export function focusOf(question: string | null): string | null {
  const q = (question ?? "").replace(/\d[\d.,%$]*/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  return q.length >= 3 ? q : null;
}

async function noteMaterial(c: PhaseCtx, ticker: string): Promise<{ material: Material; sector: string | null }> {
  const t0 = c.deps.now().toISOString();
  const g = await gatherTicker(c.db, c.deps, ticker, t0, c.signal);
  const packId = c.payload.packId as string | undefined;
  const pack = packId ? await loadDoc(c.db, packId) : null;
  const rel = await related(c.db, ticker, Date.parse(t0));
  const focus = focusOf(c.job.question);
  const inputs = [...g.inputs];
  const docInputs: string[] = [];
  if (pack && pack.status === "cleared") {
    docInputs.push(pack.id);
    inputs.push({ kind: "doc", id: pack.id, label: pack.title, asOf: pack.createdAt });
  }
  for (const r of rel.asOf) {
    docInputs.push(r.id);
    inputs.push({ kind: "doc", id: r.id, label: r.label, asOf: r.asOf });
  }
  const packText = pack ? renderDoc(pack).summary : null;
  const user = [
    `STOCK: ${ticker}${g.sector ? `, ${g.sector}` : ""}${g.industry ? ` (${g.industry})` : ""}. Sector fund for comparison: ${g.etf}.`,
    g.business ? `WHAT THE COMPANY DOES (Yahoo Finance profile): ${g.business}` : null,
    ...g.lines,
    pack ? `TODAY'S DATA PACK [${pack.id}]: ${packText}` : null,
    `EARLIER RESEARCH AND TODAY'S MARKET VIEW:\n${rel.lines.join("\n") || "none"}`,
    `GAPS FOUND BY CODE:\n${g.gaps.map((x) => `- ${x}`).join("\n") || "- none"}`,
    focus ? `A MEMBER'S FOCUS (shape the note around it where the evidence allows; never quote, restate or mention it, and never mention any member): ${focus}` : null,
    `The trigger must be one of the story ids above, or empty. Sources: story, filing or document ids from above only.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    sector: g.sector,
    material: {
      t0,
      knownAt: knownAtOf(t0, g.book.facts, inputs),
      user,
      facts: g.book.facts,
      inputs,
      sourceTexts: [...g.sourceTexts, g.business ?? "", packText ?? "", ...rel.texts],
      docInputs,
      tickers: [ticker],
      body: { ticker, sector: g.sector, industry: g.industry, sectorEtf: g.etf, lastBarDate: g.lastBarDate, storyCards: g.stories.map(storyCard), relatedIds: rel.ids },
    },
  };
}

const [packGather, packWrite, packReview] = packPhases("collect", { after: "note_gather" });

export const researchHandler = phasedHandler("research", {
  card: researchCard,
  phases: [
    packGather!,
    packWrite!,
    packReview!,
    {
      key: "note_gather",
      card: "write",
      async run(c) {
        const ticker = tickerOf(c.job);
        if (!ticker) return { kind: "fail", error: "the job names no ticker", retryable: false };
        if (c.payload.noteMaterial) return { kind: "next" };
        const { material } = await noteMaterial(c, ticker);
        return { kind: "next", payload: { noteMaterial: material } };
      },
    },
    writePhase({
      key: "note_write",
      card: "write",
      material: "noteMaterial",
      docKey: "noteId",
      kind: "event_note",
      scope: "shared",
      agent: (c) => analystFor(sectorOfMaterial(c)),
      role: (c) => noteRole(analystSpecFor(sectorOfMaterial(c))),
      schema: NOTE_SCHEMA,
      toDraft: (a, m) => {
        const cards = (m.body.storyCards as ReturnType<typeof storyCard>[]) ?? [];
        const byId = new Map(cards.map((s) => [s.id, s]));
        const known = new Set([...byId.keys(), ...m.docInputs]);
        const trig = byId.get(String(a.trigger_story_id ?? "")) ?? null;
        const cited = [...new Set(((a.sources as string[]) ?? []).filter((id) => known.has(id)))];
        if (trig && !cited.includes(trig.id)) cited.unshift(trig.id);
        const { storyCards: _cards, relatedIds: _rel, ...base } = m.body;
        void _cards;
        void _rel;
        return {
          title: String(a.title ?? `Research note: ${m.tickers[0]}`),
          summary: String(a.summary ?? ""),
          body: {
            ...base,
            text: [a.what_happened, a.why_it_matters].filter(Boolean).join("\n\n"),
            whatHappened: a.what_happened,
            whyItMatters: a.why_it_matters,
            read: a.read,
            horizonSessions: a.horizon_sessions,
            keyPoints: a.key_points,
            risks: a.risks,
            whatWouldChangeIt: a.what_would_change_it,
            openQuestions: a.open_questions,
            confidence: a.confidence,
            triggerStoryId: trig?.id ?? null,
            eventType: trig?.eventType ?? null,
            impact: trig?.impact ?? null,
            labelDirection: trig?.label ?? null,
            // Headlines are the sources' own words (docs.ts docTexts skips `sources`).
            sources: cited.map((id) => byId.get(id) ?? { id, kind: "doc" }),
          },
        };
      },
      mock: (m) => ({
        title: `Mock note on ${m.tickers[0]}`,
        summary: "A mock note.",
        what_happened: "Mock.",
        why_it_matters: "Mock.",
        read: "unclear",
        horizon_sessions: 5,
        trigger_story_id: "",
        key_points: [],
        risks: [],
        what_would_change_it: "Mock.",
        open_questions: [],
        confidence: "low",
        sources: [],
        reasoning: "Mock.",
      }),
    }),
    reviewPhase({ key: "note_review", card: "check", material: "noteMaterial", docKey: "noteId", rewrite: "note_write" }),
    {
      key: "quant_queue",
      card: "quant",
      async run(c) {
        // Flow D: the Quant test follows the note (keyed on the note, so a re-run finds the same job; not charged to the member).
        const noteId = c.payload.noteId as string;
        const ticker = tickerOf(c.job)!;
        await enqueueJob(
          c.db,
          { queue: "quant", source: c.job.source, layer: c.job.layer, userId: c.job.userId, tickers: [ticker], eventRef: noteId, parentJobId: c.job.id, day: nyDay(c.deps.now().getTime()), steps: plannedSteps(quantCard({ tickers: [ticker] })) },
          { config: officeConfig(process.env) },
        );
        return { kind: "done", resultDocId: noteId };
      },
    },
  ],
});

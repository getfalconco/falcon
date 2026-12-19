/**
 * Quant (spec section 4: Sonnet over tests run in code): queued after a
 * research note (flow D) or on request with a note's id as the job's
 * eventRef. Code runs the Falcon Fund's tests (fund/quant.ts testIdea:
 * earnings reactions in the sector, past stories of the same kind, the
 * stock's own large moves; Wilson and bootstrap intervals, the base rate)
 * on stored data known before the run; Sonnet explains what they show and
 * gives a verdict; Compliance clears the test_report.
 *
 * The note's read (positive, negative) sets the side tested: did the stock
 * beat its sector fund (or trail it) after similar events. A mixed or
 * unclear read is tested on the side of the trigger story's label, else up.
 */

import { lastReadableBarDate } from "../../fund/data.ts";
import { testFacts, verdictByCode } from "../../fund/desk-morning.ts";
import { FactBook } from "../../fund/facts.ts";
import { leadOf } from "../../fund/roster.ts";
import { etfOfTicker } from "../../fund/sectors.ts";
import { testIdea, type Horizon, type IdeaForTest, type TestResult } from "../../fund/quant.ts";
import type { Impact } from "../../fund/data.ts";
import { renderDoc } from "../docs.ts";
import type { Job, OfficeDoc } from "../types.ts";
import type { OfficeAgent } from "./model.ts";
import { knownAtOf, loadDoc, phasedHandler, reviewPhase, writePhase, type CardStep, type Material } from "./pipeline.ts";

export const QUANT_AGENT: OfficeAgent = (() => {
  const a = leadOf("quant");
  return { id: a.id, name: a.name, title: a.title, model: a.model, effort: "low", maxTokens: 6000 };
})();

export const quantCard = (job: Pick<Job, "tickers">): CardStep[] => {
  const t = job.tickers[0] ?? "the stock";
  return [
    { key: "test", label: `Testing ${t} against similar past events` },
    { key: "write", label: "Writing the test report" },
    { key: "check", label: "Checking the report's figures and wording" },
  ];
};

const str = { type: "string" } as const;
export const QUANT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "verdict", "what_the_tests_show", "limits", "reasoning"],
  properties: {
    title: str,
    summary: str,
    verdict: { type: "string", enum: ["supports", "mixed", "contradicts", "insufficient"] },
    what_the_tests_show: str,
    limits: str,
    reasoning: str,
  },
};

export const QUANT_ROLE = `Code has tested a research note's read on stored data: similar past situations, how often the stock moved the read's way against its sector fund, a Wilson interval (the likely range for the true share), a p-value against a coin flip, the mean move with a bootstrap interval, and the base rate without the condition. You explain those results; you never compute or estimate a figure. Give a verdict: supports (an interval sits above both one half and the base rate on enough events), mixed, contradicts (the history points the other way), or insufficient (too few events, or no test applies). Say in plain words what the tests do and do not show, and their limits (past events are not a forecast). Title: a plain headline without figures. Summary: two sentences.`;

/** The side and test inputs for a note. Pure. */
export function ideaOfNote(note: Pick<OfficeDoc, "id" | "tickers" | "body">): IdeaForTest | null {
  const b = note.body as { ticker?: string; read?: string; horizonSessions?: number; eventType?: string | null; impact?: string | null; labelDirection?: string | null; sectorEtf?: string };
  const ticker = b.ticker ?? note.tickers[0];
  if (!ticker) return null;
  const label = b.labelDirection ?? null;
  const direction = b.read === "positive" ? "long" : b.read === "negative" ? "short" : label === "negative" ? "short" : "long";
  const horizon = ([1, 5, 10, 20] as const).includes(b.horizonSessions as Horizon) ? (b.horizonSessions as Horizon) : 5;
  const impact = (["high", "mid", "low", "none"] as const).includes(b.impact as Impact) ? (b.impact as Impact) : "mid";
  return { ideaId: note.id, ticker, direction, horizon, eventType: b.eventType || "other", impact, labelDirection: label, sectorEtf: b.sectorEtf || etfOfTicker(ticker) };
}

/** A test as the report's body keeps it: numbers and dates only (the condition's words, with their figures, are in the facts and the agent's text). Pure. */
export function testRecord(t: TestResult) {
  return { test: t.test, status: t.status, horizonSessions: t.horizonSessions, n: t.n, hits: t.hits, hitRate: t.hitRate, wilsonLo: t.wilsonLo, wilsonHi: t.wilsonHi, pValue: t.pValue, meanSigned: t.meanSigned, meanLo: t.meanLo, meanHi: t.meanHi, baseRate: t.baseRate, baseN: t.baseN, firstDate: t.firstDate, lastDate: t.lastDate };
}

export const quantHandler = phasedHandler("quant", {
  card: quantCard,
  phases: [
    {
      key: "test",
      card: "test",
      async run(c) {
        if (c.payload.testMaterial) return { kind: "next" };
        const noteId = (c.payload.noteId as string | undefined) ?? c.job.eventRef;
        if (!noteId) return { kind: "fail", error: "a quant job needs the research note's id (eventRef)", retryable: false };
        const note = await loadDoc(c.db, noteId);
        if (!note || note.kind !== "event_note") return { kind: "fail", error: `no research note ${noteId}`, retryable: false };
        if (note.status !== "cleared") return { kind: "fail", error: `research note ${noteId} is ${note.status}`, retryable: false };
        const idea = ideaOfNote(note);
        if (!idea) return { kind: "fail", error: "the note names no ticker", retryable: false };
        const t0 = c.deps.now().toISOString();
        const { tests, inputs } = await testIdea(idea, c.deps.data(), t0, lastReadableBarDate(t0));
        const book = new FactBook();
        const lines = tests.map((t) => `- ${testFacts(book, idea.ticker, t, t0)}`);
        const shown = renderDoc(note);
        const side = idea.direction === "long" ? `rose more than ${idea.sectorEtf}` : `fell more than ${idea.sectorEtf}`;
        const user = [
          `THE NOTE [${note.id}]: ${shown.title}\n  ${shown.summary}\n  Read: ${String(note.body.read ?? "unclear")}, horizon ${idea.horizon} sessions, catalyst ${idea.eventType} (${idea.impact} impact).`,
          `WHAT WAS TESTED: how often ${idea.ticker} ${side} (its sector fund) after situations like this one. Outcomes are moves against the sector fund.`,
          `TESTS RUN BY CODE on stored data available before ${t0}:\n${lines.join("\n")}`,
          `Code's own reading of the tests: ${verdictByCode(tests)}.`,
        ].join("\n\n");
        const allInputs = [{ kind: "doc" as const, id: note.id, label: note.title.slice(0, 120), asOf: note.createdAt }, ...inputs];
        const material: Material = {
          t0,
          knownAt: knownAtOf(t0, book.facts, allInputs),
          user,
          facts: book.facts,
          inputs: allInputs,
          sourceTexts: [`${shown.title}\n${shown.summary}`],
          docInputs: [note.id],
          tickers: [idea.ticker],
          body: { noteId: note.id, ticker: idea.ticker, testedSide: idea.direction === "long" ? "up" : "down", horizonSessions: idea.horizon, sectorEtf: idea.sectorEtf, eventType: idea.eventType, tests: tests.map(testRecord), codeVerdict: verdictByCode(tests) },
        };
        return { kind: "next", payload: { noteId: note.id, testMaterial: material } };
      },
    },
    writePhase({
      key: "report_write",
      card: "write",
      material: "testMaterial",
      docKey: "reportId",
      kind: "test_report",
      scope: "shared",
      agent: () => QUANT_AGENT,
      role: QUANT_ROLE,
      schema: QUANT_SCHEMA,
      toDraft: (a, m) => ({
        title: String(a.title ?? `Test of the ${m.tickers[0]} note`),
        summary: String(a.summary ?? ""),
        body: { ...m.body, text: [a.what_the_tests_show, a.limits].filter(Boolean).join("\n\n"), whatTheTestsShow: a.what_the_tests_show, limits: a.limits, verdict: a.verdict },
      }),
      mock: (m) => ({ title: `Mock test of ${m.tickers[0]}`, summary: "A mock test report.", verdict: m.body.codeVerdict ?? "insufficient", what_the_tests_show: "Mock.", limits: "Mock.", reasoning: "Mock." }),
    }),
    reviewPhase({ key: "report_review", card: "check", material: "testMaterial", docKey: "reportId", rewrite: "report_write" }),
    { key: "finish", card: "check", run: async (c) => ({ kind: "done", resultDocId: (c.payload.reportId as string) ?? null }) },
  ],
});

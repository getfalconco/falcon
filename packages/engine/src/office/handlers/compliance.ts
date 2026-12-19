/**
 * The Compliance agent (spec section 4: code + Sonnet). Every document
 * passes code first (docs.ts codeReview: look-ahead, figures without a fact,
 * unknown facts, member data in shared bodies, the Twin's label), then the
 * code checks here (advice wording, a member's question copied into a
 * shared document). A code halt blocks the document without a model call.
 * Otherwise Sonnet reads the rendered text for wording: advice, certainty,
 * member data, claims the facts do not carry. It may block more, never fewer
 * (finalVerdict). Nothing reaches a member unless it is cleared.
 */

import { factLines } from "../../fund/facts.ts";
import { leadOf } from "../../fund/roster.ts";
import type { ComplianceIssue } from "../../fund/types.ts";
import type { Db } from "../db.ts";
import { docTexts, renderDoc, type ComplianceHook, type ComplianceVerdict } from "../docs.ts";
import { normalizeQuestion } from "../keys.ts";
import type { Layer, OfficeDoc, RunTrigger } from "../types.ts";
import { askOffice, officeSystem, type OfficeAgent, type OfficeModel } from "./model.ts";

/* ------------------------------------------------------------------ code checks */

/** Wording that tells a reader what to do with their money (halt). Reporting what others said (an analyst's rating or target) is left to the Sonnet pass. */
export const ADVICE_PATTERNS: readonly RegExp[] = [
  /\byou (?:should|must|might want to|may want to|could|need to|ought to) (?:consider )?(?:buy|sell|hold|add|trim|exit|short|reduce|increase|accumulate|take profits?|load up|dump|rebalance)\w*/i,
  /\b(?:we|i|falcon|the office) (?:recommends?|suggests?|advises?|would (?:buy|sell))\b/i,
  /\b(?:buy|sell) (?:signal|now)\b/i,
  /\bconsider (?:buying|selling|trimming|adding|exiting|shorting|reducing|increasing)\b/i,
  /\b(?:good|great|right|ideal) (?:time|moment|entry point|entry) to (?:buy|sell|add|trim)\b/i,
  /\b(?:a|an) (?:buying|selling) opportunity\b/i,
];

/** Advice wording in a document's texts. Pure. */
export function adviceIssues(texts: readonly string[], subject: string): ComplianceIssue[] {
  const all = texts.join("\n");
  const hits = ADVICE_PATTERNS.flatMap((re) => {
    const m = re.exec(all);
    return m ? [m[0]] : [];
  });
  return hits.length ? [{ rule: "copy", severity: "halt", subject, detail: `advice wording: ${[...new Set(hits)].slice(0, 4).map((h) => `"${h}"`).join(", ")}` }] : [];
}

/** Words of `question` that appear in order, `run` or more at a time, in the texts: a member's question copied into a shared document. Pure. */
export function questionLeak(texts: readonly string[], question: string | null | undefined, run = 5): string | null {
  const q = normalizeQuestion(question).split(" ").filter(Boolean);
  if (q.length < run) return null;
  const hay = ` ${normalizeQuestion(texts.join(" "))} `;
  for (let i = 0; i + run <= q.length; i++) {
    const phrase = q.slice(i, i + run).join(" ");
    if (hay.includes(` ${phrase} `)) return phrase;
  }
  return null;
}

/** The code checks this agent adds to docs.ts codeReview. Pure. */
export function officeCodeIssues(doc: Pick<OfficeDoc, "id" | "scope" | "title" | "summary" | "body">, question: string | null): ComplianceIssue[] {
  const texts = docTexts(doc);
  const out = adviceIssues(texts, doc.id);
  if (doc.scope === "shared" && question) {
    const leak = questionLeak(texts, question);
    if (leak) out.push({ rule: "data", severity: "halt", subject: doc.id, detail: `a shared document repeats the member's question ("${leak}")` });
  }
  return out;
}

/**
 * Compliance by code alone, with the office's own checks (advice wording, a
 * member's question in a shared document) on top of docs.ts codeReview: the
 * hook for the cheap per-member documents (morning note, alert line, thesis
 * check). Those are one Haiku call each (a few tenths of a cent) and only
 * their member reads them; a Sonnet review would cost about ten times the
 * document. Their writers already check the model's text (notes.ts
 * memberTextProblems: advice words, figures only from facts or the member's
 * own words) and fall back to code's template, and this hook blocks any
 * advice phrase that still gets through. Pure apart from the promise.
 */
export function officeCodeCompliance(question: string | null = null): ComplianceHook {
  return async (doc, codeIssues) => {
    const mine = officeCodeIssues(doc, question);
    const halts = [...codeIssues, ...mine].filter((i) => i.severity === "halt");
    if (halts.length) return { status: "blocked", reviewer: "code", issues: mine, reason: halts.map((h) => h.detail).join("; ").slice(0, 400) };
    return { status: "cleared", reviewer: "code", issues: mine };
  };
}

/* ------------------------------------------------------------------ the Sonnet pass */

export const COMPLIANCE_AGENT: OfficeAgent = (() => {
  const a = leadOf("compliance");
  return { id: a.id, name: a.name, title: "Compliance", model: a.model, effort: "low", maxTokens: 4000 };
})();

const str = { type: "string" } as const;
export const COMPLIANCE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "findings", "reason"],
  properties: {
    verdict: { type: "string", enum: ["clear", "block"] },
    findings: { type: "array", items: { type: "object", additionalProperties: false, required: ["severity", "text"], properties: { severity: { type: "string", enum: ["info", "warning", "breach"] }, text: str } } },
    reason: str,
  },
} as const;

const ROLE = `You review one document before Falcon's members can read it. Code has already checked every figure against the FACTS (figures render from facts), the times of the data (no look-ahead) and member data in shared documents; its findings are listed. Your job is the wording and the claims.

Block the document (verdict "block") when any of these is true:
- It tells a reader to buy, sell, hold, add, trim, exit or size a position, or says what anyone should do with their money, directly or through hints ("an attractive entry", "worth owning", "time to take profits").
- It presents a view as certain, promises a return, or predicts a specific price.
- A shared document mentions a particular member, anyone's holdings, costs or plans, or a question someone asked.
- It states as fact something the FACTS, the sources listed and the document's own inputs do not support, or misreads what a test shows.
- A Twin trade document does not make clear the trade is on paper and not advice.

Analysis is allowed and expected: whether news is positive or negative for a company, what could happen, risks, and what evidence would change the view. A member's own risk brief may describe their portfolio's concentration and exposures plainly. Style slips are "info" findings, not a block. Keep the reason to one or two sentences; findings short.`;

export type ComplianceRunContext = {
  db: Db;
  model: OfficeModel;
  layer: Layer;
  trigger: RunTrigger;
  jobId: string | null;
  userId: string | null;
  /** The question a member-started job carries (checked against shared documents; never sent to the model). */
  question: string | null;
  /** The stories and filings the writer was given (to check claims against). */
  sources?: readonly string[];
  signal?: AbortSignal;
  /** Overrides for one caller (Falcon Duo's settings, agents.compliance): the model, effort and output ceiling, the role text, and instructions appended to the material. The rest of the office keeps COMPLIANCE_AGENT and ROLE. */
  agent?: Partial<Pick<OfficeAgent, "model" | "effort" | "maxTokens">>;
  role?: string;
  extraInstructions?: string;
};

/** The Sonnet compliance hook for one document, and what its call cost. */
export function officeCompliance(c: ComplianceRunContext): { hook: ComplianceHook; costUsd: () => number } {
  let cost = 0;
  const agent: OfficeAgent = c.agent ? { ...COMPLIANCE_AGENT, ...c.agent } : COMPLIANCE_AGENT;
  const role = c.role ?? ROLE;
  const extra = c.extraInstructions?.trim() ? `\n\nADDITIONAL INSTRUCTIONS:\n${c.extraInstructions.trim()}` : "";
  const hook: ComplianceHook = async (doc, codeIssues) => {
    const mine = officeCodeIssues(doc, c.question);
    const issues = [...codeIssues, ...mine];
    const halts = issues.filter((i) => i.severity === "halt");
    if (halts.length) return { status: "blocked", reviewer: "code", issues: mine, reason: halts.map((h) => h.detail).join("; ").slice(0, 400) };
    const shown = renderDoc(doc);
    const material = [
      `DOCUMENT ${doc.id}: ${doc.kind}, ${doc.scope === "shared" ? "shared with every member" : "one member's own"}, tickers ${doc.tickers.join(", ") || "none"}, written by ${doc.agent}.`,
      `TEXT AS THE MEMBER READS IT:\n${docTexts(shown).join("\n\n").slice(0, 12_000)}`,
      `FACTS BEHIND THE FIGURES:\n${factLines(doc.facts).slice(0, 8_000) || "(none)"}`,
      `SOURCES THE WRITER WAS GIVEN (stories and filings):\n${(c.sources ?? []).join("\n\n").slice(0, 10_000) || "(none)"}`,
      `INPUT DOCUMENTS: ${doc.inputs.join(", ") || "none"}`,
      `CODE FINDINGS:\n${issues.map((i) => `- ${i.severity} ${i.rule}: ${i.detail}`).join("\n") || "- none"}`,
    ].join("\n\n") + extra;
    const out = await askOffice(c.db, c.model, {
      agent,
      layer: c.layer,
      trigger: c.trigger,
      triggerRef: doc.id,
      userId: c.layer === "company" ? null : c.userId,
      jobId: c.jobId,
      tickers: doc.tickers,
      inputs: [{ kind: "doc", id: doc.id, label: doc.title.slice(0, 120), asOf: doc.createdAt }],
      startedAt: new Date().toISOString(),
      system: officeSystem(agent, role, doc.scope === "shared" ? "shared" : "member"),
      user: material,
      schema: COMPLIANCE_SCHEMA as unknown as Record<string, unknown>,
      facts: doc.facts,
      sourceTexts: [...docTexts(shown), ...(c.sources ?? [])],
      mock: () => ({ verdict: "clear", findings: [], reason: "Mock review." }),
      signal: c.signal,
    });
    cost += out.usage.costUsd;
    const a = out.json as { verdict?: string; findings?: { severity: string; text: string }[]; reason?: string };
    if (a.verdict !== "clear" && a.verdict !== "block") throw new Error("compliance answer has no verdict");
    const found: ComplianceIssue[] = (a.findings ?? []).map((f) => ({ rule: "copy", severity: f.severity === "breach" ? "halt" : "flag", subject: doc.id, detail: `${f.severity}: ${f.text}`.slice(0, 300) }));
    const v: ComplianceVerdict =
      a.verdict === "block"
        ? { status: "blocked", reviewer: "sonnet", issues: [...mine, ...found], reason: (a.reason || "blocked by the compliance review").slice(0, 400) }
        : { status: "cleared", reviewer: "sonnet", issues: [...mine, ...found.map((f) => ({ ...f, severity: "flag" as const }))] };
    return v;
  };
  return { hook, costUsd: () => cost };
}

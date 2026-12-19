/**
 * Theses (spec 7E and the thesis watcher of section 4).
 *
 * 1. The thesis talk: the member answers "why do you hold it" (Meet Falcon's
 *    question, or later in the feed). One small Haiku call turns the answer
 *    into a one-sentence thesis and the condition Falcon will watch ("if data
 *    center revenue falls two quarters in a row"); code checks both (copy,
 *    advice, and every figure must be in the member's own words) and builds
 *    the one-sentence confirmation. Only after the member says yes does the
 *    rule go to user_theses and watch_rules (saveThesis + saveWatchRule, the
 *    calls Falcon AI's thesis_save makes too).
 *
 * 2. The thesis watcher (queue "thesis"): when a cleared shared document
 *    (an event note) lands on a ticker a member has a thesis on, Haiku
 *    compares it with the thesis and its rules, a thesis_check document (the
 *    member's own) records the verdict, recordThesisCheck and recordRuleCheck
 *    keep the state, and a rule that triggered queues an alert (alert.ts).
 */

import type { Fact } from "../../fund/types.ts";
import { MODEL_HAIKU } from "../../fund/roster.ts";
import { officeConfig, type OfficeConfig } from "../budget.ts";
import type { Db } from "../db.ts";
import { readDoc, reviewDoc, writeDraft } from "../docs.ts";
import { officeCodeCompliance } from "./compliance.ts";
import { cleanTickers } from "../keys.ts";
import { enqueueJob, type JobHandler } from "../queue.ts";
import { listTheses, listWatchRules, recordRuleCheck, recordThesisCheck, saveThesis, saveWatchRule, type ThesisInput } from "../theses.ts";
import type { OfficeDoc, Thesis, ThesisCheckState, ThesisSource, WatchRule } from "../types.ts";
import { officeDeps } from "./deps.ts";
import { askOffice, officeSystem, type OfficeAgent } from "./model.ts";
import { digitsIn, memberTextProblems, type NoteLang } from "./notes.ts";

export const THESIS_AGENT: OfficeAgent = { id: "thesis_watcher", name: "the thesis watcher", title: "who keeps track of why a member holds each stock", model: MODEL_HAIKU, effort: "low", maxTokens: 2000 };

/* ------------------------------------------------------------------ the thesis talk */

export const MAX_ANSWER_CHARS = 2000;
const MAX_THESIS = 280;
const MAX_CONDITION = 200;

export type ThesisProposal = {
  ticker: string;
  /** The member's reason, one sentence, in their words. */
  thesis: string;
  /** What Falcon watches, starting "if" ("if data center revenue falls two quarters in a row"); null when nothing usable came out. */
  condition: string | null;
  /** Where the condition came from: the member named it, or it is the thesis no longer holding. */
  from: "member" | "thesis" | null;
  /** The confirmation Falcon posts: "I'll watch this: if ..., I'll tell you. Right?" */
  confirm: string;
  /** How it was written: the model (checked), or code's fallback (the answer kept as it is). */
  written: "model" | "code";
};

/** The confirmation sentence, or the follow-up question when there is no condition. Pure. */
export function confirmLine(p: Pick<ThesisProposal, "ticker" | "condition">, lang: NoteLang = "en"): string {
  if (!p.condition) return lang === "tr" ? `${p.ticker} için nedenini kaydettim. Ne olursa satarsın? Söylersen onu izlerim.` : `I saved your reason for ${p.ticker}. What would make you sell it? Tell me and I'll watch for that.`;
  const c = p.condition.replace(/[.\s]+$/, "");
  return lang === "tr" ? `Şunu izleyeceğim: ${c}, sana haber vereceğim. Doğru mu?` : `I'll watch this: ${c}, I'll tell you. Right?`;
}

/** The line Falcon replies once the member confirms. Pure. */
export function savedLine(p: Pick<ThesisProposal, "ticker" | "condition">, lang: NoteLang = "en"): string {
  if (lang === "tr") return p.condition ? `Kaydettim. ${p.ticker} için artık bunu izliyorum.` : `${p.ticker} için nedenini kaydettim.`;
  return p.condition ? `Saved. I'm watching this for ${p.ticker} from now on.` : `Saved your reason for ${p.ticker}.`;
}

/** What is wrong with a proposal the model wrote, against the member's own answer. Pure. */
export function proposalProblems(p: { thesis?: unknown; condition?: unknown }, answer: string, lang: NoteLang = "en"): string[] {
  const out: string[] = [];
  const thesis = typeof p.thesis === "string" ? p.thesis.trim() : "";
  const condition = typeof p.condition === "string" ? p.condition.trim() : "";
  if (!thesis) out.push("no thesis");
  if (thesis.length > MAX_THESIS) out.push("thesis too long");
  if (condition.length > MAX_CONDITION) out.push("condition too long");
  if (condition && !(lang === "tr" ? /^(eğer|şayet)\b/i.test(condition) || /(ırsa|irse|ursa|ürse|arsa|erse)\b/i.test(condition) : /^if\b/i.test(condition))) out.push('condition does not start with "if"');
  // Numbers in a rule come from the member's words or code, never from the model.
  for (const [name, text] of [["thesis", thesis], ["condition", condition]] as const) {
    for (const x of memberTextProblems(text || "x", { ownWords: answer, lang, allowAdvice: name === "condition" })) out.push(`${name}: ${x}`);
  }
  if (/\b(I|we|Falcon)\b/.test(condition)) out.push("condition speaks as Falcon");
  return out;
}

const THESIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["thesis", "condition", "from"],
  properties: {
    thesis: { type: "string", description: "The member's reason for holding the stock, one plain sentence in their own words, from their point of view (\"Rare earth demand from defense keeps growing\")." },
    condition: { type: "string", description: 'What would show the reason no longer holds, starting with "if" and written as a condition about the company or the world, for example "if data center revenue falls two quarters in a row". Use the member\'s own sell trigger when they gave one. Empty string when nothing sensible can be watched.' },
    from: { type: "string", enum: ["member", "thesis", "none"] },
  },
} as const;

const THESIS_ROLE = `A member told Falcon why they hold a stock. Turn their answer into two things Falcon will keep: their thesis (one sentence, their words, no new claims) and the one condition Falcon will watch for them. If they said what would make them sell, the condition is that, reworded as "if ...". If they did not, the condition is the plainest sign that their reason stopped being true. Keep any number exactly as they wrote it; never add a number, date or threshold they did not give. The condition describes an event, never an action: do not say "sell", "buy" or what they should do.`;

/**
 * The proposal for a member's answer: one Haiku call (logged as an office
 * run, layer user; the dev preview's without a member), checked in code; code's fallback (the answer as the
 * thesis, no condition) when the model is unavailable or its answer fails
 * the checks twice.
 */
export async function proposeThesis(db: Db, x: { userId: string | null; ticker: string; answer: string; lang?: NoteLang; jobId?: string | null; signal?: AbortSignal }): Promise<{ proposal: ThesisProposal; costUsd: number; problems: string[] }> {
  const lang = x.lang ?? "en";
  const ticker = x.ticker.trim().toUpperCase();
  const answer = x.answer.trim().slice(0, MAX_ANSWER_CHARS);
  const fallback = (): ThesisProposal => {
    const thesis = answer.replace(/\s+/g, " ").slice(0, MAX_THESIS);
    return { ticker, thesis, condition: null, from: null, confirm: confirmLine({ ticker, condition: null }, lang), written: "code" };
  };
  const startedAt = new Date().toISOString();
  let costUsd = 0;
  let problems: string[] = [];
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const out = await askOffice(db, officeDeps().model, {
        agent: THESIS_AGENT,
        // The dev preview has no member: its run is kept without one.
        layer: x.userId ? "user" : "face",
        trigger: "user",
        userId: x.userId,
        jobId: x.jobId ?? null,
        tickers: [ticker],
        inputs: [{ kind: "doc", id: `member_answer:${ticker}`, label: "the member's answer", asOf: startedAt }],
        startedAt,
        system: officeSystem(THESIS_AGENT, THESIS_ROLE, "member"),
        user: `Stock: ${ticker}\nLanguage to write in: ${lang === "tr" ? "Turkish" : "English"}\n\nThe member's answer:\n"""\n${answer}\n"""${feedback}`,
        schema: THESIS_SCHEMA as unknown as Record<string, unknown>,
        facts: [],
        // The member's own figures may be repeated: their answer is the source.
        sourceTexts: [answer],
        mock: () => ({ thesis: answer.slice(0, MAX_THESIS), condition: "", from: "none" }),
        signal: x.signal,
      });
      costUsd += out.usage.costUsd;
      const j = (out.json ?? {}) as { thesis?: unknown; condition?: unknown; from?: unknown };
      problems = proposalProblems(j, answer, lang);
      if (!problems.length) {
        const thesis = String(j.thesis).trim().replace(/\s+/g, " ");
        const condition = String(j.condition ?? "").trim().replace(/[.\s]+$/, "") || null;
        const from = condition ? (j.from === "member" ? "member" : "thesis") : null;
        return { proposal: { ticker, thesis, condition, from, confirm: confirmLine({ ticker, condition }, lang), written: "model" }, costUsd, problems: [] };
      }
      feedback = `\n\nYour last answer broke these rules, fix them: ${problems.join("; ")}`;
    } catch (err) {
      problems = [err instanceof Error ? err.message.slice(0, 200) : "model call failed"];
      break;
    }
  }
  return { proposal: fallback(), costUsd, problems };
}

/** The proposal as a feed reply's data (what the confirm step reads back). Pure. */
export function proposalData(p: ThesisProposal, answerItemId: string | null): Record<string, unknown> {
  return { thesisProposal: { ticker: p.ticker, thesis: p.thesis, condition: p.condition, from: p.from, written: p.written, answerItemId } };
}

/** A proposal from a feed reply's data, or null. Pure. */
export function proposalFromData(data: unknown, lang: NoteLang = "en"): (ThesisProposal & { answerItemId: string | null }) | null {
  const t = data && typeof data === "object" ? (data as Record<string, unknown>).thesisProposal : null;
  if (!t || typeof t !== "object") return null;
  const r = t as Record<string, unknown>;
  const ticker = typeof r.ticker === "string" ? r.ticker : "";
  const thesis = typeof r.thesis === "string" ? r.thesis : "";
  if (!ticker || !thesis) return null;
  const condition = typeof r.condition === "string" && r.condition ? r.condition : null;
  return { ticker, thesis, condition, from: r.from === "member" || r.from === "thesis" ? r.from : null, confirm: confirmLine({ ticker, condition }, lang), written: r.written === "model" ? "model" : "code", answerItemId: typeof r.answerItemId === "string" ? r.answerItemId : null };
}

/** The rule's spec as code keeps it: where it came from and the member's own figures in it (never model-written). Pure. */
export function ruleSpec(p: Pick<ThesisProposal, "ticker" | "condition" | "from">, source: ThesisSource): Record<string, unknown> {
  return { kind: "thesis_rule", ticker: p.ticker, source, from: p.from, numbers: digitsIn(p.condition ?? ""), check: "thesis_watcher" };
}

/**
 * Saves a confirmed proposal: the thesis with its rule (confirmed now) and
 * the watch rule; an unchanged thesis and rule change nothing. Returns the
 * active thesis and the rule (null without a condition).
 */
export async function saveConfirmedThesis(db: Db, userId: string, p: Pick<ThesisProposal, "ticker" | "thesis" | "condition" | "from">, source: ThesisSource, sourceRef: string | null): Promise<{ thesis: Thesis; rule: WatchRule | null; changed: boolean }> {
  const input: ThesisInput = { userId, ticker: p.ticker, thesis: p.thesis, sellRule: p.condition, source, sourceRef, confirmedAt: p.condition ? new Date().toISOString() : null };
  const { thesis, changed } = await saveThesis(db, input);
  if (!p.condition) return { thesis, rule: null, changed };
  const existing = (await listWatchRules(db, userId)).find((r) => r.thesisId === thesis.id && r.ruleText === p.condition!.trim());
  const rule = existing ?? (await saveWatchRule(db, { userId, thesisId: thesis.id, ticker: p.ticker, kind: "thesis_rule", ruleText: p.condition, spec: ruleSpec(p, source), alertLevel: "important" }));
  return { thesis, rule, changed: changed || !existing };
}

/* ------------------------------------------------------------------ the watcher */

/** Kinds of shared document the watcher reads against theses. */
export const WATCHED_KINDS = ["event_note", "test_report"] as const;

/**
 * Queues one thesis check per member with an active thesis on the
 * document's tickers (call after a shared document clears). Event-driven,
 * so it runs with alert priority; keyed on the document, so a repeat queues
 * nothing.
 */
export async function enqueueThesisChecks(db: Db, doc: Pick<OfficeDoc, "id" | "kind" | "scope" | "status" | "tickers">, config: OfficeConfig): Promise<{ queued: number; existing: number; refused: number }> {
  const out = { queued: 0, existing: 0, refused: 0 };
  if (doc.scope !== "shared" || doc.status !== "cleared" || !(WATCHED_KINDS as readonly string[]).includes(doc.kind)) return out;
  const tickers = cleanTickers(doc.tickers);
  if (!tickers.length) return out;
  const r = await db.query<{ user_id: string; ticker: string }>("select distinct user_id::text as user_id, ticker from public.user_theses where status = 'active' and ticker = any($1::text[])", [tickers]);
  for (const row of r.rows) {
    const e = await enqueueJob(db, { queue: "thesis", source: "alert", layer: "user", userId: row.user_id, tickers: [row.ticker], eventRef: doc.id, payload: { docId: doc.id } }, { config });
    out[e.outcome]++;
  }
  return out;
}

const STATES: readonly ThesisCheckState[] = ["holds", "at_risk", "broken", "unknown"];

const CHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["state", "summary", "rules"],
  properties: {
    state: { type: "string", enum: STATES as unknown as string[] },
    summary: { type: "string", description: "One or two plain sentences for the member: what the new document says that matters for their reason, citing figures only as {F1}." },
    rules: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["id", "triggered"], properties: { id: { type: "string" }, triggered: { type: "boolean" } } },
    },
  },
} as const;

const CHECK_ROLE = `You compare one new research document with a member's reason for holding a stock and the conditions they asked Falcon to watch. Decide: does the document leave the reason intact (holds), put it in doubt (at_risk), show it no longer holds (broken), or say nothing about it (unknown)? For each condition, triggered is true only when the document clearly shows that exact event happened, not that it might. Never tell the member what to do with the stock.`;

const STATE_WORDS: Record<ThesisCheckState, string> = { holds: "still holds", at_risk: "is in question", broken: "may no longer hold", unknown: "is not affected" };

/** The member-facing title of a check. Pure. */
export function checkTitle(ticker: string, state: ThesisCheckState): string {
  return `Your reason for ${ticker} ${STATE_WORDS[state]}`;
}

/** The thesis watcher's job: one member, one shared document. */
export const thesisHandler: JobHandler = {
  queue: "thesis",
  async step({ db, job, signal }) {
    const userId = job.userId;
    const docId = typeof job.payload.docId === "string" ? job.payload.docId : job.eventRef;
    if (!userId || !docId) return { kind: "fail", error: "a thesis check needs its member and document", retryable: false };
    // Safe to repeat: a check already written for this job is the result.
    const prior = await db.query<{ id: string }>("select id from public.office_docs where job_id = $1 and kind = 'thesis_check' limit 1", [job.id]);
    if (prior.rows[0]) return { kind: "done", resultDocId: prior.rows[0].id };
    const read = await readDoc(db, docId, { userId: null, system: true }, 1);
    const doc = read?.doc;
    if (!doc || doc.status !== "cleared" || doc.scope !== "shared") return { kind: "done" };
    const theses = (await listTheses(db, userId)).filter((t) => doc.tickers.includes(t.ticker));
    if (!theses.length) return { kind: "done" };
    const rules = (await listWatchRules(db, userId)).filter((r) => r.ticker && doc.tickers.includes(r.ticker));
    const startedAt = new Date().toISOString();
    let cost = 0;
    const docIds: string[] = [];
    const docText = [doc.title, doc.summary, typeof doc.body.text === "string" ? doc.body.text : ""].filter(Boolean).join("\n\n");
    for (const t of theses) {
      const own = rules.filter((r) => r.thesisId === t.id || r.ticker === t.ticker);
      const out = await askOffice(db, officeDeps().model, {
        agent: THESIS_AGENT,
        layer: "user",
        trigger: "event",
        triggerRef: doc.id,
        userId,
        jobId: job.id,
        tickers: [t.ticker],
        inputs: [{ kind: "doc", id: doc.id, label: doc.title, asOf: doc.knownAt }],
        startedAt,
        system: officeSystem(THESIS_AGENT, CHECK_ROLE, "member"),
        user: [
          `Stock: ${t.ticker}`,
          `The member's reason: "${t.thesis}"`,
          own.length ? `Conditions Falcon watches:\n${own.map((r) => `- id ${r.id}: ${r.ruleText}`).join("\n")}` : "Conditions Falcon watches: none",
          `New document ${doc.id} (${doc.kind}, ${doc.day}):\n${docText}`,
          doc.facts.length ? `FACTS:\n${doc.facts.map((f) => `${f.id}  ${f.label}: ${String(f.value)} (${f.source}, as of ${f.asOf})`).join("\n")}` : "FACTS: none",
        ].join("\n\n"),
        schema: CHECK_SCHEMA as unknown as Record<string, unknown>,
        facts: doc.facts,
        sourceTexts: [docText, t.thesis, ...own.map((r) => r.ruleText)],
        mock: () => ({ state: "unknown", summary: `The new note on ${t.ticker} does not speak to your reason.`, rules: own.map((r) => ({ id: r.id, triggered: false })) }),
        signal,
      });
      cost += out.usage.costUsd;
      const j = (out.json ?? {}) as { state?: unknown; summary?: unknown; rules?: unknown };
      const state: ThesisCheckState = STATES.includes(j.state as ThesisCheckState) ? (j.state as ThesisCheckState) : "unknown";
      let summary = typeof j.summary === "string" ? j.summary.trim() : "";
      const bad = out.problems.length > 0 || memberTextProblems(summary, { facts: doc.facts, ownWords: `${t.thesis} ${own.map((r) => r.ruleText).join(" ")}` }).length > 0;
      // A read that breaks the rules is not shown: the check is kept as unknown and no rule fires on it.
      if (bad) summary = `A new note on ${t.ticker} came in. Falcon could not word its read cleanly, so it is kept as unknown.`;
      const ruleHits = new Map(bad ? [] : Array.isArray(j.rules) ? (j.rules as { id?: unknown; triggered?: unknown }[]).map((r) => [String(r.id), r.triggered === true] as const) : []);
      const finalState: ThesisCheckState = bad ? "unknown" : state;
      const cited = new Set([...summary.matchAll(/\{(F\d+)\}/g)].map((m) => m[1]!));
      const facts: Fact[] = doc.facts.filter((f) => cited.has(f.id));
      const draft = await writeDraft(db, {
        kind: "thesis_check",
        scope: "user",
        userId,
        tickers: [t.ticker],
        inputs: [doc.id],
        facts,
        title: checkTitle(t.ticker, finalState),
        summary,
        body: { text: summary, state: finalState, thesisId: t.id, ruleIds: own.map((r) => r.id), triggered: own.filter((r) => ruleHits.get(r.id)).map((r) => r.id) },
        agent: THESIS_AGENT.id,
        runId: out.runId,
        jobId: job.id,
        costUsd: out.usage.costUsd,
        knownAt: doc.knownAt && Date.parse(doc.knownAt) <= Date.now() ? doc.knownAt : startedAt,
      });
      const { doc: reviewed } = await reviewDoc(db, draft, startedAt, officeCodeCompliance(), [docText, t.thesis]);
      docIds.push(reviewed.id);
      const cleared = reviewed.status === "cleared";
      await recordThesisCheck(db, t.id, cleared ? finalState : "unknown", reviewed.id);
      for (const r of own) {
        const hit = cleared && ruleHits.get(r.id) === true;
        await recordRuleCheck(db, r.id, hit ? "triggered" : "ok", reviewed.id);
        if (hit) {
          await enqueueJob(
            db,
            { queue: "alert", source: "alert", layer: "user", userId, tickers: [t.ticker], eventRef: `rule:${r.id}:${doc.id}`, payload: { kind: "rule", ruleId: r.id, checkDocId: reviewed.id, sourceDocId: doc.id }, parentJobId: job.id },
            { config: officeConfig(process.env) },
          );
        }
      }
    }
    return { kind: "done", resultDocId: docIds[0] ?? null, docIds, costUsd: cost };
  },
};

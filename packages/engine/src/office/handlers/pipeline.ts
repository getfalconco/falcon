/**
 * How a handler is split into steps. A handler is a list of phases; the
 * job's `step` is the index of the next phase, and its payload carries what
 * one phase hands the next (the material a model reads, the draft's id). One
 * phase runs per runner step, so each fits one short request: code that
 * gathers data, one model call, or one review.
 *
 * Phases belong to the chat card's steps (`card`), which show only work that
 * really runs: a card step is "running" while its phases run, "done" when
 * the next phase belongs to another card step, "skipped" when it was not
 * needed (today's data pack was reused).
 *
 * A phase is safe to run again (a runner can die mid-step): it looks for the
 * document it would write (payload, then the job's documents) first.
 *
 * The common pair: writePhase (one model call, one send-back as its own step
 * when the answer breaks a rule, then a draft) and reviewPhase (Compliance
 * clears or blocks it; a blocked document is rewritten once with the reason,
 * then the job fails).
 */

import { cleanCopy } from "../../fund/copy.ts";
import type { Fact, InputRef } from "../../fund/types.ts";
import type { Db } from "../db.ts";
import { reviewDoc, writeDraft } from "../docs.ts";
import { markStep, plannedSteps, type JobHandler, type JobStepContext, type JobStepResult } from "../queue.ts";
import { docFromRow, type Row } from "../rows.ts";
import type { DocKind, Job, JobStep, Layer, OfficeDoc, Queue, RunTrigger, Scope } from "../types.ts";
import { officeCompliance } from "./compliance.ts";
import { afterDocCleared } from "./triggers.ts";
import { officeConfig } from "../budget.ts";
import { factLines } from "../../fund/facts.ts";
import { officeDeps, type OfficeDeps } from "./deps.ts";
import { askOffice, officeSystem, proseOf, withoutDocIds, type OfficeAgent } from "./model.ts";

/* ------------------------------------------------------------------ material */

/** What a model reads in a write phase, kept in the job's payload between steps. */
export type Material = {
  /** When the material was gathered: the run's start for look-ahead. */
  t0: string;
  /** The newest data it rests on (at most t0). */
  knownAt: string;
  user: string;
  facts: Fact[];
  inputs: InputRef[];
  /** Texts quotes may come from. */
  sourceTexts: string[];
  /** Office or fund documents it rests on ("How I found this"). */
  docInputs: string[];
  tickers: string[];
  /** Code-built parts of the document's body. */
  body: Record<string, unknown>;
};

/** The newest asOf among facts and inputs, never after t0. Pure. */
export function knownAtOf(t0: string, facts: readonly Fact[], inputs: readonly InputRef[]): string {
  const t = Date.parse(t0);
  let best = 0;
  for (const x of [...facts, ...inputs]) {
    const ms = Date.parse(x.asOf);
    if (Number.isFinite(ms) && ms <= t && ms > best) best = ms;
  }
  return new Date(best || t).toISOString();
}

/* ------------------------------------------------------------------ job helpers */

/** The run layer of a job: per-member work is "user"; shared and member-started shared work is "company" (keeps no member). Pure. */
export function runLayerOf(job: Pick<Job, "layer">): Layer {
  return job.layer === "user" ? "user" : "company";
}

export function runTriggerOf(job: Pick<Job, "source">): RunTrigger {
  return job.source === "user" ? "user" : job.source === "alert" ? "alert" : "schedule";
}

/** The job's newest live document of a kind (a step re-run after a crash finds what it wrote). */
export async function jobDoc(db: Db, jobId: string, kind: DocKind): Promise<OfficeDoc | null> {
  const r = await db.query<{ r: Row }>(
    "select to_jsonb(d) || jsonb_build_object('origin', 'office') as r from public.office_docs d where job_id = $1 and kind = $2 and status <> 'superseded' order by created_at desc limit 1",
    [jobId, kind],
  );
  return r.rows[0] ? docFromRow(r.rows[0].r) : null;
}

export async function loadDoc(db: Db, id: string): Promise<OfficeDoc | null> {
  const r = await db.query<{ r: Row }>("select to_jsonb(x) as r from public.office_doc_index x where id = $1", [id]);
  return r.rows[0] ? docFromRow(r.rows[0].r) : null;
}

/** Applies `f` to every prose string of an answer (ids and enums kept). Pure. */
export function mapProse<T>(v: T, f: (s: string) => string, key = ""): T {
  if (proseOf({ [key]: "x" }).length === 0 && key) return v;
  if (typeof v === "string") return f(v) as T;
  if (Array.isArray(v)) return v.map((x) => mapProse(x, f, key)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, mapProse(x, f, k)])) as T;
  return v;
}

/* ------------------------------------------------------------------ phases */

export type PhaseCtx = JobStepContext & { deps: OfficeDeps; payload: Record<string, unknown> };

export type PhaseResult =
  /** Go on: to the next phase, the phase named `to`, or this one again. */
  | { kind: "next"; to?: string; again?: boolean; payload?: Record<string, unknown>; costUsd?: number; docIds?: string[] }
  | { kind: "done"; resultDocId: string | null; costUsd?: number; docIds?: string[] }
  | { kind: "fail"; error: string; retryable?: boolean; costUsd?: number };

export type Phase = { key: string; card: string; run(c: PhaseCtx): Promise<PhaseResult> };

export type CardStep = { key: string; label: string };

/** The card's steps for a job: the planned list, or the job's own when it already has these keys. Pure. */
export function cardOf(job: Pick<Job, "steps">, planned: readonly CardStep[]): JobStep[] {
  const keys = planned.map((p) => p.key).join("|");
  if (job.steps.length && job.steps.map((s) => s.key).join("|") === keys) return job.steps;
  return plannedSteps(planned);
}

/**
 * The card after a phase: the phase's card step done when the next phase is
 * another card's (steps in between skipped), the next one running. Pure.
 */
export function advanceCard(steps: readonly JobStep[], phases: readonly Phase[], from: number, to: number, at: string): JobStep[] {
  let out = [...steps];
  const cur = phases[from]?.card;
  const next = phases[to]?.card ?? null;
  if (cur && cur !== next) out = markStep(out, cur, "done", at);
  if (next && next !== cur) {
    const a = out.findIndex((s) => s.key === cur);
    const b = out.findIndex((s) => s.key === next);
    for (let i = a + 1; i < b; i++) if (out[i]!.state === "pending") out = markStep(out, out[i]!.key, "skipped", at);
    out = markStep(out, next, "running", at);
  }
  if (!next) out = out.map((s) => (s.state === "pending" ? { ...s, state: "skipped", at } : s));
  return out;
}

/** A queue's handler from its phases. */
export function phasedHandler(queue: Queue, spec: { card: (job: Job) => CardStep[]; phases: Phase[] }): JobHandler {
  return {
    queue,
    async step(ctx): Promise<JobStepResult> {
      const { job } = ctx;
      const phases = spec.phases;
      const at = () => new Date().toISOString();
      let steps = cardOf(job, spec.card(job));
      const idx = Math.max(0, job.step);
      const phase = phases[idx];
      if (!phase) return { kind: "done", resultDocId: job.resultDocId ?? ((job.payload.resultDocId as string | undefined) ?? null), steps: advanceCard(steps, phases, idx, -1, at()) };
      if (steps.find((s) => s.key === phase.card)?.state !== "running") steps = markStep(steps, phase.card, "running", at());
      const r = await phase.run({ ...ctx, deps: officeDeps(), payload: { ...job.payload } });
      if (r.kind === "fail") return { kind: "fail", error: r.error, retryable: r.retryable, costUsd: r.costUsd, steps };
      if (r.kind === "done") return { kind: "done", resultDocId: r.resultDocId, docIds: r.docIds, costUsd: r.costUsd, steps: advanceCard(steps, phases, idx, -1, at()) };
      const to = r.again ? idx : r.to ? phases.findIndex((p) => p.key === r.to) : idx + 1;
      if (to < 0) return { kind: "fail", error: `no phase ${r.to}`, retryable: false, costUsd: r.costUsd };
      const payload = { ...job.payload, ...(r.payload ?? {}) };
      if (to >= phases.length) return { kind: "done", resultDocId: (payload.resultDocId as string | undefined) ?? null, docIds: r.docIds, costUsd: r.costUsd, steps: advanceCard(steps, phases, idx, -1, at()) };
      return { kind: "continue", step: to, steps: to === idx ? steps : advanceCard(steps, phases, idx, to, at()), payload, costUsd: r.costUsd, docIds: r.docIds };
    },
  };
}

/* ------------------------------------------------------------------ write and review */

/** Time a model call needs left in the step before it starts (else the step ends and the next request makes the call). */
export const MIN_CALL_MS = 20_000;

export type WriteSpec = {
  key: string;
  card: string;
  /** Payload key of the Material this phase reads. */
  material: string;
  /** Payload key the draft's id goes to. */
  docKey: string;
  kind: DocKind;
  scope: Scope;
  agent: (c: PhaseCtx) => OfficeAgent;
  /** The agent's role (after the office rules), fixed or from the step. */
  role: string | ((c: PhaseCtx) => string);
  schema: Record<string, unknown>;
  /** The document's title, summary and body from the answer (copy already cleaned; texts keep {F3}). */
  toDraft: (answer: Record<string, unknown>, m: Material, c: PhaseCtx) => { title: string; summary: string; body: Record<string, unknown>; tickers?: string[] };
  mock: (m: Material) => unknown;
};

export function writePhase(w: WriteSpec): Phase {
  return {
    key: w.key,
    card: w.card,
    async run(c) {
      const { db, job } = c;
      // A draft or cleared document of this kind from this job (a re-run after a crash); a blocked one is being rewritten.
      const mine = c.payload[w.docKey] ? null : await jobDoc(db, job.id, w.kind);
      const known = (c.payload[w.docKey] as string | undefined) ?? (mine && mine.status !== "blocked" ? mine.id : undefined);
      if (known) return { kind: "next", payload: { [w.docKey]: known } };
      const m = c.payload[w.material] as Material | undefined;
      if (!m) return { kind: "fail", error: `${w.key}: material missing`, retryable: false };
      if (c.deadlineMs - Date.now() < MIN_CALL_MS) return { kind: "next", again: true };
      const agent = w.agent(c);
      const attempts = Number(c.payload[`${w.key}Attempts`] ?? 0);
      const note = (c.payload[`${w.key}Note`] as string | undefined) ?? "";
      const out = await askOffice(db, c.deps.model, {
        agent,
        // A member's own document is user-layer work whatever budget the job came from.
        layer: w.scope === "user" ? "user" : runLayerOf(job),
        trigger: runTriggerOf(job),
        triggerRef: job.id,
        userId: job.userId,
        jobId: job.id,
        tickers: m.tickers,
        inputs: m.inputs,
        startedAt: m.t0,
        system: officeSystem(agent, typeof w.role === "function" ? w.role(c) : w.role, w.scope === "shared" ? "shared" : "member"),
        user: `RUN TIME: ${m.t0}. You may use only what is below.\n\n${m.user}\n\nFACTS (cite as {F1}; the reader sees each value in place of its id):\n${factLines(m.facts) || "none"}${note ? `\n\n${note}` : ""}`,
        schema: w.schema,
        facts: m.facts,
        sourceTexts: m.sourceTexts,
        mock: () => w.mock(m),
        signal: c.signal,
        notes: attempts ? ["second attempt after a send-back"] : [],
      });
      if (out.problems.length && attempts < 1 && !c.deps.model.dryRun) {
        return {
          kind: "next",
          again: true,
          costUsd: out.usage.costUsd,
          payload: { [`${w.key}Attempts`]: attempts + 1, [`${w.key}Note`]: `Your previous answer was sent back: ${out.problems.join("; ")}. Answer again following every rule.` },
        };
      }
      const answer = mapProse(out.json as Record<string, unknown>, (t) => cleanCopy(withoutDocIds(t)));
      const d = w.toDraft(answer, m, c);
      const doc = await writeDraft(db, {
        kind: w.kind,
        scope: w.scope,
        userId: w.scope === "user" ? job.userId : null,
        tickers: d.tickers ?? m.tickers,
        inputs: m.docInputs,
        facts: m.facts,
        title: d.title,
        summary: d.summary,
        body: d.body,
        agent: agent.id,
        runId: out.runId,
        jobId: job.id,
        costUsd: out.usage.costUsd,
        knownAt: m.knownAt,
      });
      return { kind: "next", costUsd: out.usage.costUsd, docIds: [doc.id], payload: { [w.docKey]: doc.id, [`${w.key}Attempts`]: 0, [`${w.key}Note`]: "" } };
    },
  };
}

export type ReviewSpec = {
  key: string;
  card: string;
  material: string;
  docKey: string;
  /** The write phase to go back to once when the document is blocked (null: fail at once). */
  rewrite: string | null;
};

export function reviewPhase(r: ReviewSpec): Phase {
  return {
    key: r.key,
    card: r.card,
    async run(c) {
      const { db, job } = c;
      const id = c.payload[r.docKey] as string | undefined;
      if (!id) return { kind: "fail", error: `${r.key}: no document to review`, retryable: false };
      const doc = await loadDoc(db, id);
      if (!doc) return { kind: "fail", error: `${r.key}: document ${id} not found`, retryable: false };
      let status = doc.status;
      let reason: string | null = null;
      let cost = 0;
      if (status === "draft") {
        if (c.deadlineMs - Date.now() < MIN_CALL_MS) return { kind: "next", again: true };
        const m = c.payload[r.material] as Material | undefined;
        const comp = officeCompliance({ db, model: c.deps.model, layer: doc.scope === "user" ? "user" : runLayerOf(job), trigger: runTriggerOf(job), jobId: job.id, userId: job.userId, question: job.question, sources: m?.sourceTexts ?? [], signal: c.signal });
        try {
          const res = await reviewDoc(db, doc, m?.t0 ?? doc.createdAt, comp.hook, m?.sourceTexts ?? []);
          status = res.doc.status;
          reason = res.verdict.reason ?? null;
        } finally {
          cost = comp.costUsd();
        }
      }
      if (status === "cleared") {
        // Thesis checks and Twin rounds on a cleared shared note or test (triggers.ts: gated, deduped, never throws).
        await afterDocCleared(db, { ...doc, status }, job, officeConfig(process.env));
        return { kind: "next", costUsd: cost, payload: { [`${r.docKey}Status`]: "cleared" } };
      }
      const rewrites = Number(c.payload[`${r.key}Rewrites`] ?? 0);
      if (r.rewrite && rewrites < 1) {
        const writeKey = r.rewrite;
        return {
          kind: "next",
          to: writeKey,
          costUsd: cost,
          payload: {
            [`${r.key}Rewrites`]: rewrites + 1,
            [r.docKey]: null,
            [`${writeKey}Attempts`]: 0,
            [`${writeKey}Note`]: `Compliance blocked your previous document: ${reason ?? doc.status}. Write it again so that it follows every rule.`,
          },
        };
      }
      return { kind: "fail", error: `compliance blocked ${doc.kind} ${doc.id}${reason ? `: ${reason}` : ""}`.slice(0, 300), retryable: false, costUsd: cost };
    },
  };
}

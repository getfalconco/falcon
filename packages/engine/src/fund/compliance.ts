/**
 * Compliance checks run by code on every agent run and document: no input
 * newer than the run (look-ahead), no cited source the agent was not given,
 * no figure without a fact or quoted source, the copy rules, and the risk
 * limits. A hard failure halts the trades that rest on it; the Compliance
 * agent reviews the record and may halt more, never fewer. Pure, shared with
 * the website.
 */

import { citedFacts } from "./facts.ts";
import { copyProblems, unsourcedNumbers } from "./copy.ts";
import type { ComplianceIssue, Fact, InputRef, SourceRef } from "./types.ts";

export type { ComplianceIssue } from "./types.ts";

/** Clock skew allowed between a data timestamp and the run's start. */
export const LOOK_AHEAD_GRACE_MS = 60_000;

/** Inputs stamped after the run started. Pure. */
export function lookAheadIssues(inputs: readonly InputRef[], runStartedAt: string, subject: string): ComplianceIssue[] {
  const t = Date.parse(runStartedAt);
  return inputs
    .filter((i) => Number.isFinite(Date.parse(i.asOf)) && Date.parse(i.asOf) > t + LOOK_AHEAD_GRACE_MS)
    .map((i) => ({ rule: "look_ahead" as const, severity: "halt" as const, subject, detail: `${i.label} (${i.kind} ${i.id}) is stamped ${i.asOf}, after the run started at ${runStartedAt}` }));
}

/** Sources an agent cited that were not in its inputs. Pure. */
export function unknownSourceIssues(cited: readonly SourceRef[] | readonly string[], inputs: readonly InputRef[], subject: string): ComplianceIssue[] {
  const known = new Set(inputs.map((i) => i.id));
  const ids = cited.map((c) => (typeof c === "string" ? c : c.id));
  return ids.filter((id) => !known.has(id)).map((id) => ({ rule: "unknown_source" as const, severity: "halt" as const, subject, detail: `cites ${id}, which was not among its inputs` }));
}

/** Text checks: fact ids that do not exist, figures without a source, copy rules. Pure. */
export function textIssues(text: string, facts: readonly Fact[], sourceTexts: readonly string[], subject: string): ComplianceIssue[] {
  const out: ComplianceIssue[] = [];
  const ids = new Set(facts.map((f) => f.id));
  for (const id of citedFacts(text)) if (!ids.has(id)) out.push({ rule: "unknown_fact", severity: "flag", subject, detail: `cites {${id}}, which is not a fact it was given` });
  const loose = unsourcedNumbers(text, sourceTexts);
  if (loose.length) out.push({ rule: "unsourced_number", severity: "flag", subject, detail: `figures without a fact or quoted source: ${loose.slice(0, 8).join(", ")}` });
  const copy = copyProblems(text);
  if (copy.length) out.push({ rule: "copy", severity: "flag", subject, detail: `copy rules: ${copy.join(", ")}` });
  return out;
}

export function hasHalt(issues: readonly ComplianceIssue[]): boolean {
  return issues.some((i) => i.severity === "halt");
}

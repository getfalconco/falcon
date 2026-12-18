/**
 * The member's office setup run (Make Falcon yours > Start Falcon): what the
 * browser and the route (/api/office/setup) share. Pure, no server imports.
 *
 * After the wizard saves its settings, the member's own office reads their
 * portfolio once in the background (today/office-run.tsx, while Today shows
 * a "being processed" card), one agent per request, in the order of the org
 * chart: Data, the Sector analysts, Quant research, Macro / strategy, the
 * Investment committee, the Portfolio manager, Risk, Trading / execution,
 * Operations, Investor relations, and Compliance's review of the whole run
 * (code checks every step as it lands). The agents, their models and the
 * cost accounting are Falcon Fund's (packages/engine/src/fund); the prompts
 * are the setup pass's own (lib/office-setup/steps.ts).
 */

import type { HoldingsData } from "../portfolio-client";
import type { Fact } from "../../../../packages/engine/src/fund/types.ts";
import type { DepartmentId } from "../../../../packages/engine/src/fund/roster.ts";

/**
 * Developer mode: each agent's thinking and answer are written to the
 * browser console as the run goes (today/office-run.tsx). Off, nothing of
 * the agents' work is shown; the member sees only Today's "being processed"
 * card.
 */
export const SHOW_AGENT_THINKING = false;

/** Hard spending cap per setup run, US dollars at list price (enforced by the route before every model call). */
export const SETUP_RUN_CAP_USD = 1;

/** At most this many positions go into the run (the largest by value). */
export const MAX_BRIEF_POSITIONS = 60;

export type BriefPosition = {
  ticker: string | null;
  symbol: string;
  name: string;
  kind: string;
  /** Current value in the position's currency. */
  value: number | null;
  /** Percent change since the previous close. */
  dayChangePct: number | null;
  /** Unrealised gain in percent of cost. */
  unrealizedPct: number | null;
  currency: string | null;
};

/** The member's portfolio as the run reads it: amounts from the holdings route, never from a model. Weights and totals are computed by the route from these rows. */
export type SetupBrief = {
  accounts: { name: string; broker: string | null; cash: number | null; currency: string | null }[];
  positions: BriefPosition[];
  benchmark: { symbol: string; from: string; changePct: number } | null;
  asOf: string;
};

/** One agent's slot in the run. `key` is "data", "research:<sector>", "research:none", "quant", ... */
export type PlanItem = {
  key: string;
  department: DepartmentId;
  /** The org chart's name for the department. */
  departmentName: string;
  agent: { id: string; name: string; title: string } | null;
  /** Set when the slot runs no model (nothing for it to read); the line shown instead. */
  skipped?: string;
};

export type Section = { label: string; text?: string; items?: string[] };

/** A code check on a step's text, shown beside it: ok, a flag to fix, or a halt. */
export type ComplianceNote = { severity: "ok" | "flag" | "halt"; text: string };

export type StepResult = {
  key: string;
  sections: Section[];
  /** The agent's own account of its reasoning (the answer's "reasoning" field), figures rendered. */
  reasoning: string;
  /** The answer with its fact tokens ({F3}), for the agents after it. */
  raw: string;
  compliance: ComplianceNote[];
  costUsd: number;
  model: string;
  /** Market facts Macro read (numbered after the portfolio's), passed back with later steps so their tokens render. */
  facts?: Fact[];
};

/** What the browser sends back about each finished step. */
export type PriorWork = { key: string; raw: string };

/** Lines of the step stream (application/x-ndjson). */
export type WireEvent =
  | { t: "start"; key: string }
  | { t: "thinking"; d: string }
  | { t: "done"; result: StepResult; token: string; spentUsd: number }
  | { t: "failed"; key: string; note: string; token: string; spentUsd: number }
  | { t: "stopped"; key: string; note: string; spentUsd: number };

export type StartAnswer = { token: string; plan: PlanItem[]; capUsd: number; mock: boolean };

/** The brief from the Workspace's holdings, limited to the accounts the member included. Pure. */
export function briefFromHoldings(data: HoldingsData | null, accountIds: readonly string[] | null, now = Date.now()): SetupBrief {
  const ids = accountIds ? new Set(accountIds) : null;
  const accounts = (data?.accounts ?? []).filter((a) => !ids || ids.has(a.id));
  const keep = new Set(accounts.map((a) => a.id));
  const positions = (data?.positions ?? [])
    .filter((p) => keep.has(p.accountId))
    .sort((a, b) => Math.abs(b.value ?? 0) - Math.abs(a.value ?? 0))
    .slice(0, MAX_BRIEF_POSITIONS)
    .map((p) => ({
      ticker: p.ticker,
      symbol: p.symbol,
      name: p.name,
      kind: p.kind,
      value: p.value,
      dayChangePct: p.dayChangePct,
      unrealizedPct: p.unrealizedPct,
      currency: p.currency,
    }));
  return {
    accounts: accounts.map((a) => ({ name: a.name ?? a.institution ?? "Account", broker: a.institution, cash: a.cash, currency: a.currency })),
    positions,
    benchmark: data?.benchmark ?? null,
    asOf: new Date(data?.at ?? now).toISOString(),
  };
}

/**
 * The run log (office_runs): one row per agent run, opened when it starts
 * and closed once with its outcome, tokens and cost. Rows are immutable
 * after that (migration trigger). A company-layer run never names a member:
 * shared work keeps no member data.
 */

import type { Usage } from "../fund/types.ts";
import type { Db } from "./db.ts";
import { cleanTickers, newId, nyDay } from "./keys.ts";
import { runFromRow, type Row } from "./rows.ts";
import type { InputRef, Layer, OfficeRun, OfficeRunStatus, RunTrigger } from "./types.ts";

export type RunStart = {
  agent: string;
  layer: Layer;
  trigger: RunTrigger;
  triggerRef?: string | null;
  /** Required for a user-layer run; refused on a company-layer run. */
  userId?: string | null;
  jobId?: string | null;
  tickers?: string[];
  /** What the run is given, each stamped with the time it was known. */
  inputs?: InputRef[];
  startedAt?: string;
};

/** Checks a run's start. Pure. */
export function runStartProblems(s: RunStart): string[] {
  const out: string[] = [];
  if (!s.agent.trim()) out.push("agent is empty");
  if (s.layer === "company" && s.userId) out.push("a company-layer run keeps no member");
  if (s.layer === "user" && !s.userId) out.push("a user-layer run needs its member");
  for (const i of s.inputs ?? []) if (!i.asOf) out.push(`input ${i.id} has no asOf`);
  const start = Date.parse(s.startedAt ?? new Date().toISOString());
  for (const i of s.inputs ?? []) if (Date.parse(i.asOf) > start + 60_000) out.push(`input ${i.id} is stamped after the run started (look-ahead)`);
  return out;
}

export async function startRun(db: Db, s: RunStart): Promise<OfficeRun> {
  const problems = runStartProblems(s);
  if (problems.length) throw new Error(`office run refused: ${problems.join("; ")}`);
  const startedAt = s.startedAt ?? new Date().toISOString();
  const r = await db.query<{ r: Row }>(
    `insert into public.office_runs (id, agent, layer, trigger, trigger_ref, user_id, job_id, tickers, day, started_at, inputs)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb) returning to_jsonb(office_runs) as r`,
    [newId("or", Date.parse(startedAt)), s.agent, s.layer, s.trigger, s.triggerRef ?? null, s.userId ?? null, s.jobId ?? null, cleanTickers(s.tickers), nyDay(Date.parse(startedAt)), startedAt, JSON.stringify(s.inputs ?? [])],
  );
  return runFromRow(r.rows[0]!.r);
}

export type RunFinish = {
  status: Exclude<OfficeRunStatus, "running">;
  model?: string | null;
  usage?: Partial<Usage>;
  notes?: string[];
  error?: string | null;
  /** Inputs read during the run (added to those given at the start). */
  inputs?: InputRef[];
};

/** Closes a run once; a second close fails (the row is a record). */
export async function finishRun(db: Db, runId: string, f: RunFinish): Promise<OfficeRun> {
  const u = f.usage ?? {};
  const r = await db.query<{ r: Row }>(
    `update public.office_runs set status = $2, finished_at = now(), model = coalesce($3, model),
       input_tokens = $4, output_tokens = $5, cache_read_tokens = $6, cache_write_tokens = $7, cost_usd = $8,
       notes = $9::jsonb, error = $10, inputs = inputs || $11::jsonb
     where id = $1 returning to_jsonb(office_runs) as r`,
    [
      runId,
      f.status,
      f.model ?? null,
      Math.round(u.inputTokens ?? 0),
      Math.round(u.outputTokens ?? 0),
      Math.round(u.cacheReadTokens ?? 0),
      Math.round(u.cacheWriteTokens ?? 0),
      Math.max(0, u.costUsd ?? 0),
      JSON.stringify(f.notes ?? []),
      f.error ? f.error.slice(0, 500) : null,
      JSON.stringify(f.inputs ?? []),
    ],
  );
  if (!r.rows[0]) throw new Error(`office run ${runId} not found`);
  return runFromRow(r.rows[0].r);
}

/** Dollars the office's runs cost on a New York day, by layer (the cost table's real numbers, spec section 11). */
export async function runCostsByLayer(db: Db, day: string): Promise<Record<Layer, number>> {
  const r = await db.query<{ layer: Layer; usd: number }>("select layer, coalesce(sum(cost_usd), 0)::float8 as usd from public.office_runs where day = $1 group by layer", [day]);
  const out: Record<Layer, number> = { company: 0, user: 0, face: 0 };
  for (const x of r.rows) out[x.layer] = x.usd;
  return out;
}

/**
 * The website's side of the member-facing office work (B4): the morning
 * note's portfolio part, and a runner that drives one job (and its
 * follow-ups) to the end inside a request, for the admin triggers while
 * the worker and its schedules are off (README.md in this folder).
 *
 * The morning note's portfolio part is the Today page's Daily summary
 * pipeline (lib/today/portfolio-summary*.ts) run for the member's stored
 * holdings: code computes every figure, one Haiku call words the sections
 * with placeholders, code checks each section and falls back to its
 * template. Nothing here is cached in the member's user_metadata, and the
 * logs carry no member id. Server only.
 */

import type pg from "pg";
import { createNewsPool } from "../news/store";
import { buildPortfolioSummary, haikuSummaryWriter, storedHoldings } from "../today/portfolio-summary-server";
import { setupOf } from "../today/portfolio-summary";
import { setMorningSource, type MorningSource, type PortfolioNote } from "../../../../packages/engine/src/office/handlers/morning.ts";
import { memberMeta } from "../../../../packages/engine/src/office/handlers/notes.ts";
import { officeHandlers } from "../../../../packages/engine/src/office/handlers/index.ts";
import { advanceJob, getJob, isTerminal, listTheses, thesesFromMetadata, workerId, type AdvanceResult, type Db, type Job, type Queue } from "./server";

let pool: pg.Pool | null = null;
function newsPool(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (url) pool ??= createNewsPool(url, 2);
  return pool;
}

/** The member's theses for the summary's wording: user_theses, then the old user_metadata answers. */
async function thesesFor(db: Db, userId: string, meta: Record<string, unknown>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of thesesFromMetadata(userId, meta)) out[t.ticker] = t.thesis;
  for (const t of await listTheses(db, userId)) out[t.ticker] = t.thesis;
  return out;
}

/**
 * A value without its money amount: "rose 1.5% ($28)" -> "rose 1.5%". The
 * feed keeps money out of Falcon's posts (the card's eye hides amounts, and
 * a post's text cannot be hidden), as Meet Falcon does. Pure.
 */
export function withoutAmounts(text: string): string {
  return text.replace(/\s*\((?:[+-]?\s?)?(?:[$€£₺]|TRY |USD )[^()]*\)/g, "").replace(/\s*\([^()]*?(?:[$€£₺])[\d.,]+[^()]*\)/g, "");
}

/** The morning note's portfolio part from the Daily summary pipeline (one Haiku call when ANTHROPIC_API_KEY is set; templates otherwise). */
export function summaryMorningSource(db: Db): MorningSource {
  return async ({ userId, settings, nowMs, signal }): Promise<PortfolioNote | null> => {
    const holdings = (await storedHoldings(userId)) ?? [];
    if (!holdings.length) return null;
    const meta = (await memberMeta(db, userId)) ?? {};
    const { setup, saved } = setupOf(meta.analyst_setup_v1);
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    const r = await buildPortfolioSummary({
      pool: newsPool(),
      holdings,
      setup: { ...setup, language: settings.language, explainTerms: settings.explainTerms },
      setupSaved: saved,
      theses: await thesesFor(db, userId, meta),
      record: null,
      writer: key ? haikuSummaryWriter(key) : null,
      nowMs,
      who: "office-morning",
      signal,
    });
    const s = r.summary;
    return {
      lines: s.lines.map((l) => ({ key: l.key, kind: l.kind, parts: l.parts.map((p) => ({ text: withoutAmounts(p.text), ...(p.source ? { source: p.source } : {}) })), ...(l.ticker ? { ticker: l.ticker } : {}), written: l.written })),
      asOf: s.asOf,
      tickers: [...new Set(holdings.map((h) => h.ticker))],
      model: r.usage ? (s.model ?? "claude-haiku-5-5") : null,
      usage: r.usage ? { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0, costUsd: r.usage.costUsd } : null,
      inputs: [{ kind: "portfolio", id: `portfolio_summary:${s.periodLabel}`, label: "the member's holdings, moves, stories and calendar (Daily summary facts)", asOf: s.asOf }],
    };
  };
}

/** Installs the website's morning source once per process. */
export function installMorningSource(db: Db): void {
  setMorningSource(summaryMorningSource(db));
}

export type DriveResult = { job: Job | null; steps: number; outcomes: AdvanceResult["outcome"][]; children: Job[] };

/**
 * Runs one job step by step until it ends or `budgetMs` passes, then its
 * follow-up jobs (an alert's per-member jobs, a thesis check's alert) the
 * same way. For the admin triggers; the worker does this in production.
 */
export async function driveJob(db: Db, jobId: string, budgetMs = 50_000): Promise<DriveResult> {
  const until = Date.now() + budgetMs;
  const handlers = officeHandlers(["morning", "alert", "thesis"] as Queue[]);
  const worker = workerId("admin");
  const outcomes: AdvanceResult["outcome"][] = [];
  const run = async (id: string) => {
    for (let i = 0; i < 12 && Date.now() < until; i++) {
      const j = await getJob(db, id);
      if (!j || isTerminal(j)) return j;
      const r = await advanceJob(db, { worker, handlers, jobId: id, leaseSeconds: 55, stepMs: Math.max(5_000, Math.min(40_000, until - Date.now() - 2_000)) });
      outcomes.push(r.outcome);
      if (r.outcome === "idle") return j;
    }
    return getJob(db, id);
  };
  const job = await run(jobId);
  const children: Job[] = [];
  const kids = await db.query<{ id: string }>("select id from public.office_jobs where parent_job_id = $1 order by created_at limit 50", [jobId]);
  for (const k of kids.rows) {
    if (Date.now() >= until) break;
    const c = await run(k.id);
    if (c) children.push(c);
    const grand = await db.query<{ id: string }>("select id from public.office_jobs where parent_job_id = $1 order by created_at limit 10", [k.id]);
    for (const g of grand.rows) {
      const gc = Date.now() < until ? await run(g.id) : null;
      if (gc) children.push(gc);
    }
  }
  return { job, steps: outcomes.length, outcomes, children };
}

/** Advances queued jobs of the member-facing queues until none is due or the time runs out (admin "drain"). */
export async function drainQueues(db: Db, queues: readonly Queue[] = ["thesis", "alert", "morning"], budgetMs = 45_000): Promise<{ steps: number; outcomes: AdvanceResult["outcome"][] }> {
  const until = Date.now() + budgetMs;
  const handlers = officeHandlers(queues);
  const worker = workerId("admin");
  const outcomes: AdvanceResult["outcome"][] = [];
  while (Date.now() < until - 5_000) {
    const r = await advanceJob(db, { worker, handlers, queues, leaseSeconds: 55, stepMs: Math.min(40_000, until - Date.now() - 2_000) });
    if (r.outcome === "idle") break;
    outcomes.push(r.outcome);
  }
  return { steps: outcomes.length, outcomes };
}

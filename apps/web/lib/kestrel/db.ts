/**
 * The Kestrel tables on Postgres (migration
 * apps/web/supabase/migrations/20261231_kestrel_ops.sql, applied 2026-12-22;
 * where the tables are missing, dbSource() returns null and the panel uses
 * seed.ts outside production).
 *
 * Reads run in read-only transactions. The only writes are three function
 * calls, each one transaction in the database: kestrel_set_status (pause or
 * resume plus its deviation entry), kestrel_add_deviation and
 * kestrel_claim_alert. No statement here inserts into, updates or deletes
 * from a Kestrel table; the database refuses it anyway (grants and triggers).
 *
 * Freshness reads go through Kestrel's asOf reader (asof.ts), every query
 * bounded by an explicit asOf cutoff. It has no reader for options, insiders
 * or short interest yet; those show as "no reader". Server only.
 */

import path from "node:path";
import pg from "pg";
import { pgAsOfReader, type AsOfReader } from "./asof";
import { addDays, nyDay } from "./clock";
import { SOURCES } from "./config";
import { readPrereg, repoRoot } from "./freeze";
import type { KestrelSource } from "./source";
import type { ArmId, CostRecord, Decision, Deviation, Experiment, FreezeValues, FreshnessReading, JobId, RunRecord, StatusEvent, Trade } from "./types";

export const READY_SQL = `select
  to_regclass('public.kestrel_experiment') is not null and to_regclass('public.kestrel_runs') is not null
  and to_regclass('public.kestrel_deviations') is not null and to_regclass('public.kestrel_status_events') is not null as ready`;

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.KESTREL_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
  }
  return pool;
}

let asOfReader: AsOfReader | null = null;
function asOfLayer(): AsOfReader | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  return (asOfReader ??= pgAsOfReader(url));
}

async function ro<R extends pg.QueryResultRow>(p: pg.Pool, sql: string, params: unknown[] = []): Promise<R[]> {
  const c = await p.connect();
  try {
    await c.query("begin transaction read only");
    const r = await c.query<R>(sql, params);
    await c.query("commit");
    return r.rows;
  } catch (err) {
    await c.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

let ready: { at: number; ok: boolean } | null = null;

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const num = (v: unknown) => Number(v ?? 0);

/** The database source, or null while the tables are missing or the database is unreachable. */
export async function dbSource(): Promise<KestrelSource | null> {
  const p = db();
  if (!p) return null;
  try {
    if (!ready || Date.now() - ready.at > 5 * 60_000) {
      const r = await ro<{ ready: boolean }>(p, READY_SQL);
      ready = { at: Date.now(), ok: Boolean(r[0]?.ready) };
    }
  } catch {
    return null;
  }
  if (!ready.ok) return null;

  const experiment = async (): Promise<Experiment | null> => {
    const r = await ro<{ id: string; start_date: string; duration_days: number; prereg_path: string; prereg_commit: string | null; budget_usd: string; model_id: string; arms: ArmId[]; portfolios_per_arm: number }>(
      p,
      "select id, start_date::text as start_date, duration_days, prereg_path, prereg_commit, budget_usd, model_id, arms, portfolios_per_arm from public.kestrel_experiment order by created_at limit 1",
    );
    const e = r[0];
    return e ? { id: e.id, startDate: e.start_date, durationDays: e.duration_days, preregPath: e.prereg_path, preregCommit: e.prereg_commit, budgetUsd: num(e.budget_usd), modelId: e.model_id, arms: e.arms, portfoliosPerArm: e.portfolios_per_arm } : null;
  };

  return {
    mode: "db",
    experiment,
    portfolios: async () => (await ro<{ id: string; arm: ArmId; label: string }>(p, "select id, arm, label from public.kestrel_portfolios order by arm, seq")).map((r) => ({ id: r.id, arm: r.arm, label: r.label })),
    runs: async () =>
      (
        await ro<{ id: string; job: JobId; arm: ArmId; scheduled_for: Date; started_at: Date; finished_at: Date | null; status: RunRecord["status"]; portfolios_expected: number; portfolios_processed: number; retries: number; error: string | null }>(
          p,
          "select id::text, job, arm, scheduled_for, started_at, finished_at, status, portfolios_expected, portfolios_processed, retries, error from public.kestrel_runs order by scheduled_for desc limit 5000",
        )
      ).map((r) => ({
        id: r.id,
        job: r.job,
        arm: r.arm,
        scheduledFor: iso(r.scheduled_for)!,
        startedAt: iso(r.started_at)!,
        finishedAt: iso(r.finished_at),
        status: r.status,
        portfoliosExpected: r.portfolios_expected,
        portfoliosProcessed: r.portfolios_processed,
        retries: r.retries,
        error: r.error,
      })),
    costs: async () =>
      (
        await ro<{ id: string; run_id: string; decision_id: string | null; arm: ArmId; portfolio_id: string | null; model_id: string; at: Date; input_tokens: number; output_tokens: number; cost_usd: string }>(
          p,
          "select id::text, run_id::text, decision_id::text, arm, portfolio_id, model_id, at, input_tokens, output_tokens, cost_usd from public.kestrel_costs order by at",
        )
      ).map(
        (r): CostRecord => ({ id: r.id, runId: r.run_id, decisionId: r.decision_id, arm: r.arm, portfolioId: r.portfolio_id, modelId: r.model_id, at: iso(r.at)!, inputTokens: num(r.input_tokens), outputTokens: num(r.output_tokens), costUsd: num(r.cost_usd) }),
      ),
    decisions: async () =>
      (
        await ro<{ id: string; run_id: string; arm: ArmId; portfolio_id: string; week_start: string; fallback_fired: boolean }>(
          p,
          "select id::text, run_id::text, arm, portfolio_id, week_start::text as week_start, fallback_fired from public.kestrel_decisions order by week_start desc, arm, portfolio_id",
        )
      ).map((r) => ({ id: r.id, runId: r.run_id, arm: r.arm, portfolioId: r.portfolio_id, weekStart: r.week_start, fallbackFired: r.fallback_fired })),
    decision: async (id) => {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const r = await ro<{
        id: string; run_id: string; arm: ArmId; portfolio_id: string; week_start: string; fallback_fired: boolean; as_of: Date; input_snapshot: unknown; input_sha256: string | null;
        raw_output: string | null; validation: Decision["validation"] | null; target_weights: Record<string, number> | null; fallback_reason: string | null; model_id: string | null;
      }>(p, "select id::text, run_id::text, arm, portfolio_id, week_start::text as week_start, fallback_fired, as_of, input_snapshot, input_sha256, raw_output, validation, target_weights, fallback_reason, model_id from public.kestrel_decisions where id = $1", [id]);
      const d = r[0];
      if (!d) return null;
      const t = await ro<{ id: string; decision_id: string; portfolio_id: string; at: Date; ticker: string; side: Trade["side"]; shares: string; price: string; notional: string; commission: string }>(
        p,
        "select id::text, decision_id::text, portfolio_id, at, ticker, side, shares, price, notional, commission from public.kestrel_trades where decision_id = $1 order by ticker",
        [id],
      );
      return {
        decision: {
          id: d.id, runId: d.run_id, arm: d.arm, portfolioId: d.portfolio_id, weekStart: d.week_start, fallbackFired: d.fallback_fired, asOf: iso(d.as_of)!, inputSnapshot: d.input_snapshot,
          inputSha256: d.input_sha256, rawOutput: d.raw_output, validation: d.validation ?? { ok: false, errors: ["No validation recorded."] }, targetWeights: d.target_weights ?? {}, fallbackReason: d.fallback_reason, modelId: d.model_id,
        },
        trades: t.map((x) => ({ id: x.id, decisionId: x.decision_id, portfolioId: x.portfolio_id, at: iso(x.at)!, ticker: x.ticker, side: x.side, shares: num(x.shares), price: num(x.price), notional: num(x.notional), commission: num(x.commission) })),
      };
    },
    freezeChecks: async () =>
      (await ro<{ day: string; checked_at: Date; committed: FreezeValues; running: FreezeValues }>(p, "select day::text as day, checked_at, committed, running from public.kestrel_freeze_checks order by day")).map((r) => ({
        day: r.day,
        checkedAt: iso(r.checked_at)!,
        committed: r.committed,
        running: r.running,
      })),
    committedFreeze: async () => {
      // The file in the repo first (the committed text itself); the values stored at the start otherwise.
      const e = await experiment();
      if (e) {
        const file = readPrereg(path.join(repoRoot(), e.preregPath));
        if (file) return file.values;
      }
      const r = await ro<{ model_id: string; prompt_hashes: Record<string, string>; config_hash: string }>(p, "select model_id, prompt_hashes, config_hash from public.kestrel_experiment order by created_at limit 1");
      return r[0] ? { modelId: r[0].model_id, promptHashes: r[0].prompt_hashes ?? {}, configHash: r[0].config_hash } : null;
    },
    runningFreeze: async () => {
      const r = await ro<{ model_id: string; prompt_hashes: Record<string, string>; config_hash: string }>(
        p,
        "select model_id, prompt_hashes, config_hash from public.kestrel_runs where model_id is not null and config_hash is not null order by started_at desc limit 1",
      );
      return r[0] ? { modelId: r[0].model_id, promptHashes: r[0].prompt_hashes ?? {}, configHash: r[0].config_hash } : null;
    },
    freshness: async (nowMs) => freshnessThroughAsOf(nowMs),
    deviations: async () =>
      (await ro<{ id: string; at: Date; type: Deviation["type"]; description: string; author_id: string | null; author_email: string | null }>(p, "select id::text, at, type, description, author_id::text, author_email from public.kestrel_deviations order by at")).map((r) => ({
        id: r.id,
        at: iso(r.at)!,
        type: r.type,
        description: r.description,
        authorId: r.author_id,
        authorEmail: r.author_email,
      })),
    statusEvents: async () =>
      (await ro<{ id: string; at: Date; status: StatusEvent["status"]; reason: string; author_email: string | null; deviation_id: string }>(p, "select id::text, at, status, reason, author_email, deviation_id::text from public.kestrel_status_events order by at")).map((r) => ({
        id: r.id,
        at: iso(r.at)!,
        status: r.status,
        reason: r.reason,
        authorEmail: r.author_email,
        deviationId: r.deviation_id,
      })),
    setStatus: async ({ status, reason, viewer }) => {
      await p.query("select public.kestrel_set_status($1, $2, $3, $4)", [status, reason, viewer.userId, viewer.email]);
    },
    addDeviation: async ({ type, description, viewer }) => {
      await p.query("select public.kestrel_add_deviation($1, $2, $3, $4)", [type, description, viewer.userId, viewer.email]);
    },
    claimAlert: async (key, kind, message) => {
      const r = await p.query<{ claimed: boolean }>("select public.kestrel_claim_alert($1, $2, $3) as claimed", [key, kind, message]);
      return Boolean(r.rows[0]?.claimed);
    },
  };
}

/** Each source's newest record readable now, read through the asOf reader with now as the cutoff. */
async function freshnessThroughAsOf(nowMs: number): Promise<FreshnessReading[]> {
  const data = asOfLayer();
  const asOf = new Date(nowMs).toISOString();
  const today = nyDay(nowMs);
  const out: FreshnessReading[] = [];
  const base = (id: FreshnessReading["source"]) => {
    const s = SOURCES.find((x) => x.id === id)!;
    return { source: id, label: s.label, cadence: s.cadence };
  };
  let prices: string | null = null;
  let news: string | null = null;
  let filing: string | null = null;
  if (data) {
    try {
      prices = await data.lastBarDay("SPY", addDays(today, -14), today, asOf);
    } catch {
      prices = null;
    }
    try {
      // The impacts the agents read (high and mid); a day back, then a week when a kind has none.
      for (const days of [1, 7]) {
        const last = await data.lastStoryAt({ from: new Date(nowMs - days * 86_400_000).toISOString(), asOf, impacts: ["high", "mid"] });
        news ??= last.news;
        filing ??= last.filing;
        if (news && filing) break;
      }
    } catch {
      // Left as no data.
    }
  }
  const reader = (name: string) => (data ? name : null);
  out.push({ ...base("prices"), reader: reader("asof.ts lastBarDay (SPY)"), lastAt: null, lastDay: prices });
  out.push({ ...base("filings"), reader: reader("asof.ts lastStoryAt (filings, impact high and mid)"), lastAt: filing, lastDay: null });
  out.push({ ...base("news"), reader: reader("asof.ts lastStoryAt (news, impact high and mid)"), lastAt: news, lastDay: null });
  out.push({ ...base("options"), reader: null, lastAt: null, lastDay: null });
  out.push({ ...base("insiders"), reader: null, lastAt: null, lastDay: null });
  out.push({ ...base("short_interest"), reader: null, lastAt: null, lastDay: null });
  return out;
}

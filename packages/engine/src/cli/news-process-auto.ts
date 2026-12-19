/**
 * News processing, automatic (apps/web/lib/news/process/auto.ts): every
 * story classified after the cutover with high impact is processed once,
 * here in the GitHub Actions job (not the Netlify background function),
 * through the same claim and pipeline as the "Process" click. Step zero
 * runs first, so follow-ups of older events cost about $0.001 and skip the
 * model analysis; a story of an event already analyzed reuses it (dedupe.ts).
 * Then the Message Batches steps (batch.ts): collect ended batches, queue
 * mid impact stories on members' tickers nobody opened within the hour,
 * submit the queue (backfills included) as one batch. No step waits.
 *
 *   pnpm --filter @falcon/engine run news-process-auto [-- options]
 *     --dry-run            list what would be processed; no claim, no model call
 *     --file-store         use the development file store (packages/engine/.cache/news-process)
 *                          instead of public.news_processing (local tests)
 *     --from <iso>         cutover override (default auto.ts AUTO_FROM or NEWS_PROCESS_AUTO_FROM)
 *     --max-age-hours <n>  oldest story taken (default 24)
 *     --cap <usd>          daily cap for automatic processing (default NEWS_PROCESS_AUTO_DAILY_CAP_USD or $40)
 *     --limit <n>          most stories this run (default 40)
 *     --concurrency <n>    stories in flight (default 2)
 *     --max-minutes <n>    stop starting new stories after this long (default 8)
 *     --no-batch           skip the Message Batches steps
 *   pnpm --filter @falcon/engine run news-process-auto -- backfill --from <iso> --to <iso> [--impact high,mid] [--limit <n>] [--dry-run]
 *     queues older stories never processed for the next run's batch (half price)
 *   pnpm --filter @falcon/engine run news-process-auto -- reprocess --story <id> [--max-usd <n>] [--dry-run]
 *     admin only: analyzes one story already processed again, as a new attempt that supersedes the
 *     newest done one (kept as history; readers take the newest, migration 20261223); the same-event
 *     reuse is off. Refused when the story's last done attempt cost more than --max-usd (default 0.50).
 *   pnpm --filter @falcon/engine run news-process-auto -- estimate
 *     read-only: mid and high stories per New York day over the last 3 days
 *
 * Prints one summary line (processed, follow-up, failed, skipped by cap,
 * too old) and appends it to the job summary when GITHUB_STEP_SUMMARY is
 * set. Secrets: DATABASE_URL, ANTHROPIC_API_KEY (environment or
 * apps/web/.env.local).
 */

import fs from "node:fs";
import { env } from "../env.ts";
import { createPool } from "../news/store.ts";
import { AUTO_CONCURRENCY, AUTO_MAX_AGE_HOURS, AUTO_PER_RUN, autoDailyCap, autoFrom, autoSummaryLine, runAuto } from "../../../../apps/web/lib/news/process/auto.ts";
import { FileProcessStore, PgProcessStore, defaultFileDir, processTablesExist } from "../../../../apps/web/lib/news/process/store.ts";
import type { AutoAttempt } from "../../../../apps/web/lib/news/process/auto.ts";
import type { ReprocessAttempt } from "../../../../apps/web/lib/news/process/store.ts";
import { PROCESS_MODEL, PROCESS_PROMPT_VERSION } from "../../../../apps/web/lib/news/process/types.ts";

// The pipeline is loaded at run time by path, never imported statically: a static import pulls run.ts and the
// website's Desk modules behind it ("@/" paths, extensionless imports, @falcon/backtest/data) into the engine's
// type check, about 90 errors. Typed by auto.ts AutoAttempt, which run.ts checks itself against.
const RUN_MODULE = "../../../../apps/web/lib/news/process/run.ts";
// batch.ts imports run.ts, so it is loaded the same way; typed by BatchModule.
const BATCH_MODULE = "../../../../apps/web/lib/news/process/batch.ts";
type BatchModule = {
  liveBatchDeps: (pool: unknown, apiKey: string, log: (l: string) => void) => unknown;
  runBatchSteps: (deps: unknown, opts: { dryRun?: boolean }) => Promise<unknown>;
  batchSummaryLine: (s: unknown) => string;
  queueBackfill: (pool: unknown, opts: { from: string; to: string; impacts: string[]; limit: number; dryRun?: boolean }) => Promise<number>;
};

const log = (l: string) => console.log(l);
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const num = (name: string, d: number) => {
  const v = Number(arg(name));
  return Number.isFinite(v) && arg(name) !== undefined ? v : d;
};

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const key = env("ANTHROPIC_API_KEY");
  if (key && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = key;
  const pool = createPool(url, 4);
  try {
    if (process.argv.includes("estimate")) {
      const { rows } = await pool.query<{ day: string; impact: string; n: string }>(
        `with l as (select distinct on (story_id) story_id, impact, status from public.news_classifications order by story_id, created_at desc)
         select (s.event_at at time zone 'America/New_York')::date::text as day, l.impact, count(*)::text as n
           from l join public.news_stories s on s.id = l.story_id
          where l.status = 'ok' and l.impact in ('mid', 'high') and s.event_at > now() - interval '3 days'
          group by 1, 2 order by 1, 2`,
      );
      for (const r of rows) log(`${r.day} ${r.impact} ${r.n}`);
      return;
    }
    if (process.argv.includes("backfill")) {
      const from = arg("from");
      const to = arg("to") ?? new Date().toISOString();
      if (!from) throw new Error("backfill needs --from <iso>");
      const batch = (await import(BATCH_MODULE)) as BatchModule;
      const n = await batch.queueBackfill(pool, { from, to, impacts: (arg("impact") ?? "high,mid").split(","), limit: num("limit", 500), dryRun: process.argv.includes("--dry-run") });
      log(`[news-process-auto] backfill ${process.argv.includes("--dry-run") ? "would queue" : "queued"} ${n} stories for the next batch`);
      return;
    }
    if (process.argv.includes("reprocess")) {
      const storyId = arg("story");
      if (!storyId || !/^(news|filing):\d{1,20}$/.test(storyId)) throw new Error("reprocess needs --story news:<id> or filing:<id>");
      if (!(await processTablesExist(pool))) throw new Error("the processing tables are missing");
      // The estimate is the story's last done attempt's own cost (news_processing.cost_usd, the pipeline's usage accounting).
      const { rows } = await pool.query<{ id: string; attempt: number; cost_usd: number }>(
        `select id::text as id, attempt, cost_usd from public.news_processing where story_id = $1 and status = 'done' order by attempt desc limit 1`,
        [storyId],
      );
      const last = rows[0];
      if (!last) throw new Error(`${storyId} has no done attempt to reprocess (use the normal processing)`);
      const maxUsd = num("max-usd", 0.5);
      log(`[news-process-reprocess] ${storyId}: supersedes attempt ${last.attempt} (id ${last.id}), estimate $${Number(last.cost_usd).toFixed(4)}, limit $${maxUsd.toFixed(2)}`);
      if (Number(last.cost_usd) > maxUsd) throw new Error(`estimate over the limit; nothing claimed`);
      if (process.argv.includes("--dry-run")) return;
      const store = new PgProcessStore(pool);
      const row = await store.reprocess({ storyId, model: PROCESS_MODEL, promptVersion: PROCESS_PROMPT_VERSION });
      if (!row) throw new Error(`${storyId}: not claimed (a reprocess of it is already live)`);
      const { processAttempt } = (await import(RUN_MODULE)) as { processAttempt: ReprocessAttempt };
      const out = await processAttempt(store, row.id, { pool, trigger: "manual", log, sameEvent: null });
      const cost = (await pool.query<{ cost_usd: number }>(`select cost_usd from public.news_processing where id = $1`, [row.id])).rows[0]?.cost_usd ?? 0;
      log(`[news-process-reprocess] ${storyId}: attempt ${row.attempt} (id ${row.id}) ${out}, cost $${Number(cost).toFixed(4)}`);
      if (out !== "done") process.exitCode = 1;
      return;
    }
    const fileStore = process.argv.includes("--file-store");
    if (!fileStore && !(await processTablesExist(pool))) {
      log("[news-process-auto] the processing tables are missing (migration 20261209 not applied); nothing to do");
      return;
    }
    const store = fileStore ? new FileProcessStore(defaultFileDir()) : new PgProcessStore(pool);
    const { processAttempt } = (await import(RUN_MODULE)) as { processAttempt: AutoAttempt };
    const summary = await runAuto(
      { pool, store, log, process: (id) => processAttempt(store, id, { pool, trigger: "auto", log }) },
      {
        from: arg("from") ?? autoFrom(),
        cap: num("cap", autoDailyCap()),
        maxAgeHours: num("max-age-hours", AUTO_MAX_AGE_HOURS),
        perRun: num("limit", AUTO_PER_RUN),
        concurrency: num("concurrency", AUTO_CONCURRENCY),
        maxMs: num("max-minutes", 8) * 60_000,
        dryRun: process.argv.includes("--dry-run"),
      },
    );
    const line = autoSummaryLine(summary);
    log(line);
    if (!fileStore && !process.argv.includes("--no-batch")) {
      if (!process.env.ANTHROPIC_API_KEY) log("[news-process-batch] ANTHROPIC_API_KEY is not set; batch steps skipped");
      else {
        const batch = (await import(BATCH_MODULE)) as BatchModule;
        log(batch.batchSummaryLine(await batch.runBatchSteps(batch.liveBatchDeps(pool, process.env.ANTHROPIC_API_KEY, log), { dryRun: process.argv.includes("--dry-run") })));
      }
    }
    if (summary.skippedCap.high > 0) console.log(`::warning title=Auto-processing cap reached::${summary.skippedCap.high} high impact stories skipped (cap $${summary.capUsd.toFixed(2)} a day).`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### News auto-processing\n\n| processed | follow-up | failed | skipped by cap (high / mid) | too old | next run | spent | last 24 h / cap |\n|---|---|---|---|---|---|---|---|\n| ${summary.processed} | ${summary.followUps} | ${summary.failed} | ${summary.skippedCap.high} / ${summary.skippedCap.mid} | ${summary.skippedOld} | ${summary.leftForNextRun} | $${summary.spentUsd.toFixed(4)} | $${summary.spentLast24hUsd.toFixed(2)} / $${summary.capUsd.toFixed(2)} |\n`,
      );
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`[news-process-auto] failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

/**
 * News processing, automatic (apps/web/lib/news/process/auto.ts): every
 * story classified after the cutover with impact mid or high is processed
 * once, here in the GitHub Actions job (not the Netlify background
 * function), through the same claim and pipeline as the "Process" click.
 * Step zero runs first, so follow-ups of older events cost about $0.001
 * and skip the model analysis.
 *
 *   pnpm --filter @falcon/engine run news-process-auto [-- options]
 *     --dry-run            list what would be processed; no claim, no model call
 *     --file-store         use the development file store (packages/engine/.cache/news-process)
 *                          instead of public.news_processing (local tests)
 *     --from <iso>         cutover override (default auto.ts AUTO_FROM or NEWS_PROCESS_AUTO_FROM)
 *     --max-age-hours <n>  oldest story taken (default 24)
 *     --cap <usd>          daily cap for automatic processing (default NEWS_PROCESS_AUTO_DAILY_CAP_USD or $10)
 *     --limit <n>          most stories this run (default 40)
 *     --concurrency <n>    stories in flight (default 2)
 *     --max-minutes <n>    stop starting new stories after this long (default 8)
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
import type { ProcessStore } from "../../../../apps/web/lib/news/process/store.ts";

// The pipeline is loaded at run time by path: the engine's type check stays out of the website's Desk modules
// (they use the website's "@/" paths), which run.ts reaches.
type ProcessAttempt = (store: ProcessStore, id: string, deps: { pool: import("pg").Pool; trigger: "auto"; log: (l: string) => void }) => Promise<"done" | "failed" | "skipped">;
const RUN_MODULE = "../../../../apps/web/lib/news/process/run.ts";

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
    const fileStore = process.argv.includes("--file-store");
    if (!fileStore && !(await processTablesExist(pool))) {
      log("[news-process-auto] the processing tables are missing (migration 20261209 not applied); nothing to do");
      return;
    }
    const store = fileStore ? new FileProcessStore(defaultFileDir()) : new PgProcessStore(pool);
    const { processAttempt } = (await import(RUN_MODULE)) as { processAttempt: ProcessAttempt };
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
    if (summary.skippedCap.high + summary.skippedCap.mid > 0) console.log(`::warning title=Auto-processing cap reached::${summary.skippedCap.high} high and ${summary.skippedCap.mid} mid stories skipped (cap $${summary.capUsd.toFixed(2)} a day).`);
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

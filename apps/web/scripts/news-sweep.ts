/**
 * Fills public.news_items from this machine: walks the US universe at the
 * Finnhub rate until Ctrl+C, resuming from the shared cursor.
 *
 *   pnpm --filter web news:sweep              # 50 calls a minute
 *   NEWS_SWEEP_RATE=30 pnpm --filter web news:sweep
 *   pnpm --filter web news:sweep --dry-run    # one batch of 6 calls, nothing written
 *
 * Calls split into tiers as in production (lib/news/schedule.ts; the same
 * NEWS_SWEEP_HOT / _WARM / _MARKET_EVERY / _HOT_MINUTES settings), the tail
 * taking what is left of the rate.
 *
 * --dry-run reads only: no lease (it runs beside the production sweeper),
 * no writes, and NEWS_SWEEP_DRY_CALLS calls (default 6, at most 15, since the
 * production sweeper shares the Finnhub minute). It logs each call and the
 * articles production has not stored yet.
 *
 * Needs Node 22.18 or newer (runs this TypeScript file directly) and
 * FINNHUB_API_KEY plus DATABASE_URL in apps/web/.env.local.
 *
 * The production sweeper (netlify/functions/news-sweep.mts) uses the same key
 * and cursor. While this runs it holds the lease, so the Netlify runs skip
 * themselves and the two never call Finnhub at once; it waits for a Netlify
 * run in progress to finish before it starts. Ctrl+C frees the lease and
 * Netlify takes over at the next minute.
 */
import os from "node:os";
import { readSplit } from "../lib/news/schedule.ts";
import { createNewsPool, releaseLease, sweepBatch } from "../lib/news/store.ts";

const key = process.env.FINNHUB_API_KEY?.trim();
const url = process.env.DATABASE_URL;
if (!key || !url) {
  console.error("Set FINNHUB_API_KEY and DATABASE_URL in apps/web/.env.local");
  process.exit(1);
}

const rate = Math.max(1, Math.min(55, Number(process.env.NEWS_SWEEP_RATE) || 50));
const owner = `local:${os.hostname()}:${process.pid}`;
const pool = createNewsPool(url, 2);
const stop = new AbortController();
const stamp = () => new Date().toLocaleTimeString();
const log = (line: string) => console.log(`${stamp()}  ${line}`);

const onStop = () => {
  if (stop.signal.aborted) process.exit(130);
  log("Stopping after the current call (Ctrl+C again to quit now)");
  stop.abort();
};
process.on("SIGINT", onStop);
process.on("SIGTERM", onStop);

if (process.argv.includes("--dry-run")) {
  const calls = Math.max(1, Math.min(15, Number(process.env.NEWS_SWEEP_DRY_CALLS) || 6));
  try {
    const r = await sweepBatch(pool, key, {
      owner,
      leaseMs: 45_000,
      maxCalls: calls,
      budgetMs: 10_000,
      intervalMs: 40,
      concurrency: 3,
      waitOnLimit: false,
      split: readSplit(process.env, calls),
      dryRun: true,
      log,
    });
    log(JSON.stringify(r));
  } finally {
    await pool.end().catch(() => undefined);
  }
  process.exit(0);
}

log(`Sweeping at ${rate} calls a minute as ${owner}`);
const split = readSplit(process.env, rate);
let tick = Math.floor(Date.now() / 60_000);
const totals = { calls: 0, symbols: 0, articles: 0, rateLimited: 0, errors: 0 };
let waiting = "";
try {
  while (!stop.signal.aborted) {
    const r = await sweepBatch(pool, key, {
      owner,
      leaseMs: 120_000,
      maxCalls: rate,
      budgetMs: Number.POSITIVE_INFINITY,
      intervalMs: Math.ceil(60_000 / rate),
      waitOnLimit: true,
      split,
      tick: tick++,
      signal: stop.signal,
      log,
    });
    if (r.heldBy) {
      const note = `Waiting for ${r.heldBy.owner} to finish`;
      if (waiting !== note) log(note);
      waiting = note;
      await new Promise((res) => setTimeout(res, 5000));
      continue;
    }
    waiting = "";
    totals.calls += r.calls;
    totals.symbols += r.symbols;
    totals.articles += r.articles;
    totals.rateLimited += r.rateLimited;
    totals.errors += r.errors;
    log(
      `${r.priority} priority and ${r.symbols} tail symbols up to ${r.lastSymbol ?? "-"} of ${r.universe}, ${r.articles} articles saved` +
        (r.rateLimited ? `, ${r.rateLimited} rate limited` : "") +
        (r.errors ? `, ${r.errors} errors` : "") +
        (r.pruned ? `, ${r.pruned} old rows pruned` : "") +
        `  (total ${totals.symbols} symbols, ${totals.articles} articles, ${totals.rateLimited} rate limited)`,
    );
    if (r.stoppedBy === "auth" || r.stoppedBy === "lease") break;
  }
} finally {
  await releaseLease(pool, owner).catch(() => undefined);
  await pool.end().catch(() => undefined);
  log(`Stopped. ${totals.calls} calls, ${totals.symbols} symbols, ${totals.articles} articles saved`);
}

import { releaseFilingLease, sweepFilings } from "../../lib/news/filings.ts";
import { createNewsPool, releaseLease, sweepBatch } from "../../lib/news/store.ts";
import { readSplit } from "../../lib/news/schedule.ts";
import { logSystemError } from "../../lib/system-errors.ts";

/**
 * Netlify scheduled function, every minute, running two sweeps side by side:
 *
 * - News: company news into public.news_items (lib/news/store.ts), every
 *   minute. At most NEWS_SWEEP_PER_RUN Finnhub calls (default 40, at most 50)
 *   in one burst: 8 in flight, starts 40 ms apart (25 a second, under
 *   Finnhub's 30), so the sweeper stays near 40 calls a minute, under the
 *   free plan's 60, and stops early when x-ratelimit-remaining runs low. The
 *   calls split into tiers (lib/news/schedule.ts): a market-wide feed every
 *   third minute, 16 hot symbols (members' tickers, earnings, recent IPOs,
 *   the busiest names; every hot name about every 6 minutes), 14 warm ones
 *   (the S&P 500, about every 40 minutes) and the rest for the alphabetical
 *   walk over the whole ~5,500-symbol universe (a pass in about 9.5 hours).
 *   NEWS_SWEEP_HOT, NEWS_SWEEP_WARM, NEWS_SWEEP_MARKET_EVERY (0: no market
 *   feed) and NEWS_SWEEP_HOT_MINUTES change the split.
 * - Filings: SEC EDGAR's latest-filings feeds for 8-K, 6-K, Schedule 13D,
 *   registration, prospectus, merger and tender-offer filings, one missing
 *   EDGAR daily index (backfill and gap healing over the last 90 days) and
 *   enrichment of pending filings into public.news_filings
 *   (lib/news/filings.ts), on even minutes, so an 8-K reaches the news flow
 *   about 3 minutes after EDGAR. EDGAR requests start FILINGS_SWEEP_GAP_MS
 *   apart (default 150 ms, under 7 a second; SEC's ceiling is 10) with
 *   Falcon's declared User-Agent; a feed request unanswered after 2 seconds
 *   gets one hedged copy and gives up at 4.5 (EDGAR answers a few requests
 *   in 5 to 13 seconds at random), so the feeds take about 1 to 6.5 seconds;
 *   requests stop starting after 10 seconds and the rest stays pending for
 *   the next run.
 *
 * Netlify bills a function's wall time (1024 MB, the only size on this plan),
 * so nothing here sleeps to pace calls: both sweeps burst, and running them in
 * one invocation overlaps their waits on the network. A quiet run takes about
 * 3 seconds. Runs stay well under 15 seconds: the old 22-second news runs drew
 * a second invocation about 15 seconds in (Netlify retrying a run it took as
 * stalled), which found the lease held and exited.
 *
 * Each sweep skips itself while a local `pnpm --filter web news:sweep` or
 * `filings:sweep` holds its lease, so the two never call the same API at
 * once. NEWS_SWEEP_DISABLED=1 or FILINGS_SWEEP_DISABLED=1 in Netlify pauses
 * one of them.
 *
 * Scheduled functions run only on the published production deploy.
 */

type Outcome = Record<string, unknown> & { error?: string };

async function news(url: string): Promise<Outcome> {
  const key = process.env.FINNHUB_API_KEY?.trim();
  if (process.env.NEWS_SWEEP_DISABLED === "1") return { skipped: "disabled" };
  if (!key) return { skipped: "missing FINNHUB_API_KEY" };

  const perRun = Math.max(1, Math.min(50, Number(process.env.NEWS_SWEEP_PER_RUN) || 40));
  const owner = `netlify:${Math.random().toString(36).slice(2, 8)}`;
  // One connection for the whole sweep.
  const pool = createNewsPool(url, 1);
  try {
    const result = await sweepBatch(pool, key, {
      owner,
      leaseMs: 45_000,
      maxCalls: perRun,
      budgetMs: 10_000,
      intervalMs: 40,
      concurrency: 8,
      waitOnLimit: false,
      split: readSplit(process.env, perRun),
      log: (line) => console.log(`[news-sweep] ${line}`),
    });
    if (!result.heldBy) await releaseLease(pool, owner);
    console.log(`[news-sweep] ${JSON.stringify(result)}`);
    return result;
  } catch (err) {
    await releaseLease(pool, owner).catch(() => undefined);
    console.error(`[news-sweep] failed: ${err instanceof Error ? err.message : String(err)}`);
    await logSystemError("news-sweep", err, { route: "netlify:news-sweep (news)" });
    return { error: "sweep failed" };
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function filings(url: string): Promise<Outcome> {
  if (process.env.FILINGS_SWEEP_DISABLED === "1") return { skipped: "disabled" };
  if (new Date().getUTCMinutes() % 2 !== 0) return { skipped: "odd minute" };

  const gapMs = Math.max(120, Number(process.env.FILINGS_SWEEP_GAP_MS) || 150);
  const owner = `netlify:${Math.random().toString(36).slice(2, 8)}`;
  // One connection for the whole sweep: the enrich workers' queries are short.
  const pool = createNewsPool(url, 1);
  try {
    const result = await sweepFilings(pool, {
      owner,
      leaseMs: 45_000,
      budgetMs: 10_000,
      gapMs,
      live: true,
      indexDays: 1,
      workers: 3,
      log: (line) => console.log(`[filings-sweep] ${line}`),
    });
    if (!result.heldBy) await releaseFilingLease(pool, owner);
    console.log(`[filings-sweep] ${JSON.stringify(result)}`);
    return result;
  } catch (err) {
    await releaseFilingLease(pool, owner).catch(() => undefined);
    console.error(`[filings-sweep] failed: ${err instanceof Error ? err.message : String(err)}`);
    await logSystemError("news-sweep", err, { route: "netlify:news-sweep (filings)" });
    return { error: "sweep failed" };
  } finally {
    await pool.end().catch(() => undefined);
  }
}

export default async function handler(): Promise<Response> {
  const url = process.env.DATABASE_URL;
  if (!url) return Response.json({ skipped: "missing DATABASE_URL" });
  const [n, f] = await Promise.all([news(url), filings(url)]);
  // Always 200: a failure is logged above, and an error status could make Netlify re-run the whole invocation.
  return Response.json({ news: n, filings: f });
}

export const config = {
  schedule: "* * * * *",
};

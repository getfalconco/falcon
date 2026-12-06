/**
 * News processing: scores the claims and hypotheses of processed stories
 * (public.news_claims, migration 20261209_news_processing.sql) once their
 * window has closed, into public.news_claim_outcomes. No model call.
 *
 *   pnpm --filter @falcon/engine run news-process-score [-- --dry-run]
 *       Every claim without an outcome whose window (from the first NYSE
 *       open after it was made, window_sessions long) ends on or before the
 *       last session prices_daily holds: the stock's buy-and-hold return
 *       (prices_daily, splits applied, listing cuts honored) minus its
 *       sector ETF's (Yahoo daily bars), and whether its sign is the claimed
 *       direction (apps/web/lib/news/process/claims.ts scoreClaim, the news
 *       outcomes' measure code). Rows are inserted once and never updated.
 *       --dry-run prints them and writes nothing.
 *   pnpm --filter @falcon/engine run news-process-score -- ready
 *       Prints ready=1 when the processing tables exist (the workflow
 *       applies the migrations only when not).
 *
 * Run by the news-classify workflow (started every 15 minutes by the
 * Ticker). Secrets: DATABASE_URL (environment or apps/web/.env.local).
 */

import path from "node:path";
import { env } from "../env.ts";
import { ENGINE_ROOT } from "../http.ts";
import { createPool, lastPriceDate, readSplitsAndListings, readStockBars, type DayBar } from "../news/store.ts";
import { fetchEtfBars, windowSessions } from "../news/measure.ts";
import { scoreClaim } from "../../../../apps/web/lib/news/process/claims.ts";

const log = (l: string) => console.log(l);

type ClaimRow = { id: string; ticker: string; direction: "positive" | "negative"; window_sessions: number; starts_after: Date; etf: string };

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const pool = createPool(url, 2);
  try {
    const { rows: ready } = await pool.query<{ t: string | null }>(`select to_regclass('public.news_claim_outcomes')::text as t`);
    if (process.argv.includes("ready")) {
      log(`ready=${ready[0]?.t ? 1 : 0}`);
      return;
    }
    if (!ready[0]?.t) {
      log("news-process-score: the processing tables are missing (migration 20261209 not applied); nothing to score");
      return;
    }
    const dry = process.argv.includes("--dry-run");
    if (dry) await pool.query("set default_transaction_read_only = on");
    const last = await lastPriceDate(pool);
    if (!last) return log("news-process-score: prices_daily is empty");
    const { rows } = await pool.query<ClaimRow>(
      `select c.id::text as id, c.ticker, c.direction, c.window_sessions, c.starts_after, c.etf
         from public.news_claims c left join public.news_claim_outcomes o on o.claim_id = c.id
        where o.claim_id is null order by c.id`,
    );
    const due = rows.filter((r) => windowSessions(r.starts_after.toISOString(), r.window_sessions, last));
    log(`news-process-score: ${rows.length} claims unscored, ${due.length} with a closed window (prices through ${last})`);
    if (!due.length) return;
    const from = due.map((r) => r.starts_after.toISOString().slice(0, 10)).sort()[0]!;
    const tickers = [...new Set(due.map((r) => r.ticker))];
    const toMap = (m: Map<string, DayBar[]>) => new Map([...m].map(([t, bars]) => [t, new Map(bars.map((b) => [b.date, b]))]));
    const stockBars = toMap(await readStockBars(pool, tickers, from, last));
    const { splits, listings } = await readSplitsAndListings(pool, tickers);
    const etfBars = await fetchEtfBars([...new Set(due.map((r) => r.etf))], from, last, path.join(ENGINE_ROOT, ".cache", "news-classify", "etf"), log);
    let written = 0;
    for (const r of due) {
      const o = scoreClaim({
        claim: { ticker: r.ticker, direction: r.direction, windowSessions: r.window_sessions, startsAfter: r.starts_after.toISOString(), etf: r.etf },
        lastDate: last,
        stockBars: stockBars.get(r.ticker.replace(/-/g, ".")),
        etfBars: etfBars.get(r.etf),
        splits,
        listings,
      });
      if (!o) continue;
      log(`  claim ${r.id} ${r.ticker} ${r.direction}: ${o.status}${o.abnormalReturn !== null ? ` abnormal ${(o.abnormalReturn * 100).toFixed(2)}% ${o.hit ? "hit" : "miss"}` : ""} (${o.entryDate} to ${o.exitDate})`);
      if (dry) continue;
      const res = await pool.query(
        `insert into public.news_claim_outcomes (claim_id, entry_date, exit_date, stock_return, etf_return, abnormal_return, hit, status, price_source)
         values ($1, $2::date, $3::date, $4, $5, $6, $7, $8, $9) on conflict (claim_id) do nothing`,
        [r.id, o.entryDate, o.exitDate, o.stockReturn, o.etfReturn, o.abnormalReturn, o.hit, o.status, "prices_daily+splits; etf yahoo split-adjusted"],
      );
      written += res.rowCount ?? 0;
    }
    log(`news-process-score: ${dry ? "dry run, nothing written" : `${written} outcome rows written`}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`news-process-score failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

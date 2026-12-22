/**
 * Applies the data migrations (the stored Sightings cards, the Ripple judge-once store and forward ledger, options store and spend ledger, daily prices and splits, scoreboard matchups, the track-record guards, reused-ticker listing starts, locked earnings forecasts, the prices quarantine, the earnings calendar, the market calendar events, the Attention page's Wikipedia pageviews, FINRA short interest, the chokepoint AIS nowcast, news classification, news processing, the News table's label filter index, the System Health error log, news claim scores, link history and candidate links, the Today brief's immutable store, the admin audit log, dropping the retired admin_invites table, the News Process Message Batches queue, the Falcon Fund's kept tables (fund_docs, fund_trades), the portfolio cost basis columns, the Analyst Office's tables and job queue, the Today feed's Realtime publication, the Twin's own-portfolio build columns, Falcon Duo's opt-in, pause and reset (its switch), and the Kestrel experiment's append-only tables), in order, to the Supabase database
 * in DATABASE_URL (from the environment or apps/web/.env.local). The SQL is
 * idempotent (create/add ... if not exists), so the daily workflow runs it
 * before every run.
 *
 *   pnpm --filter @falcon/engine run migrate
 *   pnpm --filter @falcon/engine run migrate -- --only 20261215_today_briefs.sql   # registered files named only
 */

import fs from "node:fs";
import path from "node:path";
import { env } from "../src/env.ts";
import { ENGINE_ROOT } from "../src/http.ts";
import { runSql } from "../src/supabase.ts";

const DIR = path.resolve(ENGINE_ROOT, "..", "..", "apps", "web", "supabase", "migrations");
const FILES = [
  "20261112_sightings_cards.sql",
  "20261113_sightings_cards_stale.sql",
  "20261117_ripple_judgments.sql",
  "20261118_ripple_ledger.sql",
  "20261119_options_daily.sql",
  "20261120_prices_daily.sql",
  "20261122_forecast_matchups.sql",
  "20261129_track_record_no_delete.sql",
  "20261130_prices_listings.sql",
  "20261130_earnings_forecasts.sql",
  "20261201_prices_daily_quarantine.sql",
  "20261202_earnings_calendar.sql",
  "20261203_calendar_events.sql",
  "20261204_attention.sql",
  "20261205_short_interest.sql",
  "20261206_chokepoint_ais.sql",
  "20261208_news_classifications.sql",
  "20261209_news_processing.sql",
  "20261210_news_label_filter.sql",
  "20261211_system_errors.sql",
  "20261212_news_claim_scores.sql",
  "20261213_news_link_history.sql",
  "20261214_news_candidate_links.sql",
  "20261215_news_candidate_link_flags.sql",
  "20261215_today_briefs.sql",
  "20261216_news_impact_rule.sql",
  "20261217_news_time_corrections.sql",
  "20261218_admin_audit_log.sql",
  "20261219_drop_admin_invites.sql",
  "20261221_news_process_batches.sql",
  "20261222_falcon_fund.sql",
  "20261223_news_process_reprocess.sql",
  "20261224_portfolio_cost_basis.sql",
  "20261226_analyst_office.sql",
  "20261227_feed_items_realtime.sql",
  "20261228_twin_own_portfolio.sql",
  "20261229_twin_opt_in.sql",
  "20261230_office_config.sql",
  "20261231_kestrel_ops.sql",
];

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  // `-- --only a.sql,b.sql`: apply just those registered files (a newly approved migration alone).
  const i = process.argv.indexOf("--only");
  const only = i >= 0 ? new Set((process.argv[i + 1] ?? "").split(",").map((x) => x.trim()).filter(Boolean)) : null;
  if (only) for (const f of only) if (!FILES.includes(f)) throw new Error(`${f} is not registered in scripts/migrate.ts`);
  for (const name of only ? FILES.filter((f) => only.has(f)) : FILES) {
    await runSql(url, fs.readFileSync(path.join(DIR, name), "utf8"));
    console.log(`applied ${name}`);
  }
}

main().catch((err) => {
  // pg errors can carry the connection string in some messages; print only the message class and code.
  const e = err as { code?: string; message?: string };
  const msg = (e.message ?? String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
  console.error(`migration failed${e.code ? ` (${e.code})` : ""}: ${msg}`);
  process.exit(1);
});

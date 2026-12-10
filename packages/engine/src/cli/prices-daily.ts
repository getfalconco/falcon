/**
 * Daily stock prices for the whole universe (src/prices/daily.ts): Databento
 * EQUS.SUMMARY ohlcv-1d bars into Supabase public.prices_daily, for
 * /api/prices and the Desk tools.
 *
 *   pnpm --filter @falcon/engine run prices-daily                          # sessions of the last 10 days not stored yet
 *   pnpm --filter @falcon/engine run prices-daily -- --backfill            # every session since 2024-07-01 not stored yet
 *   pnpm --filter @falcon/engine run prices-daily -- --backfill --from 2025-01-02 --to 2025-06-30
 *   pnpm --filter @falcon/engine run prices-daily -- --price-only          # get_cost only, nothing bought or written
 *   pnpm --filter @falcon/engine run prices-daily -- --tickers NVDA,AMD
 *   (the universe, prices/universe.ts: the filing graph's companies and link ends, every ticker of a stored
 *   story, classification, claim or calendar event, plus the SPDR sector ETFs and SPY, prices/daily.ts BENCHMARK_ETFS)
 *   pnpm --filter @falcon/engine run prices-daily -- --redetect          # split detection over every stored bar again (free)
 *
 * Needs DATABENTO_API_KEY and DATABASE_URL (environment or apps/web/.env.local).
 * Exit code 0 whenever the job ran, even when a cap or Databento billing
 * stopped it (the summary says so; in Actions a warning annotation too);
 * 1 only when it could not start (no key, no database).
 */

import { env } from "../env.ts";
import { loadGraph } from "../graph.ts";
import { universeTickers } from "../options/daily.ts";
import { pgOptionsStore } from "../options/store.ts";
import { pricesUniverse, redetectSplits, runPrices } from "../prices/daily.ts";
import { pgPricesStore } from "../prices/store.ts";
import { graphTickers, loadPitEdges, mergeUniverse, readStoryTickers } from "../prices/universe.ts";

const inActions = process.env.GITHUB_ACTIONS === "true";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      out[a.slice(2)] = next;
      i++;
    } else out[a.slice(2)] = true;
  }
  return out;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const priceOnly = args["price-only"] === true;
  const mode = args.backfill === true || args.backfill === "true" ? "backfill" : "daily";
  const from = typeof args.from === "string" && DATE.test(args.from) ? args.from : undefined;
  const to = typeof args.to === "string" && DATE.test(args.to) ? args.to : undefined;
  const title = mode === "daily" ? "Daily prices" : "Prices backfill";

  const max = typeof args.max === "string" ? Number(args.max) : undefined;
  let tickers: string[];
  if (typeof args.tickers === "string") {
    tickers = args.tickers.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean);
    if (max !== undefined) tickers = tickers.slice(0, Math.max(0, Math.floor(max) || 0));
  } else {
    // The graph, every story and calendar ticker, and the benchmark ETFs (prices/universe.ts).
    const fromGraph = graphTickers(loadGraph(), loadPitEdges());
    let fromStories: string[] = [];
    const url = env("DATABASE_URL");
    if (url) {
      try {
        const r = await readStoryTickers(url);
        fromStories = r.tickers;
        console.log(`prices-${mode}: universe: ${universeTickers(loadGraph()).length} graph companies, ${r.tickers.length} story and calendar tickers (${Object.entries(r.counts).map(([k, n]) => `${k} ${n}`).join(", ")})${r.failed.length ? `; unreadable: ${r.failed.join(", ")}` : ""}`);
      } catch (err) {
        console.log(`prices-${mode}: story tickers unreadable (${(err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160)}); graph only`);
      }
    }
    tickers = pricesUniverse(mergeUniverse(fromGraph, fromStories), max);
  }

  if (!env("DATABENTO_API_KEY")) {
    console.log(`prices-${mode}: DATABENTO_API_KEY is not set; nothing to do`);
    if (inActions) console.log(`::warning title=${title}::DATABENTO_API_KEY is not set; no prices today.`);
    return 1;
  }
  const databaseUrl = env("DATABASE_URL");
  if (!databaseUrl && !priceOnly) {
    console.log(`prices-${mode}: DATABASE_URL is not set; the store and the spend ledger live in Supabase`);
    return 1;
  }
  const store = databaseUrl ? pgPricesStore(databaseUrl) : null;
  const ledger = databaseUrl ? pgOptionsStore(databaseUrl) : null;
  if (args.redetect === true && store) {
    try {
      const found = await redetectSplits(store);
      console.log(`prices: ${found.length} splits detected over every stored bar (hand-entered rows kept)`);
      for (const s of found) console.log(`  ${s.ticker} ${s.date} x${s.ratio}  ${s.detail}`);
      return 0;
    } finally {
      await store.close();
      await ledger?.close();
    }
  }
  try {
    const s = await runPrices({ store, ledger, tickers, mode, from, to, priceOnly, log: (l) => console.log(l) });
    console.log(s.line);
    if (inActions) {
      const msg = s.line.replace(/\r?\n/g, " ");
      if (s.accountError) console.log(`::warning title=Databento refused (billing?)::${s.accountError}. ${msg}`);
      else if (s.stopped) console.log(`::warning title=${title} stopped early::${msg}`);
      else console.log(`::notice title=${title}::${msg}`);
      for (const l of s.listings) console.log(`::warning title=Reused ticker? ${l.ticker}::${l.status === "cut" ? "Bars before" : "Flagged for review, bars kept before"} ${l.listedFrom}: ${l.detail}. Check and edit public.prices_listings.`);
      const summaryFile = process.env.GITHUB_STEP_SUMMARY;
      if (summaryFile) {
        const fs = await import("node:fs");
        fs.appendFileSync(summaryFile, `### ${title}\n\n${msg}\n`);
      }
    }
    return 0;
  } finally {
    await store?.close();
    await ledger?.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    const msg = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
    console.error(`prices failed: ${msg}`);
    if (inActions) console.log(`::warning title=Prices failed::${msg.slice(0, 300)}`);
    process.exit(1);
  },
);

/**
 * The market calendar's daily refresh (GitHub Actions,
 * .github/workflows/calendar-daily.yml): reads every scraped or parsed source
 * (calendar/sources.ts) and stores its events in public.calendar_events, one
 * public.calendar_refresh record per type (calendar/store.ts). Options
 * expirations are computed by the API and never stored.
 *
 *   pnpm --filter @falcon/engine run calendar-refresh
 *   pnpm --filter @falcon/engine run calendar-refresh -- --types macro,lockup
 *   pnpm --filter @falcon/engine run calendar-refresh -- --dry-run --out events.json
 *
 *   --types     earnings,macro,lockup,fda,dividend,index (default: all)
 *   --dry-run   read the sources, store nothing; print counts and samples
 *   --out FILE  also write every event as JSON
 *   --tickers   lock-ups for these tickers only (a quick check)
 *
 * Windows: earnings from 3 days back to EARNINGS_DAYS ahead, dividends to
 * DIVIDEND_DAYS ahead, macro as far as the agencies publish, lock-ups of the
 * IPOs of the last 380 days, PDUFA dates from filings of the last 200 days,
 * index changes from the stored news. A type whose sources all answered
 * also drops its stored rows in the window it no longer produced.
 *
 * Needs DATABASE_URL to store (and for index changes and news_filings);
 * FINNHUB_API_KEY optional (adds Finnhub's IPO list to EDGAR's). A source
 * failure is logged; the run never stops for it. Exit 1 only when nothing
 * could be read at all.
 */

import fs from "node:fs";
import { env } from "../env.ts";
import { loadGraph } from "../graph.ts";
import { universeTickers } from "../options/daily.ts";
import { addDays } from "../study/abnormal.ts";
import { nyDate } from "../study/earnings-events.ts";
import { STORED_TYPES, compareEvents, type MarketEvent, type StoredType } from "../calendar/events.ts";
import { sp500 } from "../calendar/scope.ts";
import { fetchDividends, fetchEarnings, fetchIndexChanges, fetchLockups, fetchMacro, fetchPdufa, type SourceResult } from "../calendar/sources.ts";
import { writeEvents, writeRefresh, type Queryable } from "../calendar/store.ts";

export const EARNINGS_DAYS = 75;
export const DIVIDEND_DAYS = 60;
/** Events kept from this many days back (a month view of the current month is complete). */
export const KEEP_BACK_DAYS = 31;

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

const redact = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const dry = args["dry-run"] === true;
  const types = (typeof args.types === "string" ? args.types.split(",").map((t) => t.trim()) : [...STORED_TYPES]).filter((t): t is StoredType => (STORED_TYPES as readonly string[]).includes(t));
  const onlyTickers = typeof args.tickers === "string" ? args.tickers.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean) : null;
  const today = nyDate(Date.now());
  const log = (l: string) => console.log(`calendar-refresh: ${l}`);

  const databaseUrl = env("DATABASE_URL");
  let db: (Queryable & { end: () => Promise<void> }) | null = null;
  if (databaseUrl) {
    const pg = (await import("pg")).default;
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl);
    const client = new pg.Client({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false } });
    try {
      await client.connect();
      // A dry run only reads (news_items, news_filings).
      if (dry) await client.query("set default_transaction_read_only = on");
      db = client;
    } catch (err) {
      log(`database unavailable (${redact(err instanceof Error ? err.message : String(err)).slice(0, 160)}); nothing is stored`);
    }
  } else log("DATABASE_URL is not set; nothing is stored, index changes skipped");

  const windows: Record<StoredType, { from: string; to: string }> = {
    earnings: { from: addDays(today, -3), to: addDays(today, EARNINGS_DAYS) },
    dividend: { from: addDays(today, -3), to: addDays(today, DIVIDEND_DAYS) },
    macro: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    lockup: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    fda: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
    index: { from: addDays(today, -KEEP_BACK_DAYS), to: addDays(today, 800) },
  };
  const finnhub = env("FINNHUB_API_KEY");
  const run: Record<StoredType, () => Promise<SourceResult>> = {
    macro: () => fetchMacro(),
    dividend: () => fetchDividends(windows.dividend.from, windows.dividend.to),
    fda: () => fetchPdufa(today, db),
    lockup: () => fetchLockups(today, finnhub, onlyTickers),
    earnings: () => {
      let names: string[] = [];
      try {
        names = universeTickers(loadGraph());
      } catch {
        // The graph file is optional here: the S&P 500 and the calendars' own listings still cover it.
      }
      return fetchEarnings([...new Set([...sp500(), ...names])].sort(), windows.earnings.from, windows.earnings.to);
    },
    index: () => fetchIndexChanges(db),
  };

  const all: MarketEvent[] = [];
  let anyRead = false;
  for (const type of types) {
    const started = Date.now();
    let got: SourceResult;
    try {
      got = await run[type]();
    } catch (err) {
      got = { events: [], problems: [`${type}: ${err instanceof Error ? err.message : String(err)}`], counts: {} };
    }
    const w = windows[type];
    const events = got.events.filter((e) => e.date >= w.from && e.date <= w.to).sort(compareEvents);
    if (events.length) anyRead = true;
    all.push(...events);
    const ok = got.problems.length === 0;
    let where = dry ? "dry run, not stored" : "not stored (no database)";
    if (db && !dry) {
      try {
        // Lock-ups for a few tickers are a check: never prune the others. Index changes come from 14 days of news: never prune.
        const prune = ok && events.length && !onlyTickers && type !== "index" ? w : null;
        const res = await writeEvents(db, type, events, started, prune);
        const rec = await writeRefresh(db, { type, ok, window_from: w.from, window_to: w.to, counts: { ...got.counts, stored: res.rows }, problems: got.problems }, started);
        where = res.stored && rec ? `${res.rows} stored, ${res.pruned} pruned` : "not stored (public.calendar_events does not exist; apply the migration)";
      } catch (err) {
        where = `not stored (${redact(err instanceof Error ? err.message : String(err)).slice(0, 160)})`;
      }
    }
    const counts = Object.entries(got.counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
    log(`${type}: ${events.length} events in ${w.from}..${w.to} (${counts}); ${where}; ${((Date.now() - started) / 1000).toFixed(1)}s${got.problems.length ? `; problems: ${got.problems.slice(0, 3).join("; ")}` : ""}`);
    if (dry || args.samples === true) {
      for (const e of events.slice(0, 3)) log(`  ${e.date} ${e.timeLabel ?? ""} ${e.title} [${e.status}] ${e.sourceUrl ?? ""}`);
    }
  }
  if (typeof args.out === "string") {
    fs.writeFileSync(args.out, JSON.stringify(all, null, 1));
    log(`wrote ${all.length} events to ${args.out}`);
  }
  await db?.end().catch(() => undefined);
  return anyRead ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`calendar-refresh failed: ${redact(err instanceof Error ? err.message : String(err))}`);
    process.exit(1);
  },
);

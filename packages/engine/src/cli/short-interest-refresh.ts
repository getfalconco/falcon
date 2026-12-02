/**
 * The Short Interest page's refresh (GitHub Actions,
 * .github/workflows/short-interest.yml): FINRA consolidated short interest
 * for exchange-listed securities, with days to cover and percent of SEC
 * shares outstanding (short-interest/math.ts), into public.short_interest.
 *
 *   pnpm --filter @falcon/engine run short-interest-refresh
 *   pnpm --filter @falcon/engine run short-interest-refresh -- --periods 4
 *   pnpm --filter @falcon/engine run short-interest-refresh -- --json
 *
 *   --periods N    settlement dates looked at, newest first (default 24, about
 *                  a year: FINRA keeps one rolling year online)
 *   --dates A,B    these settlement dates only
 *   --force        fetch dates already stored too (default: only missing
 *                  dates, plus the two latest, which FINRA can revise)
 *   --json [FILE]  write the latest date's records to a local JSON cache
 *                  instead of the database (default
 *                  packages/engine/.cache/short-interest/latest.json; the
 *                  website reads it in development when the table is missing)
 *
 * About 3 FINRA requests per date (5000 rows each, OTC left out at FINRA)
 * plus 10 SEC frames requests per run. Exit 1 when every date failed. Needs
 * DATABASE_URL unless --json.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { env } from "../env.ts";
import { ENGINE_ROOT, SEC_USER_AGENT } from "../http.ts";
import { loadReference, settlementRecords } from "../short-interest/build.ts";
import { finraSettlementDates } from "../short-interest/sources.ts";
import { readLastCloses, storedDates, upsertRecords } from "../short-interest/store.ts";

export const LOCAL_CACHE = path.join(ENGINE_ROOT, ".cache", "short-interest", "latest.json");
const REVISIT = 2;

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
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const jsonFile = args.json ? (typeof args.json === "string" ? path.resolve(args.json) : LOCAL_CACHE) : null;
  const periods = Number(args.periods ?? 24);
  if (!Number.isInteger(periods) || periods < 1 || periods > 26) throw new Error("--periods is a whole number from 1 to 26");
  const today = new Date().toISOString().slice(0, 10);

  let pool: pg.Pool | null = null;
  const url = env("DATABASE_URL");
  if (url) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2 });
  } else if (!jsonFile) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local); use --json for a local cache");

  // FINRA's dates (one rolling year online).
  const available = await finraSettlementDates(addDays(today, -400), today);
  if (!available.length) throw new Error("FINRA listed no settlement dates");
  let dates = available.slice(-periods);
  if (typeof args.dates === "string") {
    const want = new Set(args.dates.split(",").map((s) => s.trim()));
    dates = available.filter((d) => want.has(d));
  }
  if (jsonFile) dates = dates.slice(-1);

  const stored = pool && !jsonFile ? await storedDates(pool) : new Map<string, number>();
  if (stored === null) throw new Error("public.short_interest is missing: apply migration 20261205_short_interest.sql (pnpm --filter @falcon/engine run migrate)");
  const revisit = new Set(dates.slice(-REVISIT));
  const todo = args.force || jsonFile ? dates : dates.filter((d) => !stored.has(d) || revisit.has(d));
  console.log(`FINRA settlement dates ${dates[0]} to ${dates.at(-1)} (${dates.length}); fetching ${todo.length}: ${todo.join(", ") || "none"}`);
  if (!todo.length) {
    await pool?.end();
    return;
  }

  // Our tickers (prices_daily) help spell FINRA's symbols (BRKB is BRK-B).
  let extra: string[] = [];
  if (pool) {
    try {
      extra = [...(await readLastCloses(pool, 30)).keys()];
    } catch (err) {
      console.warn(`prices_daily not read: ${redact(err instanceof Error ? err.message : String(err))}`);
    }
  }
  const ref = await loadReference(today, { months: 24, extraTickers: extra, userAgent: process.env.SEC_EDGAR_USER_AGENT?.trim() || SEC_USER_AGENT });
  for (const p of ref.problems) console.warn(`SEC frames ${p}`);
  console.log(`SEC: ${ref.cikOf.size} tickers, shares outstanding for ${ref.shares.size} filers`);

  let ok = 0;
  let failed = 0;
  for (const date of todo) {
    const started = Date.now();
    try {
      const records = await settlementRecords(date, ref, pool);
      if (!records.length) throw new Error("no rows");
      if (jsonFile) {
        fs.mkdirSync(path.dirname(jsonFile), { recursive: true });
        fs.writeFileSync(jsonFile, JSON.stringify({ generatedAt: new Date().toISOString(), date, rows: records }));
        console.log(`wrote ${records.length} rows for ${date} to ${jsonFile}`);
      } else {
        await upsertRecords(pool!, records);
        const withPct = records.filter((r) => r.pct !== null).length;
        const withDtc = records.filter((r) => r.dtc !== null).length;
        console.log(`${date}: ${records.length} rows (days to cover ${withDtc}, % of shares ${withPct}) in ${((Date.now() - started) / 1000).toFixed(1)} s`);
      }
      ok++;
    } catch (err) {
      failed++;
      console.error(`${date} failed: ${redact(err instanceof Error ? err.message : String(err))}`);
    }
  }
  await pool?.end();
  console.log(`done: ${ok} dates stored, ${failed} failed`);
  if (ok === 0 && failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(redact(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});

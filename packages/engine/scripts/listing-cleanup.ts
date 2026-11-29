/**
 * node --import tsx scripts/listing-cleanup.ts            # dry run (default): read only, prints what would change
 * node --import tsx scripts/listing-cleanup.ts --apply    # writes (needs migration 20261130_prices_listings.sql)
 *
 * Reused tickers: removes another security's bars from public.prices_daily.
 * Databento EQUS.SUMMARY keys bars by raw symbol, so a symbol that changed
 * hands carries its earlier holder's prices (SPCX was an ETF until
 * 2026-04-06; SpaceX listed under it on 2026-06-12). The tickers and listing
 * starts below were confirmed by scripts/listing-audit.ts and by hand
 * (evidence in each `detail`).
 *
 * --apply, in one transaction:
 *   1. upserts each CONFIRMED ticker into public.prices_listings (status
 *      'cut', source 'manual'), REVIEW ones with status 'review' (applied
 *      to nothing; kept for the record), so readers and the prices job
 *      ignore and never store the old bars again;
 *   2. deletes the prices_daily rows dated before the listing start, after
 *      writing them to out/listing-cleanup-<time>.csv (the backup);
 *   3. deletes prices_splits rows before the listing start (splits the
 *      detector found in the other security's bars).
 * The dry run prints the same counts with SELECTs only (a read-only
 * session) and lists the stored rows the polluted bars fed: historical_events
 * reactions computed from them and the earnings forecast_matchups whose
 * trailing reactions include those (both read only: forecast_matchups and
 * options_daily refuse deletes by design and are never touched here).
 *
 * DATABASE_URL from the environment or apps/web/.env.local.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { env } from "../src/env.ts";
import { ENGINE_ROOT } from "../src/http.ts";
import type { Listing } from "../src/prices/listings.ts";
import { PRICES_DATA_START } from "../src/prices/daily.ts";

export type CleanupEntry = Pick<Listing, "ticker" | "listedFrom" | "detail">;

/** Confirmed: the bars before `listedFrom` are another security's. */
export const CONFIRMED: readonly CleanupEntry[] = [
  {
    ticker: "SPCX",
    listedFrom: "2026-06-12",
    detail:
      "SpaceX IPO 2026-06-12 (Finnhub IPO calendar and profile2; SEC CIK 1181412 S-1 2026-05-20, 424B 2026-06-12; Nasdaq Trader: Class A Common Stock). Bars until 2026-04-06 were an ETF's (close 21.98); 67-day gap, then 150 open on 522M shares.",
  },
  {
    ticker: "FIG",
    listedFrom: "2025-07-31",
    detail:
      "Figma IPO 2025-07-31 (Finnhub IPO calendar and profile2; SEC CIK 1579878 S-1 2025-07-01, 424B 2025-07-31). Bars until 2025-05-23 were a thinly traded fund's (about 2,500 shares a day near 21-24); 69-day gap.",
  },
  {
    ticker: "B",
    listedFrom: "2025-05-09",
    detail:
      "Barrick (SEC CIK 756894, formerly Barrick Gold, ticker GOLD) took B on 2025-05-09. Bars until 2025-01-24 were Barnes Group's (acquired by Apollo, delisted); 105-day gap, 47.48 to 19.04.",
  },
  {
    ticker: "CALY",
    listedFrom: "2026-01-16",
    detail:
      "Callaway Golf (SEC CIK 837465, renamed from Topgolf Callaway Brands 2026-01-07, formerly MODG) took CALY on 2026-01-16. Bars until 2024-10-09 were another security's (about 50, 5-12k shares a day); 464-day gap.",
  },
  {
    ticker: "ARIS",
    listedFrom: "2026-02-19",
    detail:
      "Aris Mining (SEC CIK 1964504, NYSE) took ARIS on 2026-02-19. Bars until 2025-10-14 were Aris Water Solutions' (acquired by Western Midstream, last day 10.7M shares); 128-day gap.",
  },
];

/** Flagged, not cut: the same issuer before and after, so the old bars may be kept. */
export const REVIEW: readonly CleanupEntry[] = [
  {
    ticker: "AZUL",
    listedFrom: "2026-06-01",
    detail:
      "Same issuer (SEC CIK 1432364): Azul's ADS left the NYSE on 2025-05-27 during Chapter 11 (close 0.50) and came back on 2026-06-01 (open 9.15) after the restructuring; 370-day gap. Cut only if the relisted ADS is treated as new equity.",
  },
];

export type EventRow = { id: string; ticker: string; event_date: string; price_source: string | null; flags: string[] | null; abn: number | null };
export type MatchupRow = { key: string; ticker: string; event_date: string; falcon_abs_pct: number | null };

/**
 * historical_events reactions computed from prices_daily bars of the earlier
 * holder: 'mixed' rows (Databento closes for the stock) whose day before the
 * event is inside the store and before the listing start. Pure.
 */
export function pollutedEvents(events: readonly EventRow[], entries: readonly CleanupEntry[]): EventRow[] {
  const cut = new Map(entries.map((e) => [e.ticker, e.listedFrom]));
  return events.filter((e) => {
    const from = cut.get(e.ticker);
    return from !== undefined && e.price_source === "mixed" && e.event_date > PRICES_DATA_START && e.event_date <= from;
  });
}

/**
 * Earnings matchups whose Falcon side (the mean |abnormal reaction| over up
 * to 8 earlier releases, scoreboard.ts trailingReactionAbsPct) includes a
 * polluted reaction. `events` are the ticker's earnings rows. Pure.
 */
export function matchupsUsing(polluted: readonly EventRow[], events: readonly EventRow[], matchups: readonly MatchupRow[], max = 8): Array<MatchupRow & { uses: string[] }> {
  const bad = new Set(polluted.map((e) => e.id));
  const out: Array<MatchupRow & { uses: string[] }> = [];
  for (const m of matchups) {
    if (m.falcon_abs_pct === null) continue;
    const prior = events
      .filter((e) => e.ticker === m.ticker && e.event_date < m.event_date && e.abn !== null && Number.isFinite(e.abn))
      .sort((a, b) => (a.event_date < b.event_date ? 1 : -1))
      .slice(0, max);
    const uses = prior.filter((e) => bad.has(e.id)).map((e) => `historical_events ${e.id} (${e.event_date})`);
    if (uses.length) out.push({ ...m, uses });
  }
  return out;
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const db = new pg.Client({
    connectionString: url,
    ssl: /@(localhost|127\.0\.0\.1)/.test(url) ? false : { rejectUnauthorized: false },
    ...(apply ? {} : { options: "-c default_transaction_read_only=on" }),
  });
  await db.connect();
  try {
    const all = [...CONFIRMED, ...REVIEW];
    const tickers = all.map((e) => e.ticker);
    console.log(apply ? "listing-cleanup: APPLY" : "listing-cleanup: dry run (read only; --apply writes)");
    console.log("");
    console.log("ticker  status  listed_from  prices_daily rows before  (dates)                    prices_splits before  kept from listing");
    let total = 0;
    for (const e of all) {
      const confirmed = CONFIRMED.includes(e);
      const px = (await db.query(`select count(*)::int as n, min(date)::text as a, max(date)::text as b from public.prices_daily where ticker = $1 and date < $2`, [e.ticker, e.listedFrom])).rows[0];
      const keep = (await db.query(`select count(*)::int as n from public.prices_daily where ticker = $1 and date >= $2`, [e.ticker, e.listedFrom])).rows[0];
      const sp = (await db.query(`select count(*)::int as n from public.prices_splits where ticker = $1 and date < $2`, [e.ticker, e.listedFrom])).rows[0];
      if (confirmed) total += px.n;
      console.log(
        `${e.ticker.padEnd(7)} ${(confirmed ? "cut" : "review").padEnd(7)} ${e.listedFrom}   ${String(px.n).padStart(6)}${confirmed ? "" : " (kept)"}`.padEnd(60) +
          `(${px.a ?? "-"} to ${px.b ?? "-"})`.padEnd(28) +
          `${String(sp.n).padStart(4)}                  ${keep.n}`,
      );
    }
    console.log(`\nprices_daily rows to delete: ${total} (confirmed tickers only)`);

    // What the polluted bars fed (read only).
    const ev = (
      await db.query(`select id::text as id, ticker, event_date::text as event_date, price_source, flags, abnormal_return_d0 as abn from public.historical_events where ticker = any($1::text[]) and event_kind = 'earnings' order by ticker, event_date`, [tickers])
    ).rows.map((r) => ({ ...r, abn: r.abn === null ? null : Number(r.abn) })) as EventRow[];
    const polluted = pollutedEvents(ev, all);
    const mu = (
      await db.query(`select key, ticker, split_part(key, ':', 3) as event_date, falcon_abs_pct from public.forecast_matchups where kind = 'earnings' and ticker = any($1::text[]) order by key`, [tickers])
    ).rows.map((r) => ({ ...r, falcon_abs_pct: r.falcon_abs_pct === null ? null : Number(r.falcon_abs_pct) })) as MatchupRow[];
    const direct = (await db.query(`select m.key, m.base_date::text as base from public.forecast_matchups m join unnest($1::text[], $2::date[]) as u(t, d) on m.ticker = u.t and m.base_date < u.d`, [all.map((e) => e.ticker), all.map((e) => e.listedFrom)])).rows;
    const using = matchupsUsing(polluted, ev, mu);
    console.log("\nStored rows computed from the earlier holder's bars (not changed by this script):");
    if (!polluted.length && !using.length && !direct.length) console.log("  none");
    for (const e of polluted) console.log(`  historical_events ${e.id}: ${e.ticker} ${e.event_date} (price_source ${e.price_source}, flags ${JSON.stringify(e.flags ?? [])}, abnormal d0 ${e.abn})`);
    for (const m of direct) console.log(`  forecast_matchups ${m.key}: base ${m.base} is before the listing start`);
    for (const m of using) console.log(`  forecast_matchups ${m.key}: Falcon's trailing mean (${m.falcon_abs_pct?.toFixed(2)}%) includes ${m.uses.join(", ")}`);

    if (!apply) return;
    const has = (await db.query(`select to_regclass('public.prices_listings') as t`)).rows[0].t;
    if (!has) throw new Error("public.prices_listings is missing: apply migration 20261130_prices_listings.sql first (pnpm --filter @falcon/engine run migrate)");
    const outDir = path.join(ENGINE_ROOT, "out");
    fs.mkdirSync(outDir, { recursive: true });
    const backup = path.join(outDir, `listing-cleanup-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
    const rows = (
      await db.query(
        `select p.ticker, p.date::text as date, p.open, p.high, p.low, p.close, p.volume::text as volume, p.source from public.prices_daily p
           join unnest($1::text[], $2::date[]) as u(t, d) on p.ticker = u.t and p.date < u.d order by p.ticker, p.date`,
        [CONFIRMED.map((e) => e.ticker), CONFIRMED.map((e) => e.listedFrom)],
      )
    ).rows;
    fs.writeFileSync(backup, ["ticker,date,open,high,low,close,volume,source", ...rows.map((r) => [r.ticker, r.date, r.open, r.high, r.low, r.close, r.volume, r.source].map(csvCell).join(","))].join("\n") + "\n");
    console.log(`\nbackup: ${backup} (${rows.length} rows)`);
    await db.query("begin");
    try {
      for (const e of all) {
        await db.query(
          `insert into public.prices_listings (ticker, listed_from, status, source, detail) values ($1, $2, $3, 'manual', $4)
             on conflict (ticker) do update set listed_from = excluded.listed_from, status = excluded.status, source = 'manual', detail = excluded.detail, updated_at = now()`,
          [e.ticker, e.listedFrom, CONFIRMED.includes(e) ? "cut" : "review", e.detail],
        );
      }
      let dp = 0;
      let ds = 0;
      for (const e of CONFIRMED) {
        dp += (await db.query(`delete from public.prices_daily where ticker = $1 and date < $2`, [e.ticker, e.listedFrom])).rowCount ?? 0;
        ds += (await db.query(`delete from public.prices_splits where ticker = $1 and date < $2`, [e.ticker, e.listedFrom])).rowCount ?? 0;
      }
      if (dp !== rows.length) throw new Error(`deleted ${dp} rows but backed up ${rows.length}; rolled back`);
      await db.query("commit");
      console.log(`applied: ${all.length} listing rows, ${dp} prices_daily rows and ${ds} prices_splits rows deleted`);
    } catch (err) {
      await db.query("rollback").catch(() => undefined);
      throw err;
    }
  } finally {
    await db.end().catch(() => undefined);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    const msg = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
    console.error(`listing-cleanup failed: ${msg}`);
    process.exit(1);
  });
}

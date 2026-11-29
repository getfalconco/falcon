/**
 * node --import tsx scripts/listing-cleanup.ts            # dry run (default): read only, prints what would change and the spot checks
 * node --import tsx scripts/listing-cleanup.ts --apply    # writes (needs migrations 20261130_prices_listings.sql and 20261201_prices_daily_quarantine.sql)
 *
 * Reused tickers: removes another security's bars from public.prices_daily.
 * Databento EQUS.SUMMARY keys bars by raw symbol, so a symbol that changed
 * hands carries its earlier holder's prices (SPCX was an ETF until
 * 2026-04-06; SpaceX listed under it on 2026-06-12). The tickers and listing
 * starts below were confirmed by scripts/listing-audit.ts and by hand
 * (evidence in each `evidence`). Each entry is either
 *   cut     the bars before `listedFrom` are another security's: they move
 *           to public.prices_daily_quarantine;
 *   adjust  the same issuer before and after (same SEC CIK), so the bars are
 *           kept and a manual prices_splits row (`ratio`, dated `listedFrom`)
 *           makes the old prices comparable; the readers already divide
 *           earlier prices by later split ratios (apps/web/lib/prices-api.ts).
 *
 * --apply, in one transaction:
 *   1. upserts each cut ticker into public.prices_listings (status 'cut',
 *      source 'manual'), so readers and the prices job ignore and never
 *      store the old bars again;
 *   2. copies every prices_daily row dated before a cut ticker's listing
 *      start into public.prices_daily_quarantine (the CSV backup in
 *      out/listing-cleanup-<time>.csv is written first, as before);
 *   3. spot-checks SPOT_CHECKS random cut tickers (all of them when there
 *      are fewer): the SEC still maps the ticker to the entry's CIK, and the
 *      first session per an independent source (Finnhub profile2 'ipo', or
 *      the issuer's SEC filing that names the first trading day under the
 *      ticker) equals the listing start. Any mismatch or unreachable source
 *      rolls everything back;
 *   4. checks that the rows quarantined in this transaction, the rows still
 *      to delete and the CSV backup all have the same count;
 *   5. only then deletes those rows from prices_daily (and checks the count
 *      again), and the prices_splits rows before a cut listing start
 *      (splits the detector found in the other security's bars);
 *   6. upserts the adjust entries' manual prices_splits rows.
 * The dry run prints the same counts with SELECTs only (a read-only
 * session), runs the spot checks (HTTP reads), and lists the stored rows the
 * polluted bars fed: historical_events reactions computed from them and the
 * earnings forecast_matchups whose trailing reactions include those (both
 * read only: forecast_matchups and options_daily refuse deletes by design and
 * are never touched here).
 *
 * DATABASE_URL and FINNHUB_API_KEY from the environment or apps/web/.env.local.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { env } from "../src/env.ts";
import { ENGINE_ROOT, SEC_USER_AGENT } from "../src/http.ts";
import { PRICES_DATA_START } from "../src/prices/daily.ts";
import { addDays, isNyseSession } from "../src/study/abnormal.ts";

/** How an independent source gives a cut ticker's first session. */
export type Verify =
  /** Finnhub /stock/profile2 'ipo' (an IPO under the ticker). */
  | { source: "finnhub-ipo" }
  /** The issuer's SEC filing (path under /Archives/edgar/data/<cik>/) whose sentence about trading under the ticker names the first day. */
  | { source: "sec-filing"; doc: string; label: string };

type Base = { ticker: string; listedFrom: string; cik: number; evidence: string };
export type CutEntry = Base & { action: "cut"; verify: Verify };
export type AdjustEntry = Base & { action: "adjust"; ratio: number };
export type CleanupEntry = CutEntry | AdjustEntry;

export const ENTRIES: readonly CleanupEntry[] = [
  {
    ticker: "SPCX",
    listedFrom: "2026-06-12",
    action: "cut",
    cik: 1181412,
    verify: { source: "finnhub-ipo" },
    evidence:
      "SpaceX IPO 2026-06-12 (Finnhub IPO calendar and profile2; SEC CIK 1181412 S-1 2026-05-20, 424B 2026-06-12; Nasdaq Trader: Class A Common Stock). Bars until 2026-04-06 were an ETF's (close 21.98); 67-day gap, then 150 open on 522M shares.",
  },
  {
    ticker: "FIG",
    listedFrom: "2025-07-31",
    action: "cut",
    cik: 1579878,
    verify: { source: "finnhub-ipo" },
    evidence:
      "Figma IPO 2025-07-31 (Finnhub IPO calendar and profile2; SEC CIK 1579878 S-1 2025-07-01, 424B 2025-07-31). Bars until 2025-05-23 were a thinly traded fund's (about 2,500 shares a day near 21-24); 69-day gap.",
  },
  {
    ticker: "B",
    listedFrom: "2025-05-09",
    action: "cut",
    cik: 756894,
    verify: { source: "sec-filing", doc: "000119312525113917/d33942dex991.htm", label: "6-K 2025-05-06, exhibit 99.1" },
    evidence:
      "Barrick (SEC CIK 756894, formerly Barrick Gold, ticker GOLD) took B on 2025-05-09 (6-K 2025-05-06: GOLD to B effective at the start of trading on May 9, 2025). Bars until 2025-01-24 were Barnes Group's (acquired by Apollo, delisted); 105-day gap, 47.48 to 19.04.",
  },
  {
    ticker: "CALY",
    listedFrom: "2026-01-16",
    action: "cut",
    cik: 837465,
    verify: { source: "sec-filing", doc: "000119312526014581/d77741d8k.htm", label: "8-K 2026-01-16" },
    evidence:
      "Callaway Golf (SEC CIK 837465, renamed from Topgolf Callaway Brands 2026-01-07, formerly MODG) took CALY on 2026-01-16 (8-K 2026-01-16). Bars until 2024-10-09 were another security's (about 50, 5-12k shares a day); 464-day gap.",
  },
  {
    ticker: "ARIS",
    listedFrom: "2026-02-19",
    action: "cut",
    cik: 1964504,
    verify: { source: "sec-filing", doc: "000175392626000336/g085137_ex99-1.htm", label: "6-K 2026-02-19, exhibit 99.1" },
    evidence:
      "Aris Mining (SEC CIK 1964504, NYSE American ARMN until it uplisted) took ARIS on the NYSE on 2026-02-19 (6-K 2026-02-19: began trading today under ARIS). Bars until 2025-10-14 were Aris Water Solutions' (acquired by Western Midstream, last day 10.7M shares); 128-day gap.",
  },
  {
    ticker: "AZUL",
    listedFrom: "2026-06-01",
    action: "adjust",
    cik: 1432364,
    // New ADSs per old ADS: 3 preferred x 75 common / 75 / 150,000 = 0.00002 common shares, at 2 common shares per ADS today.
    ratio: (3 * 75) / 75 / 150_000 / 2,
    evidence:
      "Kept and adjusted: the same issuer and the same ADS (SEC CIK 1432364 before and after; NYSE until 2025-05-27, OTC as AZULQ during Chapter 11, NYSE American from 2026-06-01, NYSE since July). " +
      "ADS ratio: one ADS was 3 preferred shares until 2026-01-02 (F-6EF 333-285238), then 50,000 preferred; each preferred became 75 common shares on 2026-01-15; one ADS became 500,000 common on 2026-02-11; " +
      "common shares were consolidated 75:1 on 2026-02-18 (ADSs too) and 150,000:1 on 2026-04-23, when one ADS became 2 common shares (F-6 POS 333-292373 of 2026-04-03, 6-K 2026-04-15, F-1/A 2026-06-09, 20-F 2025). " +
      "So one pre-restructuring ADS (3 preferred) is 3 x 75 / 75 / 150,000 = 0.00002 common shares today, 0.00001 of a current ADS: ratio 0.00001 (new ADSs per old ADS) dated 2026-06-01, the first session back. " +
      "Old prices divide by it (close 0.50 on 2025-05-27 becomes 50,000 per current ADS); the rest of the drop to 9.15 is the plan's dilution (debt converted to equity), a real loss for the old holders.",
  },
];

export const CUT: readonly CutEntry[] = ENTRIES.filter((e): e is CutEntry => e.action === "cut");
export const ADJUST: readonly AdjustEntry[] = ENTRIES.filter((e): e is AdjustEntry => e.action === "adjust");

/** Cut tickers spot-checked against an independent source before the delete. */
export const SPOT_CHECKS = 5;
/** prices_daily_quarantine.reason of this script's rows. */
export const QUARANTINE_REASON = "listing-cleanup: bar of another security under a reused ticker, dated before listing_start (evidence in prices_listings.detail)";

// ---------------------------------------------------------------- spot checks (pure)

/** The first NYSE session on or after `ymd`. Pure. */
export function firstSessionOnOrAfter(ymd: string): string {
  let d = ymd;
  for (let i = 0; i < 10 && !isNyseSession(d); i++) d = addDays(d, 1);
  return d;
}

/** `n` distinct entries picked at random (Fisher-Yates), or all of them, in their order, when there are `n` or fewer. Pure given `rand`. */
export function pickSpotChecks<T>(list: readonly T[], n = SPOT_CHECKS, rand: () => number = Math.random): T[] {
  if (list.length <= n) return [...list];
  const a = [...list];
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rand() * (a.length - i));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, n);
}

const CP1252: Record<number, string> = { 145: "‘", 146: "’", 147: "“", 148: "”", 150: "-", 151: "-", 160: " " };

/** Visible text of an HTML document, whitespace collapsed. Pure. */
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#8220;|&#x201c;|&ldquo;/gi, "“")
    .replace(/&#8221;|&#x201d;|&rdquo;/gi, "”")
    .replace(/&#8217;|&#x2019;|&rsquo;/gi, "’")
    .replace(/&quot;/gi, '"')
    // Numeric entities, with the Windows-1252 quotes EDGAR filings often use (&#147;GOLD&#148;).
    .replace(/&#(\d+);|&#x([0-9a-f]+);/gi, (_, d, h) => {
      const n = d ? Number(d) : parseInt(h, 16);
      return CP1252[n] ?? String.fromCharCode(n);
    })
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DATE_RE = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/g;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The dates (ISO) named in the sentences of `text` that mention trading under
 * `ticker`: the ticker in quotes ("B", “B”), after an exchange
 * prefix (NYSE: B) or after "symbol", in a sentence with trade/trading.
 * Pure.
 */
export function tradingDatesInText(text: string, ticker: string): string[] {
  const t = esc(ticker);
  const mention = new RegExp(`[“"‘']\\s*${t}\\s*[”"’']|\\b(?:NYSE(?: American)?|NYSE-A|Nasdaq|NASDAQ)\\s*:\\s*${t}\\b|\\bsymbol\\s+${t}\\b`);
  const out = new Set<string>();
  for (const s of text.split(/(?<=[.!?])\s+(?=[A-Z“"(])/)) {
    if (!mention.test(s) || !/\btrad(?:e|es|ed|ing)\b/i.test(s)) continue;
    for (const m of s.matchAll(DATE_RE)) {
      const mo = MONTHS[m[1]!.slice(0, 3).toLowerCase()]!;
      const day = Number(m[2]);
      if (day < 1 || day > 31) continue;
      out.add(`${m[3]}-${String(mo).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    }
  }
  return [...out].sort();
}

export type SpotCheck = { ticker: string; listedFrom: string; source: string; dates: string[]; sessions: string[]; ok: boolean; note: string };

/** Whether a source's dates put the first session on the listing start: at least one date, and every one's first session is it. Pure. */
export function judgeDates(listedFrom: string, dates: readonly string[]): { sessions: string[]; ok: boolean } {
  const sessions = [...new Set(dates.map(firstSessionOnOrAfter))].sort();
  return { sessions, ok: sessions.length > 0 && sessions.every((s) => s === listedFrom) };
}

/** What the spot checks read; live in liveSources(), faked in tests. */
export type Sources = {
  /** The CIK the SEC maps the ticker to today (company_tickers_exchange.json), null when none. */
  secCik(ticker: string): Promise<number | null>;
  /** Finnhub profile2 'ipo' (YYYY-MM-DD), null when none. */
  finnhubIpo(ticker: string): Promise<string | null>;
  /** The visible text of an SEC document, null when unreachable. */
  secDoc(cik: number, doc: string): Promise<string | null>;
};

/** Checks each entry against its independent source (see the header). Never throws: a failed read is a failed check. */
export async function runSpotChecks(entries: readonly CutEntry[], src: Sources): Promise<SpotCheck[]> {
  const out: SpotCheck[] = [];
  for (const e of entries) {
    const base = { ticker: e.ticker, listedFrom: e.listedFrom };
    const fail = (source: string, note: string): SpotCheck => ({ ...base, source, dates: [], sessions: [], ok: false, note });
    try {
      const cik = await src.secCik(e.ticker);
      if (cik !== e.cik) {
        out.push(fail("SEC company_tickers_exchange", `the SEC maps ${e.ticker} to CIK ${cik ?? "none"}, the entry says ${e.cik}`));
        continue;
      }
      if (e.verify.source === "finnhub-ipo") {
        const ipo = await src.finnhubIpo(e.ticker);
        if (!ipo) {
          out.push(fail("Finnhub profile2", "no ipo date (unreachable, no key, or none)"));
          continue;
        }
        const j = judgeDates(e.listedFrom, [ipo]);
        out.push({ ...base, source: "Finnhub profile2 ipo", dates: [ipo], ...j, note: `CIK ${cik}; ipo ${ipo}, first session ${j.sessions.join(", ")}` });
      } else {
        const label = `SEC ${e.verify.label} (CIK ${e.cik})`;
        const text = await src.secDoc(e.cik, e.verify.doc);
        if (!text) {
          out.push(fail(label, `unreachable: ${e.verify.doc}`));
          continue;
        }
        const dates = tradingDatesInText(text, e.ticker);
        const j = judgeDates(e.listedFrom, dates);
        out.push({ ...base, source: label, dates, ...j, note: dates.length ? `trading under ${e.ticker} from ${dates.join(", ")}, first session ${j.sessions.join(", ")}` : `no sentence names a trading date under ${e.ticker}` });
      }
    } catch (err) {
      out.push(fail(e.verify.source, `failed: ${err instanceof Error ? err.message : String(err)}`));
    }
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The live sources: SEC (with SEC_USER_AGENT, about 7 requests a second at most) and Finnhub (FINNHUB_API_KEY, one call every 1.5 s). */
export function liveSources(): Sources {
  let tickers: Map<string, number> | null = null;
  const secGet = async (url: string) => {
    await sleep(150);
    const res = await fetch(url, { headers: { "User-Agent": SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate" } });
    if (!res.ok) throw new Error(`SEC ${res.status} for ${url}`);
    return res;
  };
  return {
    async secCik(ticker) {
      if (!tickers) {
        const body = (await (await secGet("https://www.sec.gov/files/company_tickers_exchange.json")).json()) as { data: Array<[number, string, string, string]> };
        tickers = new Map();
        for (const [cik, , t] of body.data) if (!tickers.has(t)) tickers.set(t, cik);
      }
      return tickers.get(ticker) ?? null;
    },
    async finnhubIpo(ticker) {
      const key = env("FINNHUB_API_KEY");
      if (!key) return null;
      await sleep(1500);
      const res = await fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(ticker.replace(/-/g, "."))}`, { headers: { "X-Finnhub-Token": key } });
      if (!res.ok) return null;
      const p = (await res.json()) as { ipo?: string };
      return p.ipo && /^\d{4}-\d{2}-\d{2}$/.test(p.ipo) ? p.ipo : null;
    },
    async secDoc(cik, doc) {
      const res = await secGet(`https://www.sec.gov/Archives/edgar/data/${cik}/${doc}`).catch(() => null);
      return res ? htmlText(await res.text()) : null;
    },
  };
}

// ---------------------------------------------------------------- stored rows the polluted bars fed (pure)

export type EventRow = { id: string; ticker: string; event_date: string; price_source: string | null; flags: string[] | null; abn: number | null };
export type MatchupRow = { key: string; ticker: string; event_date: string; falcon_abs_pct: number | null };

/**
 * historical_events reactions computed from prices_daily bars of the earlier
 * holder: 'mixed' rows (Databento closes for the stock) whose day before the
 * event is inside the store and before the listing start. Pure.
 */
export function pollutedEvents(events: readonly EventRow[], entries: readonly Pick<CleanupEntry, "ticker" | "listedFrom">[]): EventRow[] {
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

// ---------------------------------------------------------------- the apply transaction

export type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }> };

/** The cut rows: prices_daily p joined to the cut list u(t, d) ($1 tickers, $2 listing starts). */
const CUT_JOIN = "join unnest($1::text[], $2::date[]) as u(t, d) on p.ticker = u.t and p.date < u.d";

export const SQL = {
  upsertListing: `insert into public.prices_listings (ticker, listed_from, status, source, detail) values ($1, $2, 'cut', 'manual', $3)
  on conflict (ticker) do update set listed_from = excluded.listed_from, status = 'cut', source = 'manual', detail = excluded.detail, updated_at = now()`,
  cutListingOf: "select ticker from public.prices_listings where status = 'cut' and ticker = any($1::text[])",
  quarantine: `insert into public.prices_daily_quarantine (ticker, date, open, high, low, close, volume, source, created_at, updated_at, quarantined_at, reason, listing_start)
  select p.ticker, p.date, p.open, p.high, p.low, p.close, p.volume, p.source, p.created_at, p.updated_at, now(), $3, u.d from public.prices_daily p ${CUT_JOIN}`,
  countQuarantinedNow: "select count(*)::int as n from public.prices_daily_quarantine where quarantined_at = now()",
  countToDelete: `select count(*)::int as n from public.prices_daily p ${CUT_JOIN}`,
  deletePrices: "delete from public.prices_daily p using unnest($1::text[], $2::date[]) as u(t, d) where p.ticker = u.t and p.date < u.d",
  deleteSplits: "delete from public.prices_splits s using unnest($1::text[], $2::date[]) as u(t, d) where s.ticker = u.t and s.date < u.d",
  upsertSplit: `insert into public.prices_splits (ticker, date, ratio, source, detail) values ($1, $2, $3, 'manual', $4)
  on conflict (ticker, date) do update set ratio = excluded.ratio, source = 'manual', detail = excluded.detail, updated_at = now()`,
} as const;

export type ApplyResult = { listings: number; quarantined: number; deleted: number; splitsDeleted: number; adjusted: number; checks: SpotCheck[] };

/**
 * The --apply transaction (steps 1 to 6 in the header) on an open client.
 * `backedUp` is the CSV backup's row count; `spotCheck` runs after the copy
 * and before the delete. Throws (after a rollback) on any failed check.
 */
export async function applyCleanup(
  db: Db,
  o: { cut: readonly CutEntry[]; adjust: readonly AdjustEntry[]; backedUp: number; spotCheck: () => Promise<SpotCheck[]>; log?: (s: string) => void },
): Promise<ApplyResult> {
  const log = o.log ?? (() => undefined);
  const tickers = o.cut.map((e) => e.ticker);
  const froms = o.cut.map((e) => e.listedFrom);
  await db.query("begin");
  try {
    const clash = (await db.query(SQL.cutListingOf, [o.adjust.map((e) => e.ticker)])).rows.map((r) => r.ticker as string);
    if (clash.length) throw new Error(`${clash.join(", ")} kept and adjusted here but cut in prices_listings; resolve that row first`);
    for (const e of o.cut) await db.query(SQL.upsertListing, [e.ticker, e.listedFrom, e.evidence]);
    // a. copy
    const quarantined = (await db.query(SQL.quarantine, [tickers, froms, QUARANTINE_REASON])).rowCount ?? 0;
    log(`quarantined ${quarantined} rows into prices_daily_quarantine`);
    // b. spot checks
    const checks = await o.spotCheck();
    const bad = checks.filter((c) => !c.ok);
    if (!checks.length && o.cut.length) throw new Error("no spot check ran; rolled back");
    if (bad.length) throw new Error(`spot check failed for ${bad.map((c) => `${c.ticker} (${c.note})`).join("; ")}; rolled back`);
    // c. counts
    const inQuarantine = Number((await db.query(SQL.countQuarantinedNow)).rows[0]?.n ?? -1);
    const toDelete = Number((await db.query(SQL.countToDelete, [tickers, froms])).rows[0]?.n ?? -1);
    if (!(quarantined === inQuarantine && inQuarantine === toDelete && toDelete === o.backedUp)) {
      throw new Error(`counts differ: inserted ${quarantined}, in quarantine ${inQuarantine}, to delete ${toDelete}, CSV backup ${o.backedUp}; rolled back`);
    }
    // d. delete
    const deleted = (await db.query(SQL.deletePrices, [tickers, froms])).rowCount ?? 0;
    if (deleted !== inQuarantine) throw new Error(`deleted ${deleted} rows but quarantined ${inQuarantine}; rolled back`);
    const splitsDeleted = (await db.query(SQL.deleteSplits, [tickers, froms])).rowCount ?? 0;
    for (const e of o.adjust) await db.query(SQL.upsertSplit, [e.ticker, e.listedFrom, e.ratio, e.evidence]);
    await db.query("commit");
    return { listings: o.cut.length, quarantined, deleted, splitsDeleted, adjusted: o.adjust.length, checks };
  } catch (err) {
    await db.query("rollback").catch(() => undefined);
    throw err;
  }
}

// ---------------------------------------------------------------- main

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function printChecks(checks: readonly SpotCheck[]): void {
  for (const c of checks) console.log(`  ${c.ok ? "ok      " : "MISMATCH"} ${c.ticker.padEnd(6)} cut ${c.listedFrom}  ${c.source}: ${c.note}`);
}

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
    const tickers = ENTRIES.map((e) => e.ticker);
    console.log(apply ? "listing-cleanup: APPLY" : "listing-cleanup: dry run (read only; --apply writes)");
    console.log("");
    console.log("ticker  action  listed_from  prices_daily rows before  (dates)                    prices_splits before  from listing on");
    let total = 0;
    for (const e of ENTRIES) {
      const cut = e.action === "cut";
      const px = (await db.query(`select count(*)::int as n, min(date)::text as a, max(date)::text as b from public.prices_daily where ticker = $1 and date < $2`, [e.ticker, e.listedFrom])).rows[0];
      const keep = (await db.query(`select count(*)::int as n from public.prices_daily where ticker = $1 and date >= $2`, [e.ticker, e.listedFrom])).rows[0];
      const sp = (await db.query(`select count(*)::int as n from public.prices_splits where ticker = $1 and date < $2`, [e.ticker, e.listedFrom])).rows[0];
      if (cut) total += px.n;
      console.log(
        `${e.ticker.padEnd(7)} ${e.action.padEnd(7)} ${e.listedFrom}   ${String(px.n).padStart(6)}${cut ? "" : " (kept)"}`.padEnd(60) +
          `(${px.a ?? "-"} to ${px.b ?? "-"})`.padEnd(28) +
          `${String(sp.n).padStart(4)}                  ${keep.n}`,
      );
    }
    for (const e of ADJUST) {
      const at = (await db.query(`select ratio, source from public.prices_splits where ticker = $1 and date = $2`, [e.ticker, e.listedFrom])).rows[0];
      console.log(`  ${e.ticker}: manual prices_splits ${e.listedFrom} ratio ${e.ratio} (earlier prices divided by it)${at ? `; stored now: ratio ${at.ratio} (${at.source})` : "; not stored yet"}`);
    }
    console.log(`\nprices_daily rows to quarantine and delete: ${total} (cut tickers only)`);

    // What the polluted bars fed (read only).
    const ev = (
      await db.query(`select id::text as id, ticker, event_date::text as event_date, price_source, flags, abnormal_return_d0 as abn from public.historical_events where ticker = any($1::text[]) and event_kind = 'earnings' order by ticker, event_date`, [tickers])
    ).rows.map((r) => ({ ...r, abn: r.abn === null ? null : Number(r.abn) })) as EventRow[];
    const polluted = pollutedEvents(ev, CUT);
    const mu = (
      await db.query(`select key, ticker, split_part(key, ':', 3) as event_date, falcon_abs_pct from public.forecast_matchups where kind = 'earnings' and ticker = any($1::text[]) order by key`, [tickers])
    ).rows.map((r) => ({ ...r, falcon_abs_pct: r.falcon_abs_pct === null ? null : Number(r.falcon_abs_pct) })) as MatchupRow[];
    const direct = (await db.query(`select m.key, m.base_date::text as base from public.forecast_matchups m join unnest($1::text[], $2::date[]) as u(t, d) on m.ticker = u.t and m.base_date < u.d`, [CUT.map((e) => e.ticker), CUT.map((e) => e.listedFrom)])).rows;
    const using = matchupsUsing(polluted, ev, mu);
    console.log("\nStored rows computed from the earlier holder's bars (not changed by this script):");
    if (!polluted.length && !using.length && !direct.length) console.log("  none");
    for (const e of polluted) console.log(`  historical_events ${e.id}: ${e.ticker} ${e.event_date} (price_source ${e.price_source}, flags ${JSON.stringify(e.flags ?? [])}, abnormal d0 ${e.abn})`);
    for (const m of direct) console.log(`  forecast_matchups ${m.key}: base ${m.base} is before the listing start`);
    for (const m of using) console.log(`  forecast_matchups ${m.key}: Falcon's trailing mean (${m.falcon_abs_pct?.toFixed(2)}%) includes ${m.uses.join(", ")}`);

    const picked = pickSpotChecks(CUT);
    const spotCheck = async () => {
      console.log(`\nSpot checks (${picked.length} of ${CUT.length} cut tickers: ${picked.map((e) => e.ticker).join(", ")}):`);
      const checks = await runSpotChecks(picked, liveSources());
      printChecks(checks);
      return checks;
    };

    if (!apply) {
      const checks = await spotCheck();
      const bad = checks.filter((c) => !c.ok).length;
      console.log(bad ? `\n--apply would abort: ${bad} spot check(s) failed` : `\nall spot checks match; --apply would quarantine and delete ${total} rows`);
      return;
    }

    const has = (await db.query(`select to_regclass('public.prices_listings') as l, to_regclass('public.prices_daily_quarantine') as q`)).rows[0];
    if (!has.l || !has.q) throw new Error("public.prices_listings or public.prices_daily_quarantine is missing: apply migrations 20261130_prices_listings.sql and 20261201_prices_daily_quarantine.sql first (pnpm --filter @falcon/engine run migrate)");
    const outDir = path.join(ENGINE_ROOT, "out");
    fs.mkdirSync(outDir, { recursive: true });
    const backup = path.join(outDir, `listing-cleanup-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
    const rows = (
      await db.query(
        `select p.ticker, p.date::text as date, p.open, p.high, p.low, p.close, p.volume::text as volume, p.source from public.prices_daily p ${CUT_JOIN} order by p.ticker, p.date`,
        [CUT.map((e) => e.ticker), CUT.map((e) => e.listedFrom)],
      )
    ).rows;
    fs.writeFileSync(backup, ["ticker,date,open,high,low,close,volume,source", ...rows.map((r) => [r.ticker, r.date, r.open, r.high, r.low, r.close, r.volume, r.source].map(csvCell).join(","))].join("\n") + "\n");
    console.log(`\nbackup: ${backup} (${rows.length} rows)`);
    const r = await applyCleanup(db, { cut: CUT, adjust: ADJUST, backedUp: rows.length, spotCheck, log: (s) => console.log(s) });
    console.log(`\napplied: ${r.listings} listing rows, ${r.quarantined} prices_daily rows quarantined and ${r.deleted} deleted, ${r.splitsDeleted} prices_splits rows deleted, ${r.adjusted} manual split(s) upserted`);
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

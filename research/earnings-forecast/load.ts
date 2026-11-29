/**
 * Data for the earnings move backtest. READ ONLY: one Postgres session in a
 * read-only transaction (SELECT only), plus SEC XBRL share counts for the
 * market-cap buckets (cached on disk by the engine's http.ts).
 *
 * Sources (all already in the repo's Supabase):
 *   historical_events   earnings releases (event_kind 'earnings'): filed_at (8-K
 *                       acceptance), event_date (first session that can react),
 *                       sector_etf, flags, stock_return_d0, abnormal_return_d0.
 *   options_daily       metrics.earnings_straddle of the daily job (15:45 New York
 *                       snapshot of the session before the reaction).
 *   forecast_matchups   kind 'earnings': the same straddle, bought for past
 *                       releases by packages/engine/scripts/backfill-straddle.ts
 *                       (same snapshot minute, same strike and expiry rule).
 *   prices_daily        Databento EQUS.SUMMARY unadjusted daily bars (raw closes).
 *   prices_splits       detected and manual share splits.
 */

import { createRequire } from "node:module";
import { env } from "../../packages/engine/src/env.ts";
import { secGet } from "../../packages/engine/src/http.ts";
import { addDays, isNyseSession, isNyseEarlyClose } from "../../packages/engine/src/study/abnormal.ts";
import { SECTOR_ETF, nextSession, prevSession } from "../../packages/engine/src/study/earnings-events.ts";
import type { HistMove, Target } from "./model.ts";

const require = createRequire(new URL("../../packages/engine/package.json", import.meta.url));
const pg = require("pg") as typeof import("pg");

export type Timing = "BMO" | "AMC" | "intraday" | "non_session";

/** One in-window earnings event with everything the report and the CSV need. */
export type Event = Target & {
  reportDate: string;
  timing: Timing;
  filedAt: string;
  accession: string;
  sectorEtf: string | null;
  method: "straddle" | null;
  implySource: "options_daily" | "backfill" | null;
  expiry: string | null;
  dte: number | null;
  strike: number | null;
  spot: number | null;
  abnormal: number | null;
  rawSigned: number | null;
  mcap: number | null;
  mcapBucket: string;
  status: string;
};

export type Dataset = {
  events: Event[];
  history: HistMove[];
  windowStart: string;
  windowEnd: string;
  lastPrice: string;
  dedupedSameDay: number;
  straddlesOutsideWindow: number;
  log: string[];
};

const ETF_SECTOR = Object.fromEntries(Object.entries(SECTOR_ETF).map(([s, e]) => [e, s]));
const BAD_FLAGS = ["cik_mismatch", "price_source_disagree", "before_first_price", "amended"];

const NY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The New York date and minute of an instant. Pure. */
export function nyParts(iso: string): { date: string; minute: number } {
  const p = NY.formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, minute: Number(g("hour")) * 60 + Number(g("minute")) };
}

/**
 * Timing from the 8-K acceptance instant: before 09:30 New York on a session
 * = BMO (reaction that session), at or after the close (16:00, 13:00 on early
 * closes) = AMC (reaction the next session), during the session = intraday,
 * on a weekend or holiday = non_session. Pure.
 */
export function timingOf(filedAtIso: string): { timing: Timing; reportDate: string; reaction: string } {
  const { date, minute } = nyParts(filedAtIso);
  if (!isNyseSession(date)) return { timing: "non_session", reportDate: date, reaction: nextSession(date) };
  const close = isNyseEarlyClose(date) ? 13 * 60 : 16 * 60;
  if (minute < 9 * 60 + 30) return { timing: "BMO", reportDate: date, reaction: date };
  if (minute >= close) return { timing: "AMC", reportDate: date, reaction: nextSession(date) };
  return { timing: "intraday", reportDate: date, reaction: date };
}

/** n sessions after (n > 0) or before (n < 0) a session. Pure. */
export function shiftSessions(d: string, n: number): string {
  let x = d;
  for (let i = 0; i < Math.abs(n); i++) x = n > 0 ? nextSession(x) : prevSession(x);
  return x;
}

export function mcapBucket(m: number | null): string {
  if (m === null) return "unknown";
  return m < 2e9 ? "<2B" : m <= 10e9 ? "2-10B" : ">10B";
}

type Fact = { val: number; end: string; filed: string; accn: string; form?: string };

/** Shares outstanding known before `before` (YYYY-MM-DD): the latest-filed facts, summed over one filing's same-date values (share classes). Pure. */
export function sharesAsOf(facts: readonly Fact[], before: string): number | null {
  const ok = facts.filter((f) => f.filed < before && f.val > 0);
  if (!ok.length) return null;
  ok.sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : a.end < b.end ? 1 : -1));
  const top = ok[0]!;
  const same = ok.filter((f) => f.accn === top.accn && f.end === top.end);
  return [...new Set(same.map((f) => f.val))].reduce((a, b) => a + b, 0);
}

async function concept(cik: string, tag: string): Promise<Fact[]> {
  const url = `https://data.sec.gov/api/xbrl/companyconcept/CIK${cik.padStart(10, "0")}/${tag}.json`;
  try {
    const j = JSON.parse(await secGet(url, { maxAgeMs: 30 * 24 * 3_600_000, staleOk: true })) as { units?: Record<string, Fact[]> };
    return j.units?.shares ?? [];
  } catch {
    return [];
  }
}

export async function loadDataset(opts: { includeIntraday?: boolean; log?: (s: string) => void } = {}): Promise<Dataset> {
  const log: string[] = [];
  const say = (s: string) => {
    log.push(s);
    opts.log?.(s);
  };
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (apps/web/.env.local)");
  const db = new pg.Client({ connectionString: url, ssl: /@(localhost|127\.0\.0\.1)/.test(url) ? false : { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query("begin transaction read only");
    const he = (
      await db.query(
        `select id::text, ticker, event_date::text as event_date, filed_at, accession, filing_url, sector_etf, flags, stock_return_d0, abnormal_return_d0
         from public.historical_events where event_kind = 'earnings' order by ticker, event_date, filed_at, accession`,
      )
    ).rows as Array<{ id: string; ticker: string; event_date: string; filed_at: Date; accession: string; filing_url: string; sector_etf: string | null; flags: string[]; stock_return_d0: number | null; abnormal_return_d0: number | null }>;
    const fm = (
      await db.query(
        `select ticker, substring(key from '[0-9]{4}-[0-9]{2}-[0-9]{2}$') as event_date, options_session::text as snap, straddle
         from public.forecast_matchups where kind = 'earnings' and market_method = 'earnings_straddle' and straddle is not null`,
      )
    ).rows as Array<{ ticker: string; event_date: string; snap: string; straddle: Record<string, unknown> }>;
    const od = (
      await db.query(
        `select ticker, as_of::text as snap, metrics -> 'earnings_straddle' as straddle
         from public.options_daily where skip is null and metrics ? 'earnings_straddle'`,
      )
    ).rows as Array<{ ticker: string; snap: string; straddle: Record<string, unknown> }>;
    const splits = (await db.query(`select ticker, date::text as date from public.prices_splits where ratio <> 1`)).rows as Array<{ ticker: string; date: string }>;
    const lastPrice = (await db.query(`select max(date)::text as d from public.prices_daily`)).rows[0].d as string;

    // One release per ticker and reaction session: the first filed.
    const seen = new Set<string>();
    let dedupedSameDay = 0;
    const rel = he.filter((r) => {
      const k = `${r.ticker}:${r.event_date}`;
      if (seen.has(k)) {
        dedupedSameDay++;
        return false;
      }
      seen.add(k);
      return true;
    });

    // Naive history: every earnings release with a usable reaction-day move.
    const history: HistMove[] = rel
      .filter((r) => r.stock_return_d0 !== null && !r.flags.some((f) => BAD_FLAGS.includes(f) || f === "missing_price"))
      .map((r) => ({ ticker: r.ticker, eventDate: r.event_date, move: Math.abs(r.stock_return_d0!) }));

    // Straddles by ticker:reaction session (options_daily first, as the spec asks).
    type Str = { implied: number; expiry: string; dte: number; strike: number; spot: number; snap: string; src: "options_daily" | "backfill" };
    const str = new Map<string, Str>();
    const take = (ticker: string, react: string, snap: string, s: Record<string, unknown>, src: Str["src"]) => {
      const implied = Number(s.implied_move);
      if (!(implied > 0) || typeof s.expiry !== "string") return;
      const k = `${ticker}:${react}`;
      if (str.has(k)) return;
      str.set(k, { implied, expiry: s.expiry, dte: Number(s.dte), strike: Number(s.strike), spot: Number(s.spot), snap, src });
    };
    for (const r of od) if (typeof r.straddle?.reaction_day === "string") take(r.ticker, r.straddle.reaction_day as string, r.snap, r.straddle, "options_daily");
    for (const r of fm) take(r.ticker, r.event_date, r.snap, r.straddle, "backfill");

    // The window: from the first month whose releases are at least half covered by a snapshot, to the last covered reaction with a closed price.
    const byMonth = new Map<string, { n: number; c: number }>();
    for (const r of rel) {
      const m = byMonth.get(r.event_date.slice(0, 7)) ?? { n: 0, c: 0 };
      m.n++;
      if (str.has(`${r.ticker}:${r.event_date}`)) m.c++;
      byMonth.set(r.event_date.slice(0, 7), m);
    }
    const firstMonth = [...byMonth.entries()].sort().find(([, m]) => m.c / m.n >= 0.5)?.[0];
    if (!firstMonth) throw new Error("no month with straddle coverage");
    const windowStart = `${firstMonth}-01`;
    const covered = rel.filter((r) => str.has(`${r.ticker}:${r.event_date}`)).map((r) => r.event_date);
    const windowEnd = [...covered].filter((d) => d <= lastPrice).sort().at(-1)!;
    const straddlesOutsideWindow = covered.filter((d) => d < windowStart || d > windowEnd).length;
    const inWin = rel.filter((r) => r.event_date >= windowStart && r.event_date <= windowEnd);
    say(`historical_events earnings releases: ${he.length} rows, ${rel.length} after one per ticker and session (${dedupedSameDay} same-session duplicates dropped)`);
    say(`straddles: ${fm.length} backfill rows, ${od.length} options_daily rows; window ${windowStart} to ${windowEnd} (${inWin.length} releases); ${straddlesOutsideWindow} straddles fall outside it`);

    // Prices at the snapshot and reaction sessions.
    const pairs: Array<[string, string]> = [];
    for (const r of inWin) pairs.push([r.ticker, prevSession(r.event_date)], [r.ticker, r.event_date]);
    const px = new Map<string, { close: number; volume: number }>();
    const CH = 20000;
    for (let i = 0; i < pairs.length; i += CH) {
      const part = pairs.slice(i, i + CH);
      const rows = (
        await db.query(
          `select p.ticker, p.date::text as date, p.close, p.volume from public.prices_daily p
           join unnest($1::text[], $2::date[]) as q(ticker, date) on p.ticker = q.ticker and p.date = q.date`,
          [part.map((p) => p[0]), part.map((p) => p[1])],
        )
      ).rows as Array<{ ticker: string; date: string; close: number; volume: string }>;
      for (const r of rows) px.set(`${r.ticker}:${r.date}`, { close: Number(r.close), volume: Number(r.volume) });
    }
    await db.query("rollback");

    // Market cap: shares outstanding (SEC XBRL, latest filed before the snapshot) x the snapshot spot.
    const cikOf = (u: string) => /\/edgar\/data\/(\d+)\//.exec(u)?.[1] ?? null;
    const ciks = [...new Set(inWin.filter((r) => str.has(`${r.ticker}:${r.event_date}`)).map((r) => cikOf(r.filing_url)).filter((c): c is string => !!c))];
    say(`SEC share counts: ${ciks.length} companies (cached after the first run)`);
    const shareFacts = new Map<string, { dei: Fact[]; gaap: Fact[] }>();
    await Promise.all(
      ciks.map(async (c) => {
        const dei = await concept(c, "dei/EntityCommonStockSharesOutstanding");
        const gaap = dei.length ? [] : await concept(c, "us-gaap/WeightedAverageNumberOfDilutedSharesOutstanding");
        shareFacts.set(c, { dei, gaap });
      }),
    );

    const splitBy = new Map<string, string[]>();
    for (const s of splits) splitBy.set(s.ticker, [...(splitBy.get(s.ticker) ?? []), s.date]);

    const events: Event[] = [];
    for (const r of inWin) {
      const filedAt = new Date(r.filed_at).toISOString();
      const t = timingOf(filedAt);
      const D = r.event_date;
      const S = prevSession(D);
      const s = str.get(`${r.ticker}:${D}`) ?? null;
      const sector = r.sector_etf ? (ETF_SECTOR[r.sector_etf] ?? r.sector_etf) : "Unknown";
      const cik = cikOf(r.filing_url);
      const facts = cik ? shareFacts.get(cik) : undefined;
      const shares = facts ? (sharesAsOf(facts.dei, S) ?? sharesAsOf(facts.gaap, S)) : null;
      const mcap = shares && s ? shares * s.spot : null;
      const p0 = px.get(`${r.ticker}:${S}`);
      const p1 = px.get(`${r.ticker}:${D}`);
      const raw = p0 && p1 && p0.close > 0 && p1.close > 0 ? p1.close / p0.close - 1 : null;

      let status = "ok";
      const okTiming = t.timing === "BMO" || t.timing === "AMC" || (opts.includeIntraday && t.timing === "intraday");
      if (!okTiming) status = t.timing === "intraday" ? "excluded: timing unknown (8-K accepted during market hours)" : "excluded: timing unknown (8-K accepted on a non-trading day)";
      else if (t.reaction !== D) status = "excluded: timing unknown (8-K time does not match event_date)";
      else if (!s) status = "no options";
      else if (s.snap !== S || s.expiry < D) status = "no options";
      else if (r.flags.some((f) => BAD_FLAGS.includes(f))) status = "excluded: data quality flag (" + r.flags.filter((f) => BAD_FLAGS.includes(f)).join(",") + ")";
      else if (!p0 || !p1 || !(p0.close > 0) || !(p1.close > 0)) status = "excluded: missing price in window";
      else if (p0.volume === 0 || p1.volume === 0) status = "excluded: halt (zero volume in window)";
      else if ((splitBy.get(r.ticker) ?? []).some((d) => d >= shiftSessions(S, -5) && d <= shiftSessions(D, 5))) status = "excluded: stock split within 5 sessions of window";
      else if (Math.abs(s.spot / p0.close - 1) > 0.1) status = "excluded: option spot more than 10% from the snapshot close";
      else if (r.stock_return_d0 !== null && Math.abs(r.stock_return_d0 - raw!) > 0.005) status = "excluded: price sources disagree (prices_daily vs historical_events)";

      const eligible = status === "ok";
      events.push({
        id: `${r.ticker}:${D}`,
        ticker: r.ticker,
        sector,
        snapshot: S,
        eventDate: D,
        implied: s && status !== "no options" && !status.startsWith("excluded: timing") ? s.implied : null,
        realized: eligible ? Math.abs(raw!) : null,
        eligible,
        reportDate: t.reportDate,
        timing: t.timing,
        filedAt,
        accession: r.accession,
        sectorEtf: r.sector_etf,
        method: s ? "straddle" : null,
        implySource: s ? s.src : null,
        expiry: s?.expiry ?? null,
        dte: s?.dte ?? null,
        strike: s?.strike ?? null,
        spot: s?.spot ?? null,
        abnormal: r.abnormal_return_d0,
        rawSigned: raw,
        mcap,
        mcapBucket: mcapBucket(mcap),
        status,
      });
    }
    return { events, history, windowStart, windowEnd, lastPrice, dedupedSameDay, straddlesOutsideWindow, log };
  } finally {
    await db.end();
  }
}

export { addDays };

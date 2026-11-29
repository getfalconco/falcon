/**
 * public.earnings_forecasts (migration apps/web/supabase/migrations/
 * 20261130_earnings_forecasts.sql): the lock and the resolver of Falcon v2's
 * earnings forecasts (earnings-lock.ts), run by the options-daily CLI after
 * the snapshot (cli/options-daily.ts).
 *
 *   lockSessions    for each filled session: the stored straddles of that
 *                   snapshot (options_daily) of the releases it is the lock
 *                   session of (lockCandidates: 15:45 of the last session
 *                   before the reaction, nothing on any other session), the
 *                   same live inputs the card
 *                   reads (prices_daily closes, historical_events reactions and
 *                   event days, prices_splits, none from before a reused
 *                   ticker's listing start in prices_listings), the committed
 *                   params file;
 *                   only releases public.earnings_calendar (options/
 *                   earnings-calendar.ts calendarLockRefusal) lists as
 *                   confirmed, undisputed, with the straddle's known time,
 *                   unbroken since a fetch at or before the snapshot (none
 *                   while the table is missing);
 *                   computeFalconV2; one row per release inserted with
 *                   `on conflict do nothing` (never rewritten, never a second
 *                   one for a release that already has a row).
 *   resolveOpen     rows whose reaction session has closed: raw closes from
 *                   prices_daily (the backtest's source; from the listing start
 *                   on, as for the lock), the sector ETF's
 *                   closes from Yahoo (scripts/scoreboard.ts's benchmark
 *                   source; prices_daily has no ETFs); outcome columns only,
 *                   only while resolved_at is null.
 *
 * Never deletes (the table refuses it). Errors are the caller's to log; the
 * options job never fails for them.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { HOUR_MS, plainGet } from "../http.ts";
import { readCutoffs } from "../prices/listings.ts";
import { calendarLockRefusal } from "../options/earnings-calendar.ts";
import { readCalendarRows } from "../options/earnings-calendar-store.ts";
import type { EarningsTime } from "../options/earnings-straddle.ts";
import { addDays } from "../study/abnormal.ts";
import { MARKET_ETF } from "../study/earnings-events.ts";
import { parseChart } from "../study/forward.ts";
import { lastClosedSession } from "../study/scoreboard.ts";
import {
  OUTCOME_COLUMNS,
  PRICE_DAYS,
  closesSinceListing,
  computeFalconV2,
  historyInputs,
  lockCandidates,
  lockRowOf,
  resolveLock,
  type EventRowIn,
  type LockOutcome,
  type LockParams,
  type LockRow,
  type StoredStraddleRow,
} from "./earnings-lock.ts";

/** What the store needs of a pg client (pg.Client fits). */
export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export const PARAMS_URL = new URL("./earnings-move.params.json", import.meta.url);

/** The committed params file (the one the website's card imports) and its sha256. */
export function readLockParams(url: URL = PARAMS_URL): { params: LockParams; sha256: string } {
  const text = fs.readFileSync(url, "utf8");
  return { params: JSON.parse(text) as LockParams, sha256: crypto.createHash("sha256").update(text).digest("hex") };
}

/** The creation columns, in insert order. */
export const LOCK_COLUMNS = [
  "key",
  "event_key",
  "model",
  "model_version",
  "lock_version",
  "params_as_of",
  "params_fit_month",
  "params_generated",
  "params_sha256",
  "params",
  "ticker",
  "report_date",
  "report_time",
  "react_earliest",
  "react_latest",
  "snapshot_session",
  "as_of",
  "scored",
  "written_at",
  "written_before_reaction",
  "forecast",
  "lo80",
  "hi80",
  "lo50",
  "hi50",
  "event_implied",
  "straddle_raw",
  "naive",
  "expiry",
  "strike",
  "call_mid",
  "put_mid",
  "spot",
  "t1",
  "v1",
  "s2",
  "s2_returns",
  "e2",
  "fallback",
  "naive_n",
  "naive_moves",
  "c",
  "w",
  "q_lo",
  "q_hi",
  "q_lo50",
  "q_hi50",
  "n_fit",
  "n_resid",
  "straddle",
] as const satisfies ReadonlyArray<keyof LockRow>;

const JSON_COLS = new Set<string>(["params", "naive_moves", "straddle"]);

/**
 * The insert of a chunk of rows: never overwrites a stored row. `on conflict
 * do nothing` with no target also covers the one-scored-row-per-release index
 * (a release whose time changed after its scored row was written). Pure.
 */
export function insertLocksSql(n: number): string {
  const tuples = Array.from({ length: n }, (_, j) => `(${LOCK_COLUMNS.map((c, k) => `$${j * LOCK_COLUMNS.length + k + 1}${JSON_COLS.has(c) ? "::jsonb" : ""}`).join(", ")})`);
  return `insert into public.earnings_forecasts (${LOCK_COLUMNS.join(", ")}) values ${tuples.join(", ")} on conflict do nothing returning key`;
}

/** The outcome update of one row: outcome columns only, only while unresolved. Pure. */
export function resolveLockSql(): string {
  return `update public.earnings_forecasts set ${OUTCOME_COLUMNS.map((c, i) => `${c} = $${i + 2}`).join(", ")}, resolved_at = now() where key = $1 and resolved_at is null`;
}

/** Inserts lock rows, leaving any existing key untouched. Returns the keys inserted. */
export async function insertLocks(db: Queryable, rows: readonly LockRow[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    const vals: unknown[] = [];
    for (const r of chunk) for (const c of LOCK_COLUMNS) vals.push(JSON_COLS.has(c) ? JSON.stringify(r[c]) : r[c]);
    const res = await db.query(insertLocksSql(chunk.length), vals);
    out.push(...res.rows.map((x) => String(x.key)));
  }
  return out;
}

/** Fills one row's outcome (only while resolved_at is null). Returns whether it was written. */
export async function writeOutcome(db: Queryable, key: string, o: LockOutcome): Promise<boolean> {
  const res = await db.query(resolveLockSql(), [key, ...OUTCOME_COLUMNS.map((c) => o[c])]);
  return (res.rowCount ?? 0) > 0;
}

/* ------------------------------------------------------------------ reads */

const ymd = (v: unknown): string => {
  // node-postgres reads a `date` as local midnight: its local calendar day is the stored one.
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v ?? "").slice(0, 10);
};

/**
 * The live inputs of `tickers`. `listed` holds the listing starts of reused
 * tickers (prices_listings, empty while that migration is not applied):
 * closes and splits are cut here, events in historyInputs, as on the card.
 */
async function inputsFor(db: Queryable, tickers: readonly string[], from: string, to: string) {
  // One connection: one query at a time.
  const listed = await readCutoffs(db, tickers);
  const px = await db.query(`select ticker, date::text as date, close, volume from public.prices_daily where ticker = any($1::text[]) and date >= $2 and date <= $3 order by ticker, date`, [tickers, from, to]);
  const ev = await db.query(`select ticker, event_date::text as event_date, event_kind, flags, stock_return_d0 from public.historical_events where ticker = any($1::text[]) order by ticker, event_date, filed_at, accession`, [tickers]);
  const sp = await db.query(`select ticker, date::text as date from public.prices_splits where ticker = any($1::text[]) and ratio <> 1`, [tickers]);
  const closes = new Map<string, Array<{ date: string; close: number; volume: number | null }>>();
  for (const r of px.rows) closes.set(r.ticker, [...(closes.get(r.ticker) ?? []), { date: ymd(r.date), close: Number(r.close), volume: r.volume === null ? null : Number(r.volume) }]);
  for (const [t, list] of closes) closes.set(t, closesSinceListing(list, listed.get(t)));
  const events = new Map<string, EventRowIn[]>();
  for (const r of ev.rows) events.set(r.ticker, [...(events.get(r.ticker) ?? []), { event_date: ymd(r.event_date), event_kind: r.event_kind, flags: r.flags, stock_return_d0: r.stock_return_d0 === null ? null : Number(r.stock_return_d0) }]);
  const splits = new Map<string, string[]>();
  for (const r of sp.rows) {
    const d = ymd(r.date);
    const from = listed.get(r.ticker);
    if (!from || d >= from) splits.set(r.ticker, [...(splits.get(r.ticker) ?? []), d]);
  }
  return { closes, events, splits, listed };
}

/* ------------------------------------------------------------------ lock */

const timeOfStored = (t: unknown): EarningsTime => (t === "before_open" || t === "during" || t === "after_close" ? t : "unknown");

export type LockSummary = { session: string; candidates: number; computed: number; inserted: number; scored: number; reasons: Record<string, number> };

/** Locks Falcon v2 for the releases whose lock session is one of `sessions` (lockCandidates). Idempotent: rows already stored stay as they are. */
export async function lockSessions(db: Queryable, sessions: readonly string[], opts: { nowMs?: number; params?: { params: LockParams; sha256: string } } = {}): Promise<LockSummary[]> {
  const { params, sha256 } = opts.params ?? readLockParams();
  const out: LockSummary[] = [];
  for (const session of [...new Set(sessions)].sort()) {
    const st = await db.query(
      `select ticker, as_of::text as as_of, metrics->'earnings_straddle_daily' as daily, metrics->'earnings_straddle' as scored from public.options_daily where as_of = $1 and (metrics ? 'earnings_straddle_daily' or metrics ? 'earnings_straddle')`,
      [session],
    );
    const all = lockCandidates(st.rows as StoredStraddleRow[], session);
    const sum: LockSummary = { session, candidates: all.length, computed: 0, inserted: 0, scored: 0, reasons: {} };
    out.push(sum);
    if (!all.length) continue;
    // The calendar gate: a confirmed, undisputed date with a known time, confirmed by the snapshot (earnings-calendar.ts).
    const cal = await readCalendarRows(db, all.map((c) => c.ticker));
    const cands = all.filter((k) => {
      const why = cal === null ? "no earnings calendar table" : calendarLockRefusal(cal, { ticker: k.ticker, date: k.straddle.earnings_date, time: timeOfStored(k.straddle.earnings_time) }, session);
      if (why) sum.reasons[why] = (sum.reasons[why] ?? 0) + 1;
      return !why;
    });
    if (!cands.length) continue;
    const inp = await inputsFor(
      db,
      cands.map((c) => c.ticker),
      addDays(session, -PRICE_DAYS),
      session,
    );
    const rows: LockRow[] = [];
    const writtenAtMs = opts.nowMs ?? Date.now();
    for (const k of cands) {
      const { history, skip } = historyInputs(k.ticker, inp.events.get(k.ticker) ?? [], inp.splits.get(k.ticker) ?? [], inp.listed.get(k.ticker));
      const s = k.straddle;
      const got = computeFalconV2({
        straddle: { implied: s.implied_move, expiry: s.expiry, spot: s.spot, session, ...(typeof s.t1 === "number" ? { t1: s.t1 } : {}) },
        closes: inp.closes.get(k.ticker) ?? [],
        skipDays: skip,
        history,
        params,
      });
      if (!got.forecast) {
        const why = got.reason.startsWith("only ") ? "fewer than 4 past reactions" : got.reason;
        sum.reasons[why] = (sum.reasons[why] ?? 0) + 1;
        continue;
      }
      sum.computed++;
      rows.push(lockRowOf({ candidate: k, computed: got.forecast, history, params, paramsSha256: sha256, writtenAtMs }));
    }
    // One row per release: none for a release that already has one (its time of day changed after it was locked).
    const fresh = rows.filter((r) => r.scored);
    const have = fresh.length ? await db.query(`select event_key from public.earnings_forecasts where event_key = any($1::text[])`, [fresh.map((r) => r.event_key)]) : { rows: [] };
    const locked = new Set(have.rows.map((x) => String(x.event_key)));
    const inserted = new Set(await insertLocks(db, fresh.filter((r) => !locked.has(r.event_key))));
    sum.inserted = inserted.size;
    sum.scored = inserted.size;
  }
  return out;
}

/* ------------------------------------------------------------------ resolve */

/** Adjusted closes by date from Yahoo's chart (the benchmark ETF), or null. */
export async function yahooCloses(ticker: string, from: string, to: string): Promise<Map<string, number> | null> {
  const sym = ticker.replace(/\./g, "-");
  const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
  const p2 = Math.floor(Date.parse(`${addDays(to, 1)}T00:00:00Z`) / 1000);
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d&events=div%2Csplits&includeAdjustedClose=true`;
  try {
    const b = parseChart(JSON.parse(await plainGet(url, { maxAgeMs: HOUR_MS })));
    return b ? new Map(b.dates.map((d, i) => [d, b.adjClose[i]!])) : null;
  } catch {
    return null;
  }
}

export type ResolveSummary = { open: number; resolved: number; excluded: number; pending: number };

/** Resolves every row whose reaction session has closed. `benchCloses` defaults to Yahoo. */
export async function resolveOpen(
  db: Queryable,
  opts: { nowMs?: number; benchCloses?: (ticker: string, from: string, to: string) => Promise<Map<string, number> | null> } = {},
): Promise<ResolveSummary> {
  const lastClosed = lastClosedSession(opts.nowMs ?? Date.now());
  const open = (
    await db.query(
      `select key, ticker, report_time, react_earliest::text as react_earliest, react_latest::text as react_latest, forecast, lo80, hi80, lo50, hi50, event_implied, straddle_raw, naive from public.earnings_forecasts where resolved_at is null and react_latest <= $1 order by react_latest, key`,
      [lastClosed],
    )
  ).rows as Array<Record<string, unknown>>;
  const sum: ResolveSummary = { open: open.length, resolved: 0, excluded: 0, pending: 0 };
  if (!open.length) return sum;
  const tickers = [...new Set(open.map((r) => String(r.ticker)))];
  const first = open.map((r) => ymd(r.react_earliest)).sort()[0]!;
  const from = addDays(first, -10);
  const inp = await inputsFor(db, tickers, from, lastClosed);
  const etf = await db.query(`select distinct on (ticker) ticker, sector_etf from public.historical_events where ticker = any($1::text[]) and sector_etf is not null order by ticker, event_date desc`, [tickers]);
  const etfOf = new Map<string, string>(etf.rows.map((r) => [String(r.ticker), String(r.sector_etf)]));
  const bench = opts.benchCloses ?? yahooCloses;
  const benchCache = new Map<string, Promise<Map<string, number> | null>>();
  const benchOf = (t: string) => {
    if (!benchCache.has(t)) benchCache.set(t, bench(t, from, lastClosed).catch(() => null));
    return benchCache.get(t)!;
  };
  for (const r of open) {
    const t = String(r.ticker);
    const b = etfOf.get(t) ?? MARKET_ETF;
    const bc = await benchOf(b);
    const o = resolveLock({
      row: {
        report_time: r.report_time as LockRow["report_time"],
        react_earliest: ymd(r.react_earliest),
        react_latest: ymd(r.react_latest),
        forecast: Number(r.forecast),
        lo80: Number(r.lo80),
        hi80: Number(r.hi80),
        lo50: Number(r.lo50),
        hi50: Number(r.hi50),
        event_implied: Number(r.event_implied),
        straddle_raw: Number(r.straddle_raw),
        naive: Number(r.naive),
      },
      lastClosed,
      closes: new Map((inp.closes.get(t) ?? []).map((c) => [c.date, { close: c.close, volume: c.volume }])),
      splitDays: inp.splits.get(t) ?? [],
      bench: bc ? { ticker: b, closes: bc, source: "Yahoo adjusted closes" } : null,
    });
    if (!o) {
      sum.pending++;
      continue;
    }
    if (await writeOutcome(db, String(r.key), o)) {
      if (o.status === "ok") sum.resolved++;
      else sum.excluded++;
    }
  }
  return sum;
}

/** One log line of a lock and resolve pass. Pure. */
export function lockLine(locks: readonly LockSummary[], res: ResolveSummary | null): string {
  const c = locks.reduce((a, x) => a + x.candidates, 0);
  const k = locks.reduce((a, x) => a + x.computed, 0);
  const ins = locks.reduce((a, x) => a + x.inserted, 0);
  const sc = locks.reduce((a, x) => a + x.scored, 0);
  const reasons: Record<string, number> = {};
  for (const l of locks) for (const [r, n] of Object.entries(l.reasons)) reasons[r] = (reasons[r] ?? 0) + n;
  const why = Object.entries(reasons)
    .map(([r, n]) => `${n} ${r}`)
    .join(", ");
  const head = `earnings-lock: ${locks.map((l) => l.session).join(", ") || "no session"}: ${k} of ${c} releases at their lock session forecast, ${ins} new rows (${sc} scored)${why ? `; none for ${why}` : ""}`;
  return res ? `${head}; resolved ${res.resolved}, excluded ${res.excluded}, still pending ${res.pending} of ${res.open} due` : head;
}

/** The options job's pass: lock the filled sessions, then resolve what has matured, on one connection. Returns the log line. */
export async function lockAndResolve(databaseUrl: string, sessions: readonly string[], nowMs = Date.now()): Promise<string> {
  const pg = (await import("pg")).default;
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl);
  const db = new pg.Client({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false } });
  await db.connect();
  try {
    const locks = await lockSessions(db, sessions, { nowMs });
    const res = await resolveOpen(db, { nowMs });
    return lockLine(locks, res);
  } finally {
    await db.end().catch(() => undefined);
  }
}

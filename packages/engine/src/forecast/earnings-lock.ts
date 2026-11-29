/**
 * The Falcon v2 earnings forecast as the ticker page's card shows it, locked
 * once per release into public.earnings_forecasts and scored once the reaction
 * has closed (migration apps/web/supabase/migrations/20261130_earnings_forecasts.sql).
 *
 *   computeFalconV2  the one function that turns a stored straddle and the live
 *                    inputs into the forecast. The card (apps/web/lib/
 *                    earnings-move.ts buildEarningsCard) and the lock
 *                    (earnings-lock-store.ts, the daily options job) both call
 *                    it, so they cannot differ.
 *   historyInputs    historical_events and prices_splits rows into the naive's
 *                    history and the days s^2 skips (also shared with the card);
 *                    with closesSinceListing, nothing from before a reused
 *                    ticker's listing start (prices_listings).
 *   lockCandidates   one immutable row per release, written only when the
 *   lockRowOf        session processed is the release's lock session (the
 *                    last session before the earliest reaction session: AMC on
 *                    D locks on D, BMO on D on the session before D) and only
 *                    from that session's 15:45 New York snapshot (12:45 on
 *                    early-close days), the same snapshot as the locked
 *                    options_daily earnings_straddle and the backtest. Any
 *                    other session or minute writes nothing, whenever the job
 *                    runs; the daily display straddle and the card are not
 *                    affected.
 *   resolveLock      after the reaction session closes: the realized move over
 *                    the backtest's window (research/earnings-forecast/load.ts):
 *                    close(reaction session) / close(session before) - 1 from
 *                    prices_daily raw closes, so AMC = report day close to the
 *                    next close and BMO = prior close to the report day close;
 *                    abnormal = that minus the sector ETF's return over the same
 *                    closes (SPY without a sector), as historical_events d0.
 *                    Errors are absolute: |forecast - |realized||.
 *   summarizeLocks   the live record for falcon_scoreboard: scored rows only,
 *                    matured apart from pending.
 *
 * Units: fractions of spot (0.05 = 5%), like the card and the backtest.
 * Pure: no fs, no network, no clock.
 */

import { latestStoredStraddle, releaseSessions, type EarningsStraddle, type EarningsTime } from "../options/earnings-straddle.ts";
import { meanCi, wilson, type MeanCi } from "../study/scoreboard.ts";
import { addDays, isNyseEarlyClose, nyInstantMs, nyseSessions } from "../study/abnormal.ts";
import { prevSession } from "../study/earnings-events.ts";
import { NAIVE_PARAMS, dailyVariance, eventImpliedB, historyMoveOf, naiveMove, sessionsTo, totalVar, v2Forecast, type HistMove, type V2LiveParams } from "./earnings-move.ts";

/** The model family written into every row. */
export const FALCON_V2_MODEL = "falcon-v2";
/** The model's variant: Method B event-only implied move blended with the naive (research/earnings-forecast/report_v2.md). */
export const FALCON_V2_VERSION = "falcon-v2/method-b";
/** The lock and resolve rules of this file (bump when either changes). */
export const LOCK_VERSION = "earnings-lock-v1";
/** The price series must reach within this many calendar days of the variance window's last session. */
export const PRICE_STALE_DAYS = 7;
/** Calendar days of closes read for s^2 (20 returns plus skipped days and holidays). */
export const PRICE_DAYS = 75;
/** Sessions after the reaction a missing close is waited for before the row is resolved as excluded. */
export const RESOLVE_WAIT_SESSIONS = 10;
const OPEN_MIN = 9 * 60 + 30;

/** The daily snapshot minute of a session: 15:45 New York, 12:45 on early-close days (options/chains.ts snapshotMinute; kept here so this file stays free of the Databento client). Pure. */
export const lockMinute = (date: string) => (isNyseEarlyClose(date) ? 12 * 60 + 45 : 15 * 60 + 45);

/* ------------------------------------------------------------------ the shared forecast */

/** The stored straddle as the forecast reads it (fractions; t1 as stored, computed when missing). */
export type V2StraddleIn = { implied: number; expiry: string; spot: number; session: string; t1?: number };

export type V2Inputs = {
  straddle: V2StraddleIn;
  /** The stock's daily closes, oldest first (prices_daily). */
  closes: ReadonlyArray<{ date: string; close: number }>;
  /** Reaction days (any Item 2.02 release) and split days, left out of s^2. */
  skipDays: ReadonlySet<string>;
  /** Past earnings reaction moves (absolute), oldest first. */
  history: ReadonlyArray<{ eventDate: string; move: number }>;
  params: V2LiveParams;
};

export type V2Computed = {
  t1: number;
  v1: number;
  s2: number;
  s2Returns: number;
  e2: number;
  fallback: boolean;
  /** The options market's event-only implied move (Method B; the raw straddle when E^2 <= 0). */
  eventImplied: number;
  naive: number;
  naiveN: number;
  v2: number;
  /** 80% interval. */
  lo: number;
  hi: number;
  /** 50% interval (the card's likely range). */
  lo50: number;
  hi50: number;
};

/**
 * Falcon v2 from a stored straddle and the live inputs, or the reason there is
 * none. The card and the lock both call this; nothing else computes v2 live. Pure.
 */
export function computeFalconV2(i: V2Inputs): { forecast: V2Computed; reason: null } | { forecast: null; reason: string } {
  const s = i.straddle;
  const p = i.params;
  const t1 = Math.max(1, s.t1 !== undefined && Number.isInteger(s.t1) && s.t1 > 0 ? s.t1 : sessionsTo(s.session, s.expiry));
  const lastSession = prevSession(s.session);
  const dv = dailyVariance(i.closes, prevSession, lastSession, i.skipDays);
  const newest = [...i.closes].reverse().find((c) => c.date <= lastSession)?.date ?? null;
  if (!dv || !newest || newest < addDays(lastSession, -PRICE_STALE_DAYS)) return { forecast: null, reason: "not enough recent daily prices" };
  const ie = eventImpliedB(s.implied, t1, dv.s2);
  const nv = naiveMove(i.history, s.session);
  if (nv.naive === null || !(nv.naive > 0)) return { forecast: null, reason: `only ${nv.n} past earnings reactions` };
  const f = v2Forecast(ie.move, nv.naive, p);
  if (!(f.v2 > 0)) return { forecast: null, reason: "no forecast" };
  return {
    forecast: { t1, v1: totalVar(s.implied), s2: dv.s2, s2Returns: dv.n, e2: ie.e2, fallback: ie.fallback, eventImplied: ie.move, naive: nv.naive, naiveN: nv.n, ...f },
    reason: null,
  };
}

/** A historical_events row as the card and the lock read it. */
export type EventRowIn = { event_date: string; event_kind: string; flags: string[] | null; stock_return_d0: number | null };

/**
 * The naive's history and the days s^2 skips, from one stock's
 * historical_events rows (ordered by event_date, filed_at, accession) and its
 * split days: every event day (any kind) and split day is skipped; one
 * earnings release per reaction session, the first filed (research load.ts).
 * `listedFrom` (prices_listings, a reused ticker's listing start; null or
 * absent for most) drops the earlier security's events and splits: a reaction
 * on or before the listing day is measured from its closes. Pure.
 */
export function historyInputs(
  ticker: string,
  rows: readonly EventRowIn[],
  splitDays: readonly string[],
  listedFrom?: string | null,
): { history: HistMove[]; skip: Set<string> } {
  const own = listedFrom ? rows.filter((r) => r.event_date > listedFrom) : rows;
  const skip = new Set<string>(own.map((r) => r.event_date));
  for (const d of splitDays) if (!listedFrom || d >= listedFrom) skip.add(d);
  const seen = new Set<string>();
  const history: HistMove[] = [];
  for (const r of own) {
    if (r.event_kind !== "earnings" || seen.has(r.event_date)) continue;
    seen.add(r.event_date);
    const h = historyMoveOf({ ticker, event_date: r.event_date, flags: r.flags, stock_return_d0: r.stock_return_d0 });
    if (h) history.push(h);
  }
  return { history, skip };
}

/**
 * A stock's closes from its listing start on (all of them when `listedFrom` is
 * null or absent): bars before it are another security's under a reused
 * ticker (prices_listings). The card and the lock both pass their closes
 * through this. Pure.
 */
export function closesSinceListing<T extends { date: string }>(closes: readonly T[], listedFrom?: string | null): T[] {
  return listedFrom ? closes.filter((c) => c.date >= listedFrom) : [...closes];
}

/* ------------------------------------------------------------------ the lock */

/** An options_daily row of one session as the lock reads it (metrics->earnings_straddle_daily and ->earnings_straddle). */
export type StoredStraddleRow = { ticker: string; as_of: string; daily: unknown; scored: unknown };

export type LockCandidate = { ticker: string; session: string; straddle: EarningsStraddle & { t1?: number } };

/** The session whose 15:45 snapshot locks a release: the last session before its earliest reaction session. Pure. */
export const lockSessionOf = (release: { date: string; time: EarningsTime }) => releaseSessions(release).snapshotSession;

/**
 * The tickers to lock for session `session`: only releases whose lock session
 * is `session` (lockSessionOf), from a stored straddle (the display one, else
 * the scored one) taken at that session's snapshot minute exactly (lockMinute).
 * Depends only on the session and the stored snapshot, never on the clock, so
 * a run on any other session (a weekend rerun of Friday included) locks
 * nothing for a release that is not Friday's. One per ticker. Pure.
 */
export function lockCandidates(rows: readonly StoredStraddleRow[], session: string): LockCandidate[] {
  const snapMs = nyInstantMs(session, lockMinute(session));
  const out = new Map<string, LockCandidate>();
  for (const r of rows) {
    if (r.as_of.slice(0, 10) !== session || out.has(r.ticker)) continue;
    for (const v of [r.daily, r.scored]) {
      const got = latestStoredStraddle([{ as_of: session, daily: v }], { nowMs: snapMs });
      if (!got || Date.parse(got.value.as_of) !== snapMs) continue;
      if (lockSessionOf({ date: got.value.earnings_date, time: timeOf(got.value.earnings_time) }) !== session) continue;
      out.set(r.ticker, { ticker: r.ticker, session, straddle: got.value });
      break;
    }
  }
  return [...out.values()].sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
}

function timeOf(t: unknown): EarningsTime {
  return t === "before_open" || t === "during" || t === "after_close" ? t : "unknown";
}

/** The row key: one per model, ticker, report date and snapshot session. Pure. */
export const lockKey = (ticker: string, reportDate: string, session: string) => `${FALCON_V2_MODEL}:${ticker}:${reportDate}:${session}`;

/** The params file as written into every row (earnings-move.params.json plus where it came from). */
export type LockParams = V2LiveParams & { generated?: string; model?: string; command?: string };

/** The creation columns of public.earnings_forecasts (never updated once written). */
export type LockRow = {
  key: string;
  event_key: string;
  model: string;
  model_version: string;
  lock_version: string;
  params_as_of: string;
  params_fit_month: string;
  params_generated: string | null;
  params_sha256: string | null;
  params: LockParams;
  ticker: string;
  report_date: string;
  report_time: EarningsTime;
  react_earliest: string;
  react_latest: string;
  snapshot_session: string;
  as_of: string;
  scored: boolean;
  written_at: string;
  written_before_reaction: boolean;
  forecast: number;
  lo80: number;
  hi80: number;
  lo50: number;
  hi50: number;
  event_implied: number;
  straddle_raw: number;
  naive: number;
  expiry: string;
  strike: number;
  call_mid: number;
  put_mid: number;
  spot: number;
  t1: number;
  v1: number;
  s2: number;
  s2_returns: number;
  e2: number;
  fallback: boolean;
  naive_n: number;
  naive_moves: Array<{ eventDate: string; move: number }>;
  c: number;
  w: number;
  q_lo: number;
  q_hi: number;
  q_lo50: number;
  q_hi50: number;
  n_fit: number;
  n_resid: number;
  straddle: EarningsStraddle & { t1?: number };
};

/**
 * One lock row. `scored` only for the snapshot of the session before the
 * earliest reaction session, taken at that session's snapshot minute (15:45
 * New York, 12:45 on early-close days): true for every lockCandidates
 * candidate whose time of day is known (never one whose time is unknown),
 * and the store writes scored rows only. The store also requires the
 * earnings calendar's confirmation (options/earnings-calendar.ts). Pure.
 */
export function lockRowOf(a: {
  candidate: LockCandidate;
  computed: V2Computed;
  history: ReadonlyArray<{ eventDate: string; move: number }>;
  params: LockParams;
  paramsSha256?: string | null;
  writtenAtMs: number;
}): LockRow {
  const { candidate: k, computed: f, params: p } = a;
  const s = k.straddle;
  const release = { date: s.earnings_date, time: timeOf(s.earnings_time) };
  const rs = releaseSessions(release);
  const snapMs = nyInstantMs(k.session, lockMinute(k.session));
  const atMinute = Date.parse(s.as_of) === snapMs;
  return {
    key: lockKey(k.ticker, release.date, k.session),
    event_key: `${k.ticker}:${release.date}`,
    model: FALCON_V2_MODEL,
    model_version: FALCON_V2_VERSION,
    lock_version: LOCK_VERSION,
    params_as_of: p.asOf,
    params_fit_month: p.fitMonth,
    params_generated: p.generated ?? null,
    params_sha256: a.paramsSha256 ?? null,
    params: p,
    ticker: k.ticker,
    report_date: release.date,
    report_time: release.time,
    react_earliest: rs.reactEarliest,
    react_latest: rs.reactLatest,
    snapshot_session: k.session,
    as_of: s.as_of,
    // Never scored with the time of day unknown: the reaction session itself is unknown (earnings-calendar.ts lock rule).
    scored: k.session === rs.snapshotSession && atMinute && release.time !== "unknown",
    written_at: new Date(a.writtenAtMs).toISOString(),
    written_before_reaction: a.writtenAtMs < nyInstantMs(rs.reactEarliest, OPEN_MIN),
    forecast: f.v2,
    lo80: f.lo,
    hi80: f.hi,
    lo50: f.lo50,
    hi50: f.hi50,
    event_implied: f.eventImplied,
    straddle_raw: s.implied_move,
    naive: f.naive,
    expiry: s.expiry,
    strike: s.strike,
    call_mid: s.call_mid,
    put_mid: s.put_mid,
    spot: s.spot,
    t1: f.t1,
    v1: f.v1,
    s2: f.s2,
    s2_returns: f.s2Returns,
    e2: f.e2,
    fallback: f.fallback,
    naive_n: f.naiveN,
    naive_moves: a.history.filter((h) => h.eventDate < k.session).slice(-NAIVE_PARAMS.last).map((h) => ({ eventDate: h.eventDate, move: h.move })),
    c: p.c,
    w: p.w,
    q_lo: p.qLo,
    q_hi: p.qHi,
    q_lo50: p.qLo50,
    q_hi50: p.qHi50,
    n_fit: p.nFit,
    n_resid: p.nResid,
    straddle: s,
  };
}

/* ------------------------------------------------------------------ resolve */

/** The outcome columns (filled once, while resolved_at is null). */
export type LockOutcome = {
  react_day: string | null;
  base_day: string | null;
  status: string;
  realized_raw: number | null;
  realized_abs: number | null;
  benchmark: string | null;
  benchmark_return: number | null;
  realized_abn: number | null;
  abn_abs: number | null;
  price_source: string | null;
  err_v2: number | null;
  err_implied: number | null;
  err_naive: number | null;
  err_straddle: number | null;
  in50: boolean | null;
  in80: boolean | null;
  resolve_version: string;
};

export const OUTCOME_COLUMNS = [
  "react_day",
  "base_day",
  "status",
  "realized_raw",
  "realized_abs",
  "benchmark",
  "benchmark_return",
  "realized_abn",
  "abn_abs",
  "price_source",
  "err_v2",
  "err_implied",
  "err_naive",
  "err_straddle",
  "in50",
  "in80",
  "resolve_version",
] as const satisfies ReadonlyArray<keyof LockOutcome>;

export const STOCK_PRICE_SOURCE = "prices_daily (Databento EQUS.SUMMARY raw closes)";

export type ResolveIn = {
  row: Pick<LockRow, "report_time" | "react_earliest" | "react_latest" | "forecast" | "lo80" | "hi80" | "lo50" | "hi50" | "event_implied" | "straddle_raw" | "naive">;
  /** The latest closed session. */
  lastClosed: string;
  /** The stock's raw closes and volumes by date (prices_daily). */
  closes: ReadonlyMap<string, { close: number; volume: number | null }>;
  /** The stock's split days (ratio not 1). */
  splitDays: readonly string[];
  /** The benchmark ETF and its closes by date, null while unknown. */
  bench: { ticker: string; closes: ReadonlyMap<string, number>; source: string } | null;
};

/**
 * The outcome of a lock row, or null while it is pending (the reaction
 * session has not closed, or its closes are not stored yet and the wait is
 * not over). A release without a known time of day has no single reaction
 * session: resolved as excluded. Pure.
 */
export function resolveLock(i: ResolveIn): LockOutcome | null {
  const r = i.row;
  const base: LockOutcome = {
    react_day: null,
    base_day: null,
    status: "ok",
    realized_raw: null,
    realized_abs: null,
    benchmark: null,
    benchmark_return: null,
    realized_abn: null,
    abn_abs: null,
    price_source: null,
    err_v2: null,
    err_implied: null,
    err_naive: null,
    err_straddle: null,
    in50: null,
    in80: null,
    resolve_version: LOCK_VERSION,
  };
  if (i.lastClosed < r.react_latest) return null;
  if (r.report_time === "unknown" || r.react_earliest !== r.react_latest) return { ...base, status: "excluded: timing unknown" };
  const D = r.react_earliest;
  const S = prevSession(D);
  const waited = nyseSessions(D, i.lastClosed).length - 1 >= RESOLVE_WAIT_SESSIONS;
  const p0 = i.closes.get(S);
  const p1 = i.closes.get(D);
  const out = { ...base, react_day: D, base_day: S };
  if (!p0 || !p1 || !(p0.close > 0) || !(p1.close > 0)) return waited ? { ...out, status: "excluded: missing price in window" } : null;
  if (p0.volume === 0 || p1.volume === 0) return { ...out, status: "excluded: halt (zero volume in window)" };
  if (i.splitDays.some((d) => d > S && d <= D)) return { ...out, status: "excluded: stock split in window" };
  const raw = p1.close / p0.close - 1;
  const b0 = i.bench?.closes.get(S);
  const b1 = i.bench?.closes.get(D);
  const benchRet = typeof b0 === "number" && b0 > 0 && typeof b1 === "number" && b1 > 0 ? b1 / b0 - 1 : null;
  if (benchRet === null && !waited) return null;
  const y = Math.abs(raw);
  return {
    ...out,
    realized_raw: raw,
    realized_abs: y,
    benchmark: benchRet === null ? null : i.bench!.ticker,
    benchmark_return: benchRet,
    realized_abn: benchRet === null ? null : raw - benchRet,
    abn_abs: benchRet === null ? null : Math.abs(raw - benchRet),
    price_source: benchRet === null ? STOCK_PRICE_SOURCE : `${STOCK_PRICE_SOURCE}; benchmark ${i.bench!.source}`,
    err_v2: Math.abs(r.forecast - y),
    err_implied: Math.abs(r.event_implied - y),
    err_naive: Math.abs(r.naive - y),
    err_straddle: Math.abs(r.straddle_raw - y),
    in50: y >= r.lo50 && y <= r.hi50,
    in80: y >= r.lo80 && y <= r.hi80,
  };
}

/* ------------------------------------------------------------------ the live record */

/** A stored row as the summary reads it (numbers may come back as strings). */
export type LockRead = Record<string, unknown>;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const day = (v: unknown) => String(v ?? "").slice(0, 10);
/** Minimum matured releases before a mean or rate is read as a result. */
export const LIVE_MIN_SAMPLE = 30;

export type LiveRecord = {
  sample: {
    scored_releases: number;
    tickers: number;
    matured: number;
    pending: number;
    excluded: number;
    excluded_by_reason: Record<string, number>;
    written_after_reaction_started: number;
    first_lock: string | null;
    last_lock: string | null;
    next_reactions: Record<string, number>;
  };
  matured: null | {
    n: number;
    mae: { falcon_v2: number; market_event_implied: number; naive: number; raw_straddle: number };
    falcon_minus_market_err: MeanCi | null;
    falcon_closer: { n: number; k: number; rate: number; ci: { lo: number; hi: number } | null };
    interval_50: { n: number; inside: number; rate: number; ci: { lo: number; hi: number } | null };
    interval_80: { n: number; inside: number; rate: number; ci: { lo: number; hi: number } | null };
    mean_realized_abs: number;
    mean_forecast: number;
    mean_abnormal_abs: number | null;
    abnormal_n: number;
  };
  warnings: string[];
};

/**
 * Falcon v2's live record from earnings_forecasts rows: only `scored` rows
 * written before the reaction opened count; matured = resolved with status
 * ok, pending = not resolved yet, excluded = resolved without a score. Means
 * are clustered by reaction session. Pure.
 */
export function summarizeLocks(rows: readonly LockRead[]): LiveRecord {
  const scored = rows.filter((r) => r.scored === true);
  const late = scored.filter((r) => r.written_before_reaction === false);
  const fair = scored.filter((r) => r.written_before_reaction !== false);
  const pending = fair.filter((r) => r.resolved_at === null || r.resolved_at === undefined);
  const resolved = fair.filter((r) => !(r.resolved_at === null || r.resolved_at === undefined));
  const ok = resolved.filter((r) => r.status === "ok" && num(r.err_v2) !== null && num(r.err_implied) !== null);
  const excluded = resolved.filter((r) => !ok.includes(r));
  const byReason: Record<string, number> = {};
  for (const r of excluded) byReason[String(r.status ?? "unknown")] = (byReason[String(r.status ?? "unknown")] ?? 0) + 1;
  const next: Record<string, number> = {};
  for (const r of pending) next[day(r.react_latest)] = (next[day(r.react_latest)] ?? 0) + 1;
  const sessions = fair.map((r) => day(r.snapshot_session)).sort();
  const warnings: string[] = [];
  if (late.length) warnings.push(`${late.length} scored locks were written after their reaction session opened (a catch-up run) and are left out of every figure.`);
  if (ok.length < LIVE_MIN_SAMPLE) warnings.push(`Only ${ok.length} matured releases (fewer than ${LIVE_MIN_SAMPLE}): too few to call Falcon v2 better or worse than the market live; quote the backtest (research/earnings-forecast/report_v2.md) for that.`);
  let matured: LiveRecord["matured"] = null;
  if (ok.length) {
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const keys = ok.map((r) => day(r.react_day));
    const ev2 = ok.map((r) => num(r.err_v2)!);
    const eim = ok.map((r) => num(r.err_implied)!);
    const closer = ok.filter((r) => num(r.err_v2)! < num(r.err_implied)!).length;
    const in50 = ok.filter((r) => r.in50 === true).length;
    const in80 = ok.filter((r) => r.in80 === true).length;
    const abn = ok.map((r) => num(r.abn_abs)).filter((x): x is number => x !== null);
    matured = {
      n: ok.length,
      mae: { falcon_v2: avg(ev2), market_event_implied: avg(eim), naive: avg(ok.map((r) => num(r.err_naive) ?? 0)), raw_straddle: avg(ok.map((r) => num(r.err_straddle) ?? 0)) },
      falcon_minus_market_err: meanCi(
        ev2.map((e, j) => e - eim[j]!),
        keys,
      ),
      falcon_closer: { n: ok.length, k: closer, rate: closer / ok.length, ci: wilson(closer, ok.length) },
      interval_50: { n: ok.length, inside: in50, rate: in50 / ok.length, ci: wilson(in50, ok.length) },
      interval_80: { n: ok.length, inside: in80, rate: in80 / ok.length, ci: wilson(in80, ok.length) },
      mean_realized_abs: avg(ok.map((r) => num(r.realized_abs)!)),
      mean_forecast: avg(ok.map((r) => num(r.forecast)!)),
      mean_abnormal_abs: abn.length ? avg(abn) : null,
      abnormal_n: abn.length,
    };
  }
  return {
    sample: {
      scored_releases: fair.length,
      tickers: new Set(fair.map((r) => String(r.ticker))).size,
      matured: ok.length,
      pending: pending.length,
      excluded: excluded.length,
      excluded_by_reason: byReason,
      written_after_reaction_started: late.length,
      first_lock: sessions[0] ?? null,
      last_lock: sessions[sessions.length - 1] ?? null,
      next_reactions: Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 10)),
    },
    matured,
    warnings,
  };
}

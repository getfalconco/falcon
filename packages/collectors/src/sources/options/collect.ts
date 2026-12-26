/**
 * The options collector: every US-listed, liquid ticker given gets one OPRA
 * cbbo-1m snapshot at 15:45 New York of the latest completed session, turned
 * into a per-ticker record (chains.ts, cards.ts) and an IV percentile
 * against its own earlier rows once 20 exist.
 *
 * Sessions: the latest session whose 15:45 snapshot Databento has and the
 * ones before it (`sessions`), oldest first, each at its own 15:45 New York
 * (12:45 on early-close days) however late the run.
 *
 * Earnings straddles (shared/earnings-straddle.ts): releases come in through
 * `earnings`, confirmed dates only. On the last session before a release's
 * reaction, the reporting names (outside `tickers` too, through the same
 * liquidity gate) are priced and their row's metrics get
 * `earnings_straddle`, locked at that 15:45 snapshot.
 *
 * Display straddles: on every session, a name whose next release is within
 * UPCOMING_SESSIONS (10) NYSE sessions and whose reaction is still ahead
 * gets `earnings_straddle_daily` from the chain the session already pulls. A
 * row in `previous` is never bought again only for it.
 *
 * `alwaysTickers` are priced every session, inside or outside `tickers`,
 * past the liquidity gate, and first, so a short budget leaves the rest out
 * rather than them. A name OPRA lists no options for is returned as the skip
 * "no options listed"; a chain too thin for the block still returns its
 * earnings straddle.
 *
 * Order: snapshot (free metadata), what `previous` already has for that
 * session (never bought again), the liquidity gate on the rest (Yahoo
 * closes: price > $5 and a 20-day median dollar volume >= $5M, liquidity.ts),
 * then the pulls batch by batch.
 *
 * Money: every pull is priced with get_cost first and reserved in the
 * client's budget (shared/spend.ts). The budget, or Databento refusing for
 * billing, stops the pulls quietly: what was priced is returned, the summary
 * says why, nothing throws. `dryRun` only prices.
 */

import type { MarketData } from "./market.ts";
import { isLiquid, liquidityOf } from "./liquidity.ts";
import { addDays, nyInstantMs, nyseSessions } from "../../shared/abnormal.ts";
import type { DatabentoClient, PullOptions } from "../../shared/databento.ts";
import { US_TICKER } from "../../shared/tickers.ts";
import { mapPool, pickSnapshot, priceChains, snapshotMinute, type KnownEntry, type Skip, type Snapshot } from "./chains.ts";
import { UPCOMING_SESSIONS, releaseForSession, sessionAfter, upcomingRelease, type EarningsRelease } from "../../shared/earnings-straddle.ts";
import { OptionsRows, type OptionsRow } from "./rows.ts";

/** Parents a request: large chains in one request can pass Databento's gateway timeout (about 4 minutes). */
export const DEFAULT_DAILY_BATCH = 4;
/** Requests in flight: a request takes about 10 s plus its size, so the universe needs several at once. */
export const DEFAULT_DAILY_PARALLEL = 6;
export const DEFAULT_DAILY_MAX_MINUTES = 100;
/** Sessions a run fills (the latest and the ones before it): a missed or late run is caught up at each session's own 15:45. */
export const DEFAULT_DAILY_BACKFILL = 3;

const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/**
 * The snapshots a run fills, oldest first: the latest session whose snapshot
 * Databento has (chains.ts pickSnapshot) and the `n - 1` sessions before it.
 * Every one is that session's own snapshot minute, 15:45 New York (12:45 on
 * early-close days), however late the run is: the stored daily snapshot never
 * moves to "the latest available minute". Pure.
 */
export function snapshotsToFill(nowMs: number, availableEndMs: number | null, n = DEFAULT_DAILY_BACKFILL): Snapshot[] {
  const latest = pickSnapshot(nowMs, availableEndMs);
  if (!latest) return [];
  const sessions = nyseSessions(addDays(latest.date, -Math.max(10, 3 * n)), latest.date).slice(-Math.max(1, n));
  return sessions.map((date) => {
    const minute = snapshotMinute(date);
    return { date, minute, asOfMs: nyInstantMs(date, minute), label: `${date} ${hhmm(minute)} ET` };
  });
}

/** Releases whose straddle belongs to session `date`, per ticker. Pure. */
export function straddlesDue(releases: ReadonlyMap<string, readonly EarningsRelease[]>, date: string): Map<string, EarningsRelease> {
  const out = new Map<string, EarningsRelease>();
  for (const [t, rs] of releases) {
    const r = releaseForSession(rs, date);
    if (r) out.set(t, r);
  }
  return out;
}

/** Releases within UPCOMING_SESSIONS of session `date` whose reaction is still ahead (the display straddle), per ticker. Pure. */
export function straddlesUpcoming(releases: ReadonlyMap<string, readonly EarningsRelease[]>, date: string, n = UPCOMING_SESSIONS): Map<string, EarningsRelease> {
  const out = new Map<string, EarningsRelease>();
  for (const [t, rs] of releases) {
    const r = upcomingRelease(rs, date, n);
    if (r) out.set(t, r);
  }
  return out;
}

export type DailyOptions = {
  client: DatabentoClient;
  /** Yahoo daily closes: the liquidity gate, beta and a fallback spot. */
  market: MarketData | null;
  tickers: readonly string[];
  log?: (line: string) => void;
  nowMs?: number;
  /** Only price the pulls (get_cost): nothing bought. */
  dryRun?: boolean;
  /** Rows of earlier runs: not bought again, and the history of the IV percentile. */
  previous?: Iterable<OptionsRow>;
  /** Each batch's rows as they are priced, so a run cut short loses nothing it paid for. */
  onRows?: (rows: OptionsRow[]) => void | Promise<void>;
  /** Skip the liquidity gate (every ticker is tried). */
  noLiquidity?: boolean;
  /** Priced every session whatever the gate says, inside or outside `tickers`, before the rest. */
  alwaysTickers?: readonly string[];
  batchSize?: number;
  /** Quote requests in flight at once. */
  pullConcurrency?: number;
  concurrency?: number;
  /** No new batch after this many minutes . */
  maxMinutes?: number;
  /** Sessions filled per run (default DEFAULT_DAILY_BACKFILL). */
  sessions?: number;
  /**
   * Earnings releases per ticker (dates New York) between two dates, the universe's and any other US ticker's
   * (confirmed dates only: shared/earnings-calendar-sources.ts). Tickers whose straddle belongs to a filled session are priced
   * that session (also outside `tickers`) and get metrics.earnings_straddle.
   */
  earnings?: (tickers: readonly string[], from: string, to: string) => Promise<{ releases: Map<string, EarningsRelease[]>; problems: string[] }>;
};

export type DailySummary = {
  snapshot: string | null;
  date: string | null;
  universe: number;
  /** Names of `alwaysTickers`, and how many sit outside `tickers`. */
  always: number;
  alwaysOutside: number;
  /** Already in `previous` (records and data skips). */
  stored: number;
  notLiquid: number;
  /** Names sent to Databento this run. */
  wanted: number;
  priced: number;
  skipped: Skip[];
  /** Reserved from the budget this run. */
  spendUsd: number;
  pricedUsd: number;
  batches: number;
  stopped: string | null;
  accountError: string | null;
  /** Per filled session, oldest first. */
  sessions: DailySession[];
  line: string;
};

/**
 * One filled session of a run. Straddle counts are what the session has after the run, stored by an earlier run or
 * priced by this one, so a later run of a session already filled does not report its straddles as missing.
 */
export type DailySession = {
  date: string;
  /** Names already stored (not bought again) and names priced this run. */
  stored: number;
  priced: number;
  /** Releases whose scored straddle belongs to this session, and how many have it. */
  earnings: number;
  straddles: number;
  /** The due releases without their scored straddle, and why (straddleCoverage). */
  missed?: Skip[];
  /** Names reporting within UPCOMING_SESSIONS, how many have a display straddle, and how many of those are new. */
  upcoming: number;
  display: number;
  displayNew?: number;
  /** The reporting names without a display straddle, and why. */
  displayMissed?: Skip[];
};

/**
 * Which reporting names have a straddle (`field`) at a session, stored earlier or priced this run, and why each
 * of the others has none: "not liquid" (the liquidity gate), the chain's own skip (poor chain, no quotes at the
 * snapshot, no options listed), "no straddle in the chain" (a record with no expiry covering the reaction or no
 * strike with a two-sided call and put), why it was not pulled (cap, time limit, a failed request), "stored
 * without one" (a row stored before the release was in its window: a display straddle is never bought again), or
 * "not pulled". Pure.
 */
export function straddleCoverage(
  names: Iterable<string>,
  field: "earningsStraddle" | "earningsStraddleDaily",
  at: { known: ReadonlyMap<string, KnownEntry>; fresh: ReadonlyMap<string, KnownEntry>; notLiquid: ReadonlySet<string>; skipped: readonly Skip[] },
): { have: number; fresh: number; missed: Skip[] } {
  const pullWhy = new Map(at.skipped.map((x) => [x.ticker, x.why]));
  const out = { have: 0, fresh: 0, missed: [] as Skip[] };
  for (const t of names) {
    const f = at.fresh.get(t);
    const k = at.known.get(t);
    if (f?.[field]) {
      out.have++;
      out.fresh++;
      continue;
    }
    if (!f && k?.[field]) {
      out.have++;
      continue;
    }
    const why = at.notLiquid.has(t)
      ? "not liquid"
      : f
        ? "skip" in f
          ? f.skip
          : "no straddle in the chain"
        : (pullWhy.get(t) ?? (k ? ("skip" in k ? k.skip : "stored without one") : "not pulled"));
    out.missed.push({ ticker: t, why });
  }
  return out;
}

const usd = (x: number) => `$${x.toFixed(2)}`;
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 160);

/** "reason n (AAA, BBB, ...)" per reason. Pure. */
export function reasons(skipped: ReadonlyArray<{ ticker: string; why: string }>): string {
  const by = new Map<string, string[]>();
  for (const x of skipped) {
    const k = x.why.startsWith("poor chain") ? "poor chain" : x.why.startsWith("compute failed") ? "compute failed" : x.why;
    by.set(k, [...(by.get(k) ?? []), x.ticker]);
  }
  return [...by].map(([k, ts]) => `${k} ${ts.length} (${ts.slice(0, 6).join(", ")}${ts.length > 6 ? ", ..." : ""})`).join(", ");
}

/** Prices the universe for the latest completed session. Never throws for data, budget or account problems. */
export async function collectOptions(opts: DailyOptions): Promise<DailySummary> {
  const { client } = opts;
  const log = opts.log ?? (() => undefined);
  const nowMs = opts.nowMs ?? Date.now();
  const rows = new OptionsRows(opts.previous);
  const spentBefore = client.guard.spentUsd;
  const s: DailySummary = {
    snapshot: null,
    date: null,
    universe: opts.tickers.length,
    always: 0,
    alwaysOutside: 0,
    stored: 0,
    notLiquid: 0,
    wanted: 0,
    priced: 0,
    skipped: [],
    spendUsd: 0,
    pricedUsd: 0,
    batches: 0,
    stopped: null,
    accountError: null,
    sessions: [],
    line: "",
  };
  const finish = () => {
    s.line = dailyLine(s, opts.dryRun === true);
    return s;
  };
  let availableEndMs: number | null = null;
  try {
    const range = await client.getDatasetRange("OPRA.PILLAR");
    const ms = Date.parse(range.schema?.["cbbo-1m"]?.end ?? range.end);
    availableEndMs = Number.isFinite(ms) ? ms : null;
  } catch (err) {
    // An account refusal shows again on the first pull, which stops the job there.
    log(`options: dataset range unavailable (${errText(err)}); assuming the latest session is there`);
  }
  const snaps = snapshotsToFill(nowMs, availableEndMs, opts.sessions ?? DEFAULT_DAILY_BACKFILL);
  if (!snaps.length) {
    s.stopped = "no session snapshot available";
    return finish();
  }
  const last = snaps[snaps.length - 1]!;
  s.snapshot = last.label;
  s.date = last.date;

  // Earnings releases around the filled sessions: from the first one to the end of the last one's display window.
  let releases = new Map<string, EarningsRelease[]>();
  if (opts.earnings) {
    try {
      const got = await opts.earnings(opts.tickers, snaps[0]!.date, sessionAfter(last.date, UPCOMING_SESSIONS));
      releases = got.releases;
      if (got.problems.length) log(`options: earnings calendar: ${got.problems.slice(0, 3).join("; ")}`);
    } catch (err) {
      log(`options: earnings calendar unavailable (${errText(err)}); no straddles this run`);
    }
  }

  const pull: PullOptions = { dryRun: opts.dryRun === true };
  const deadlineMs = Date.now() + (opts.maxMinutes ?? DEFAULT_DAILY_MAX_MINUTES) * 60_000;
  const universe = new Set(opts.tickers);
  const always = new Set([...(opts.alwaysTickers ?? [])].map((t) => t.trim().toUpperCase()).filter((t) => US_TICKER.test(t)));
  s.always = always.size;
  s.alwaysOutside = [...always].filter((t) => !universe.has(t)).length;

  // Oldest session first, so a session's IV percentile sees the ones before it.
  for (const snap of snaps) {
    if (s.stopped) break;
    const due = straddlesDue(releases, snap.date);
    const upcoming = straddlesUpcoming(releases, snap.date);
    const extra = [...new Set([...due.keys(), ...upcoming.keys()])].filter((t) => !universe.has(t) && !always.has(t) && US_TICKER.test(t));
    const row: DailySession = { date: snap.date, stored: 0, priced: 0, earnings: due.size, straddles: 0, upcoming: upcoming.size, display: 0 };
    s.sessions.push(row);
    let known: ReadonlyMap<string, KnownEntry> = new Map();
    let thin: ReadonlySet<string> = new Set();
    let out: Awaited<ReturnType<typeof priceChains>> | null = null;
    // However the session ends (filled, nothing to price, a cap): which reporting names have their straddles, and why not.
    const settle = () => {
      const at = { known, fresh: out?.fresh ?? new Map<string, KnownEntry>(), notLiquid: thin, skipped: out?.skipped ?? [] };
      const scored = straddleCoverage(due.keys(), "earningsStraddle", at);
      const display = straddleCoverage(upcoming.keys(), "earningsStraddleDaily", at);
      Object.assign(row, { straddles: scored.have, missed: scored.missed, display: display.have, displayNew: display.fresh, displayMissed: display.missed });
    };
    try {
      // What `previous` already has for this session; a reporting name without its scored straddle is priced again
      // (a missing display straddle never is: it is not worth a second pull).
      // `alwaysTickers` go first, so a short budget cuts the rest rather than them.
      let todo = [...always, ...opts.tickers.filter((t) => !always.has(t)), ...extra];
      known = rows.known(snap.date, todo);
      const done = (t: string) => {
        const k = known.get(t);
        if (!k) return false;
        if (!due.has(t) || "skip" in k) return true;
        return !!k.earningsStraddle;
      };
      row.stored = [...known.keys()].filter(done).length;
      todo = todo.filter((t) => !done(t));
      s.stored += row.stored;
      log(`options: ${s.universe} tickers${s.alwaysOutside ? ` + ${s.alwaysOutside} always priced` : ""}${extra.length ? ` + ${extra.length} reporting outside the universe` : ""}, ${row.stored} already had for ${snap.label}, ${todo.length} to check, ${due.size} straddles due`);

      // Liquidity gate as of the snapshot session ; `alwaysTickers` pass.
      const gated = todo.filter((t) => !always.has(t));
      if (opts.market && !opts.noLiquidity && gated.length) {
        const from = addDays(snap.date, -420);
        const market = opts.market;
        const ok = await mapPool(gated, opts.concurrency ?? 6, async (t) => isLiquid(liquidityOf(await market.dailyCloses(t, from, snap.date).catch(() => []))));
        thin = new Set(gated.filter((_, i) => !ok[i]));
        s.notLiquid += thin.size;
        todo = todo.filter((t) => !thin.has(t));
        log(`options: ${todo.length} to price (${todo.filter((t) => always.has(t)).length} always priced), ${thin.size} left out (price <= $5, thin volume or no Yahoo history)`);
      }
      s.wanted += todo.length;
      if (!todo.length) continue;
      out = await priceChains(todo, {
          client,
          market: opts.market,
          log,
          pull,
          snapshot: snap,
          earnings: due,
          upcoming,
          batchSize: opts.batchSize ?? DEFAULT_DAILY_BATCH,
          pullConcurrency: opts.pullConcurrency ?? DEFAULT_DAILY_PARALLEL,
          concurrency: opts.concurrency,
          deadlineMs,
          progressEvery: 25,
          onBatch: async (entries: ReadonlyMap<string, KnownEntry>) => {
            await opts.onRows?.(rows.add(snap.date, entries));
          },
        });
      row.priced = out.priced;
      s.priced += out.priced;
      s.pricedUsd += out.pricedUsd;
      s.batches += out.batches;
      s.skipped.push(...out.skipped);
      s.stopped = out.stopped;
      s.accountError = out.accountError;
    } finally {
      settle();
    }
  }
  s.spendUsd = client.guard.spentUsd - spentBefore;
  return finish();
}

/** One summary line. Pure. */
export function dailyLine(s: DailySummary, dryRun = false): string {
  if (!s.snapshot) return `options: skipped (${s.stopped ?? "no snapshot"})`;
  const head = dryRun
    ? `options (dry run): ${s.wanted} names at ${s.snapshot} would cost ${usd(s.pricedUsd)}`
    : `options: ${s.priced} of ${s.wanted} names priced at ${s.snapshot}`;
  const ctx = `; universe ${s.universe}${s.always ? `, always priced ${s.always} (${s.alwaysOutside} outside the universe)` : ""}, already had ${s.stored}, not liquid ${s.notLiquid}`;
  const left = s.skipped.length ? `; left out ${s.skipped.length}: ${reasons(s.skipped)}` : "";
  const stop = s.stopped ? `; stopped: ${s.stopped}` : "";
  const filled = s.sessions.length > 1 ? `; sessions ${s.sessions.map((x) => `${x.date} +${x.priced}`).join(", ")}` : "";
  // Scored straddles over every filled session (stored earlier or priced now), with the misses named.
  const st = s.sessions.reduce((a, x) => a + x.straddles, 0);
  const due = s.sessions.reduce((a, x) => a + x.earnings, 0);
  const missed = s.sessions.flatMap((x) => x.missed ?? []);
  // Display straddles: new this run, and the latest session's coverage (each filled session counts the same names again).
  const latest = s.sessions[s.sessions.length - 1];
  const dispNew = s.sessions.reduce((a, x) => a + (x.displayNew ?? 0), 0);
  const gaps = latest?.displayMissed ?? [];
  const straddles = `${due ? `; earnings straddles ${st} of ${due} due${missed.length ? ` (none for ${reasons(missed)})` : ""}` : ""}${
    latest?.upcoming ? `; display straddles ${dispNew} new, ${latest.display} of ${latest.upcoming} names reporting within ${UPCOMING_SESSIONS} sessions have one at ${latest.date}${gaps.length ? ` (none for ${reasons(gaps)})` : ""}` : ""
  }`;
  return `${head}${ctx}${filled}${straddles}${left}${stop}; ${usd(s.spendUsd)} spent`;
}

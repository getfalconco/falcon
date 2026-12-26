// Falcon v2's earnings forecast (src/analysis/forecast/earnings-lock.ts): which release is scored from which session,
// and the resolver's math.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  closesSinceListing,
  computeFalconV2,
  historyInputs,
  lockCandidates,
  lockSessionOf,
  lockMinute,
  lockRowOf,
  resolveLock,
  summarizeLocks,
  type ResolveIn,
  type StoredStraddleRow,
} from "../src/analysis/forecast/earnings-lock.ts";
import type { V2LiveParams } from "../src/analysis/forecast/earnings-move.ts";
import { snapshotMinute } from "../src/sources/options/chains.ts";
import type { DailyStraddle, EarningsTime } from "../src/shared/earnings-straddle.ts";
import { nyInstantMs, nyseSessions } from "../src/shared/abnormal.ts";

const PARAMS: V2LiveParams & { generated: string } = { asOf: "2026-11-29", fitMonth: "2026-11", c: 0.6, w: 0.55, nFit: 8396, qLo: -1.7, qHi: 1.05, qLo50: -0.75, qHi50: 0.45, nResid: 8617, generated: "2026-11-29T14:18:11.848Z" };
const iso = (session: string) => new Date(nyInstantMs(session, lockMinute(session))).toISOString();

/** A stored display straddle of `session` for a release. */
function straddle(session: string, date: string, time: EarningsTime, implied = 0.09, extra: Partial<DailyStraddle> = {}): DailyStraddle {
  return {
    implied_move: implied,
    expiry: "2026-12-04",
    strike: 100,
    call_mid: (implied * 100) / 2 + 0.1,
    put_mid: (implied * 100) / 2 - 0.1,
    spot: 100,
    as_of: iso(session),
    dte: 7,
    source_minute: `${session} 15:45 ET`,
    earnings_date: date,
    earnings_time: time,
    reaction_day: date,
    source: "OPRA.PILLAR cbbo-1m via Databento",
    session,
    t1: nyseSessions(session, "2026-12-04").length - 1,
    ...extra,
  };
}

/** Closes on every session up to `to`, alternating +1% / -1%. */
function closes(to: string): Array<{ date: string; close: number; volume: number }> {
  let px = 100;
  return nyseSessions("2026-09-01", to).map((date, i) => {
    if (i > 0) px *= 1 + 0.01 * (i % 2 ? 1 : -1);
    return { date, close: px, volume: 1000 };
  });
}

const EVENTS = [0.02, 0.04, 0.06, 0.08, 0.1, 0.03, 0.05, 0.07, 0.09].map((m, i) => ({
  event_date: `${2024 + Math.floor(i / 4)}-${String((i % 4) * 3 + 1).padStart(2, "0")}-15`,
  event_kind: "earnings",
  flags: [] as string[],
  stock_return_d0: i % 2 ? -m : m,
}));

describe("the lock: one row per release, only from its lock session", () => {
  it("the snapshot minute is the options job's own (15:45, 12:45 on early-close days)", () => {
    for (const d of ["2026-11-25", "2026-11-27", "2026-12-24", "2026-12-02"]) assert.equal(lockMinute(d), snapshotMinute(d));
    assert.equal(iso("2026-11-27"), "2026-11-27T17:45:00.000Z");
    assert.equal(iso("2026-12-02"), "2026-12-02T20:45:00.000Z");
  });

  /** The sessions of `sessions` that lock a release (a run on any other one writes nothing). */
  const scoredSessions = (date: string, time: EarningsTime, sessions: string[]) =>
    sessions.filter((s) => {
      const [c] = lockCandidates([{ ticker: "XYZ", as_of: s, daily: straddle(s, date, time), scored: null }], s);
      const f = c && computeFalconV2({ straddle: { implied: 0.09, expiry: "2026-12-04", spot: 100, session: s }, closes: closes(s), skipDays: new Set(), history: historyInputs("XYZ", EVENTS, []).history, params: PARAMS }).forecast;
      return c && f && lockRowOf({ candidate: c, computed: f, history: [], params: PARAMS, writtenAtMs: Date.parse(iso(s)) + 3 * 3600_000 }).scored;
    });

  it("BMO: only the session before the report day; AMC: only the report day; every other session locks nothing", () => {
    const window = nyseSessions("2026-11-18", "2026-12-03");
    assert.deepEqual(scoredSessions("2026-12-03", "before_open", window.filter((s) => s < "2026-12-03")), ["2026-12-02"]);
    assert.deepEqual(scoredSessions("2026-12-03", "after_close", window), ["2026-12-03"]);
    assert.deepEqual(scoredSessions("2026-12-03", "during", window.filter((s) => s < "2026-12-03")), ["2026-12-02"]);
    for (const t of ["before_open", "after_close", "during", "unknown"] as const) {
      for (const s of window) {
        if (s === lockSessionOf({ date: "2026-12-03", time: t })) continue;
        assert.equal(lockCandidates([{ ticker: "XYZ", as_of: s, daily: straddle(s, "2026-12-03", t), scored: straddle(s, "2026-12-03", t) }], s).length, 0, `${t} on ${s}`);
      }
    }
    // Time unknown: never scored, on any session (the reaction session itself is unknown).
    assert.deepEqual(scoredSessions("2026-12-03", "unknown", window.filter((s) => s < "2026-12-03")), []);
  });

  it("a Monday BMO report: the Friday early close at 12:45 New York; another minute locks nothing", () => {
    const [c] = lockCandidates([{ ticker: "XYZ", as_of: "2026-11-27", daily: straddle("2026-11-27", "2026-11-30", "before_open"), scored: null }], "2026-11-27");
    const f = computeFalconV2({ straddle: { implied: 0.09, expiry: "2026-12-04", spot: 100, session: "2026-11-27" }, closes: closes("2026-11-27"), skipDays: new Set(), history: historyInputs("XYZ", EVENTS, []).history, params: PARAMS }).forecast!;
    const row = lockRowOf({ candidate: c!, computed: f, history: [], params: PARAMS, writtenAtMs: Date.parse("2026-11-27T23:00:00Z") });
    assert.equal(row.scored, true);
    assert.equal(row.as_of, "2026-11-27T17:45:00.000Z");
    assert.equal(row.written_before_reaction, true);
    // 15:45 on an early-close day is not its snapshot minute.
    const off = lockCandidates([{ ticker: "XYZ", as_of: "2026-11-27", daily: straddle("2026-11-27", "2026-11-30", "before_open", 0.09, { as_of: "2026-11-27T20:45:00.000Z" }), scored: null }], "2026-11-27");
    assert.equal(off.length, 0);
    // And 12:45 on a full day is not either.
    assert.equal(lockCandidates([{ ticker: "XYZ", as_of: "2026-12-02", daily: straddle("2026-12-02", "2026-12-03", "before_open", 0.09, { as_of: "2026-12-02T17:45:00.000Z" }), scored: null }], "2026-12-02").length, 0);
    // A catch-up write after the reaction opened is flagged.
    assert.equal(lockRowOf({ candidate: c!, computed: f, history: [], params: PARAMS, writtenAtMs: nyInstantMs("2026-11-30", 10 * 60) }).written_before_reaction, false);
  });

  it("candidates: one per ticker, the display straddle first, lock-session releases only, at the snapshot minute only", () => {
    const rows: StoredStraddleRow[] = [
      { ticker: "AAA", as_of: "2026-12-02", daily: straddle("2026-12-02", "2026-12-03", "before_open", 0.08), scored: straddle("2026-12-02", "2026-12-03", "before_open", 0.07) },
      { ticker: "BBB", as_of: "2026-12-02", daily: null, scored: straddle("2026-12-02", "2026-12-03", "before_open", 0.05) },
      { ticker: "BB2", as_of: "2026-12-02", daily: straddle("2026-12-02", "2026-12-03", "after_close", 0.05), scored: null }, // AMC: locks on Dec 3
      { ticker: "FFF", as_of: "2026-12-02", daily: straddle("2026-12-02", "2026-12-03", "before_open", 0.06, { as_of: "2026-12-02T19:00:00.000Z" }), scored: straddle("2026-12-02", "2026-12-03", "before_open", 0.04) },
      { ticker: "CCC", as_of: "2026-12-02", daily: straddle("2026-12-02", "2026-12-31", "before_open"), scored: null }, // a later release
      { ticker: "DDD", as_of: "2026-12-02", daily: straddle("2026-12-02", "2026-12-02", "before_open"), scored: null }, // reacted already
      { ticker: "EEE", as_of: "2026-12-01", daily: straddle("2026-12-01", "2026-12-03", "before_open"), scored: null }, // other session
    ];
    const c = lockCandidates(rows, "2026-12-02");
    assert.deepEqual(
      c.map((x) => [x.ticker, x.straddle.implied_move]),
      [
        ["AAA", 0.08],
        ["BBB", 0.05],
        ["FFF", 0.04],
      ],
    );
  });
});

describe("resolve: the backtest's window", () => {
  const row = (time: EarningsTime, react: string, react2 = react): ResolveIn["row"] => ({ report_time: time, react_earliest: react, react_latest: react2, forecast: 0.05, lo80: 0.01, hi80: 0.12, lo50: 0.03, hi50: 0.07, event_implied: 0.04, straddle_raw: 0.08, naive: 0.06 });
  const px = (m: Record<string, number>, vol = 1000) => new Map(Object.entries(m).map(([d, close]) => [d, { close, volume: vol }]));
  const xlk = { ticker: "XLK", closes: new Map([["2026-12-02", 100], ["2026-12-03", 99], ["2026-12-04", 101]]), source: "test" };

  it("BMO: prior close to the report day's close; errors against v2, the market and the naive", () => {
    const o = resolveLock({ row: row("before_open", "2026-12-03"), lastClosed: "2026-12-03", closes: px({ "2026-12-02": 100, "2026-12-03": 94 }), splitDays: [], bench: xlk })!;
    assert.equal(o.status, "ok");
    assert.equal(o.base_day, "2026-12-02");
    assert.equal(o.react_day, "2026-12-03");
    assert.ok(Math.abs(o.realized_raw! - -0.06) < 1e-12);
    assert.ok(Math.abs(o.realized_abs! - 0.06) < 1e-12);
    assert.ok(Math.abs(o.benchmark_return! - -0.01) < 1e-12);
    assert.ok(Math.abs(o.realized_abn! - -0.05) < 1e-12);
    assert.ok(Math.abs(o.abn_abs! - 0.05) < 1e-12);
    assert.ok(Math.abs(o.err_v2! - 0.01) < 1e-12);
    assert.ok(Math.abs(o.err_implied! - 0.02) < 1e-12);
    assert.ok(Math.abs(o.err_naive! - 0) < 1e-12);
    assert.ok(Math.abs(o.err_straddle! - 0.02) < 1e-12);
    assert.equal(o.in50, true);
    assert.equal(o.in80, true);
    assert.equal(o.benchmark, "XLK");
  });

  it("AMC: the report day's close to the next close; pending until that session closes", () => {
    const r = row("after_close", "2026-12-04");
    const c = px({ "2026-12-03": 50, "2026-12-04": 55 });
    assert.equal(resolveLock({ row: r, lastClosed: "2026-12-03", closes: c, splitDays: [], bench: xlk }), null);
    const o = resolveLock({ row: r, lastClosed: "2026-12-04", closes: c, splitDays: [], bench: xlk })!;
    assert.equal(o.base_day, "2026-12-03");
    assert.ok(Math.abs(o.realized_abs! - 0.1) < 1e-12);
    assert.ok(Math.abs(o.realized_abn! - (0.1 - (101 / 99 - 1))) < 1e-12);
    assert.equal(o.in50, false);
    assert.equal(o.in80, true);
  });

  it("missing closes wait, then exclude; halts, splits and unknown times are excluded", () => {
    const r = row("before_open", "2026-12-03");
    assert.equal(resolveLock({ row: r, lastClosed: "2026-12-04", closes: px({ "2026-12-02": 100 }), splitDays: [], bench: xlk }), null);
    assert.equal(resolveLock({ row: r, lastClosed: "2026-12-17", closes: px({ "2026-12-02": 100 }), splitDays: [], bench: xlk })!.status, "excluded: missing price in window");
    assert.equal(resolveLock({ row: r, lastClosed: "2026-12-03", closes: px({ "2026-12-02": 100, "2026-12-03": 94 }, 0), splitDays: [], bench: xlk })!.status, "excluded: halt (zero volume in window)");
    assert.equal(resolveLock({ row: r, lastClosed: "2026-12-03", closes: px({ "2026-12-02": 100, "2026-12-03": 47 }), splitDays: ["2026-12-03"], bench: xlk })!.status, "excluded: stock split in window");
    const u = resolveLock({ row: row("unknown", "2026-12-03", "2026-12-04"), lastClosed: "2026-12-04", closes: px({}), splitDays: [], bench: xlk })!;
    assert.equal(u.status, "excluded: timing unknown");
    assert.equal(u.err_v2, null);
    // No benchmark yet: wait; after the wait the raw move is scored without the abnormal one.
    assert.equal(resolveLock({ row: r, lastClosed: "2026-12-03", closes: px({ "2026-12-02": 100, "2026-12-03": 94 }), splitDays: [], bench: null }), null);
    const nb = resolveLock({ row: r, lastClosed: "2026-12-17", closes: px({ "2026-12-02": 100, "2026-12-03": 94 }), splitDays: [], bench: null })!;
    assert.equal(nb.status, "ok");
    assert.equal(nb.realized_abn, null);
  });

});

describe("a reused ticker (prices_listings)", () => {
  // XYZ lists on 2026-11-05: the earlier holder's bars (another level, 8% swings) and reactions are not its own.
  const LISTED = "2026-11-05";
  const own = closes("2026-12-03");
  const oldBars = own.filter((c) => c.date < LISTED).map((c, i) => ({ ...c, close: 20 * (i % 2 ? 1.08 : 1) }));
  const rawCloses = [...oldBars, ...own.filter((c) => c.date >= LISTED)];
  // Four reactions of the current security, dated on weekends so no s^2 return is skipped for them.
  const ownEvents = ["2026-11-07", "2026-11-08", "2026-11-14", "2026-11-15"].map((event_date, i) => ({ event_date, event_kind: "earnings", flags: [] as string[], stock_return_d0: 0.11 + 0.01 * i }));
  const rawEvents = [...EVENTS, ...ownEvents];
  it("historyInputs and closesSinceListing drop what is dated before the listing start, and nothing without one", () => {
    const cut = historyInputs("XYZ", rawEvents, ["2026-06-01", "2026-11-20"], LISTED);
    assert.deepEqual(cut.history.map((h) => h.eventDate), ["2026-11-07", "2026-11-08", "2026-11-14", "2026-11-15"]);
    assert.deepEqual([...cut.skip].sort(), ["2026-11-07", "2026-11-08", "2026-11-14", "2026-11-15", "2026-11-20"]);
    assert.equal(historyInputs("XYZ", rawEvents, [], null).history.length, rawEvents.length);
    assert.equal(closesSinceListing(rawCloses, LISTED)[0]!.date, LISTED);
    assert.equal(closesSinceListing(rawCloses, null).length, rawCloses.length);
  });

});

describe("the live record", () => {
  it("counts scored rows only, matured apart from pending, catch-up locks left out", () => {
    const base = { scored: true, written_before_reaction: true, ticker: "A", snapshot_session: "2026-12-02", react_latest: "2026-12-03", forecast: 0.05 };
    const rows = [
      { ...base, resolved_at: "x", status: "ok", react_day: "2026-12-03", err_v2: 0.01, err_implied: 0.02, err_naive: 0, err_straddle: 0.03, realized_abs: 0.06, abn_abs: 0.05, in50: true, in80: true },
      { ...base, ticker: "B", resolved_at: "x", status: "ok", react_day: "2026-12-03", err_v2: 0.03, err_implied: 0.01, err_naive: 0.02, err_straddle: 0.04, realized_abs: 0.02, abn_abs: null, in50: false, in80: true },
      { ...base, ticker: "C", resolved_at: null, react_latest: "2026-12-05" },
      { ...base, ticker: "D", resolved_at: "x", status: "excluded: timing unknown" },
      { ...base, ticker: "E", written_before_reaction: false, resolved_at: "x", status: "ok", err_v2: 0.5, err_implied: 0.5 },
      { ...base, ticker: "F", scored: false, resolved_at: "x", status: "ok", err_v2: 0.5, err_implied: 0.5 },
    ];
    const r = summarizeLocks(rows);
    assert.equal(r.sample.scored_releases, 4);
    assert.equal(r.sample.matured, 2);
    assert.equal(r.sample.pending, 1);
    assert.equal(r.sample.excluded, 1);
    assert.equal(r.sample.written_after_reaction_started, 1);
    assert.deepEqual(r.sample.next_reactions, { "2026-12-05": 1 });
    assert.ok(Math.abs(r.matured!.mae.falcon_v2 - 0.02) < 1e-12);
    assert.ok(Math.abs(r.matured!.mae.market_event_implied - 0.015) < 1e-12);
    assert.equal(r.matured!.falcon_closer.k, 1);
    assert.equal(r.matured!.interval_50.inside, 1);
    assert.equal(r.matured!.interval_80.inside, 2);
    assert.equal(r.matured!.abnormal_n, 1);
    assert.ok(r.warnings.some((w) => w.includes("fewer than 30")));
    assert.equal(summarizeLocks([]).matured, null);
  });
});

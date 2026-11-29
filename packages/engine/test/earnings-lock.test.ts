// Falcon v2's earnings forecast lock (src/forecast/earnings-lock.ts, earnings-lock-store.ts): which row is scored,
// the insert-only store, the resolver's math, and that the ticker page's card (apps/web/lib/earnings-move.ts) and the
// lock give the same numbers from the same inputs. A fake in-memory Postgres stands in for Supabase.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buildEarningsCard, type CardInputs } from "../../../apps/web/lib/earnings-move.ts";
import {
  FALCON_V2_MODEL,
  OUTCOME_COLUMNS,
  closesSinceListing,
  computeFalconV2,
  historyInputs,
  lockCandidates,
  lockSessionOf,
  lockMinute,
  lockRowOf,
  resolveLock,
  summarizeLocks,
  type LockRow,
  type ResolveIn,
  type StoredStraddleRow,
} from "../src/forecast/earnings-lock.ts";
import { LOCK_COLUMNS, insertLocksSql, lockSessions, resolveLockSql, resolveOpen, type Queryable } from "../src/forecast/earnings-lock-store.ts";
import type { V2LiveParams } from "../src/forecast/earnings-move.ts";
import type { CalendarRow } from "../src/options/earnings-calendar.ts";
import { snapshotMinute } from "../src/options/chains.ts";
import type { DailyStraddle, EarningsTime } from "../src/options/earnings-straddle.ts";
import { ENGINE_ROOT } from "../src/http.ts";
import { nyInstantMs, nyseSessions } from "../src/study/abnormal.ts";

const PARAMS: V2LiveParams & { generated: string } = { asOf: "2026-11-29", fitMonth: "2026-11", c: 0.6, w: 0.55, nFit: 8396, qLo: -1.7, qHi: 1.05, qLo50: -0.75, qHi50: 0.45, nResid: 8617, generated: "2026-11-29T14:18:11.848Z" };
const LOCK_PARAMS = { params: PARAMS, sha256: "abc" };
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

/* ------------------------------------------------------------------ a fake Postgres */

type Row = Record<string, unknown>;

/**
 * Enough of Postgres for the lock store: options_daily, prices_daily, historical_events, prices_splits,
 * earnings_forecasts, prices_listings (missing, 42P01, unless `listings` is given) and earnings_calendar (by
 * default every stored straddle's release, confirmed long before; `calendar: null`: the table is missing).
 */
function fakeDb(data: {
  options: Array<StoredStraddleRow>;
  prices: Array<{ ticker: string; date: string; close: number; volume: number }>;
  events: Array<Row & { ticker: string }>;
  splits?: Array<{ ticker: string; date: string }>;
  listings?: Array<{ ticker: string; d: string }>;
  calendar?: CalendarRow[] | null;
}) {
  const calendar =
    data.calendar === undefined
      ? data.options.flatMap((o) =>
          [o.daily, o.scored]
            .filter((v): v is DailyStraddle => !!v)
            .map((v) => calRow(o.ticker, v.earnings_date, v.earnings_time)),
        )
      : data.calendar;
  const locks = new Map<string, Row>();
  const sqls: string[] = [];
  const db: Queryable & { locks: Map<string, Row>; sqls: string[] } = {
    locks,
    sqls,
    async query(sql: string, p: unknown[] = []) {
      sqls.push(sql);
      if (sql.includes("from public.prices_listings")) {
        if (!data.listings) throw Object.assign(new Error('relation "public.prices_listings" does not exist'), { code: "42P01" });
        return { rows: data.listings.filter((r) => (p[0] as string[]).includes(r.ticker)) };
      }
      if (sql.includes("from public.earnings_calendar")) {
        if (calendar === null) throw Object.assign(new Error('relation "public.earnings_calendar" does not exist'), { code: "42P01" });
        return { rows: calendar.filter((r) => (p[0] as string[]).includes(r.ticker)) };
      }
      if (sql.includes("from public.options_daily")) return { rows: data.options.filter((r) => r.as_of === p[0]) };
      if (sql.includes("from public.prices_daily")) {
        const ts = p[0] as string[];
        return { rows: data.prices.filter((r) => ts.includes(r.ticker) && r.date >= (p[1] as string) && r.date <= (p[2] as string)) };
      }
      if (sql.includes("distinct on (ticker) ticker, sector_etf")) return { rows: [{ ticker: "XYZ", sector_etf: "XLK" }] };
      if (sql.includes("from public.historical_events")) return { rows: data.events.filter((r) => (p[0] as string[]).includes(r.ticker)) };
      if (sql.includes("from public.prices_splits")) return { rows: (data.splits ?? []).filter((r) => (p[0] as string[]).includes(r.ticker)) };
      if (sql.startsWith("select event_key from public.earnings_forecasts")) return { rows: [...locks.values()].filter((r) => (p[0] as string[]).includes(String(r.event_key))) };
      if (sql.startsWith("insert into public.earnings_forecasts")) {
        assert.match(sql, /on conflict do nothing returning key$/);
        const n = LOCK_COLUMNS.length;
        const out: Row[] = [];
        for (let i = 0; i < p.length; i += n) {
          const r: Row = {};
          LOCK_COLUMNS.forEach((c, k) => (r[c] = p[i + k]));
          // The unique key and the one-row-per-release index.
          const dupScored = [...locks.values()].some((x) => x.event_key === r.event_key);
          if (locks.has(String(r.key)) || dupScored) continue;
          locks.set(String(r.key), { ...r, resolved_at: null });
          out.push({ key: r.key });
        }
        return { rows: out };
      }
      if (sql.startsWith("select key, ticker, report_time")) {
        return { rows: [...locks.values()].filter((r) => r.resolved_at === null && String(r.react_latest) <= (p[0] as string)) };
      }
      if (sql.startsWith("update public.earnings_forecasts")) {
        const r = locks.get(String(p[0]));
        if (!r || r.resolved_at !== null) return { rows: [], rowCount: 0 };
        OUTCOME_COLUMNS.forEach((c, i) => (r[c] = p[i + 1]));
        r.resolved_at = "now";
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`unexpected sql: ${sql.slice(0, 80)}`);
    },
  };
  return db;
}

/** A stored calendar row: confirmed, undisputed, lockable since long before any snapshot here. */
function calRow(ticker: string, date: string, time: EarningsTime, extra: Partial<CalendarRow> = {}): CalendarRow {
  const lockable = time !== "unknown";
  return { ticker, report_date: date, report_time: time, status: "confirmed", conflict: false, source: "yahoo", sources: [], first_seen_at: "2026-11-01T00:00:00.000Z", lockable_since: lockable ? "2026-11-01T00:00:00.000Z" : null, fetched_at: "2026-11-01T00:00:00.000Z", ...extra };
}

const SESSIONS = nyseSessions("2026-11-18", "2026-12-02");
const fixture = () =>
  fakeDb({
    options: SESSIONS.map((s, i) => ({ ticker: "XYZ", as_of: s, daily: straddle(s, "2026-12-03", "before_open", 0.08 + 0.001 * i), scored: s === "2026-12-02" ? straddle(s, "2026-12-03", "before_open", 0.08 + 0.001 * i) : null })),
    prices: closes("2026-12-03").map((c) => ({ ticker: "XYZ", ...c })),
    events: EVENTS.map((e) => ({ ticker: "XYZ", ...e })),
  });

describe("the store: insert-only", () => {
  it("the earlier sessions write nothing, the lock session exactly one scored row, and a rerun changes nothing", async () => {
    const db = fixture();
    const now = Date.parse("2026-12-02T23:00:00Z");
    const early = await lockSessions(db, SESSIONS.filter((s) => s < "2026-12-02"), { nowMs: now, params: LOCK_PARAMS });
    assert.equal(early.reduce((a, s) => a + s.candidates + s.inserted, 0), 0);
    assert.equal(db.locks.size, 0);
    const first = await lockSessions(db, SESSIONS, { nowMs: now, params: LOCK_PARAMS });
    assert.equal(db.locks.size, 1);
    assert.equal(first.reduce((a, s) => a + s.inserted, 0), 1);
    assert.deepEqual(first.filter((s) => s.inserted).map((s) => s.session), ["2026-12-02"]);
    const scored = [...db.locks.values()].filter((r) => r.scored);
    assert.equal(scored.length, 1);
    assert.equal(scored[0]!.snapshot_session, "2026-12-02");
    assert.equal(scored[0]!.as_of, "2026-12-02T20:45:00.000Z");
    assert.equal(scored[0]!.key, `${FALCON_V2_MODEL}:XYZ:2026-12-03:2026-12-02`);
    const before = JSON.stringify([...db.locks.values()]);
    const again = await lockSessions(db, SESSIONS, { nowMs: now + 86_400_000, params: { params: { ...PARAMS, c: 0.9 }, sha256: "other" } });
    assert.equal(again.reduce((a, s) => a + s.inserted, 0), 0);
    assert.equal(JSON.stringify([...db.locks.values()]), before, "a stored row is never rewritten");
  });

  it("a manual weekend run that processes Friday locks nothing for an AMC Tuesday or BMO Tuesday release", async () => {
    const fri = "2026-11-27";
    const d = fakeDb({
      options: [
        { ticker: "MRVL", as_of: fri, daily: straddle(fri, "2026-12-01", "after_close"), scored: straddle(fri, "2026-12-01", "after_close") },
        { ticker: "BMOT", as_of: fri, daily: straddle(fri, "2026-12-01", "before_open"), scored: null },
      ],
      prices: ["MRVL", "BMOT"].flatMap((t) => closes(fri).map((c) => ({ ticker: t, ...c }))),
      events: ["MRVL", "BMOT"].flatMap((t) => EVENTS.map((e) => ({ ticker: t, ...e }))),
    });
    const sunday = Date.parse("2026-11-29T16:00:00Z");
    const out = await lockSessions(d, [fri], { nowMs: sunday, params: LOCK_PARAMS });
    assert.equal(out[0]!.candidates, 0);
    assert.equal(d.locks.size, 0);
    // A Monday BMO release is Friday's own: its stored 12:45 snapshot locks it, whenever the run is.
    const mon = fakeDb({ options: [{ ticker: "MON", as_of: fri, daily: straddle(fri, "2026-11-30", "before_open"), scored: null }], prices: closes(fri).map((c) => ({ ticker: "MON", ...c })), events: EVENTS.map((e) => ({ ticker: "MON", ...e })) });
    await lockSessions(mon, [fri], { nowMs: sunday, params: LOCK_PARAMS });
    assert.equal(mon.locks.size, 1);
    const r = [...mon.locks.values()][0]!;
    assert.equal(r.as_of, "2026-11-27T17:45:00.000Z");
    assert.equal(r.scored, true);
    assert.equal(r.written_before_reaction, true);
  });

  it("a release whose time changed after its lock keeps that one row", async () => {
    const db = fixture();
    await lockSessions(db, ["2026-12-02"], { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS });
    // The next session now says after the close: it would be the lock session, but the release already has its row.
    const late = fakeDb({ options: [{ ticker: "XYZ", as_of: "2026-12-03", daily: straddle("2026-12-03", "2026-12-03", "after_close"), scored: null }], prices: closes("2026-12-03").map((c) => ({ ticker: "XYZ", ...c })), events: EVENTS.map((e) => ({ ticker: "XYZ", ...e })) });
    for (const [k, v] of db.locks) late.locks.set(k, v);
    await lockSessions(late, ["2026-12-03"], { nowMs: Date.parse("2026-12-03T23:00:00Z"), params: LOCK_PARAMS });
    assert.equal([...late.locks.values()].filter((r) => r.scored).length, 1);
    assert.equal(late.locks.size, 1);
  });

  it("the SQL never updates a creation column and fills the outcome once", () => {
    assert.doesNotMatch(insertLocksSql(2), /do update/i);
    const upd = resolveLockSql();
    assert.match(upd, /where key = \$1 and resolved_at is null$/);
    const set = upd.slice(upd.indexOf(" set ") + 5, upd.indexOf(" where "));
    const cols = set.split(", ").map((x) => x.split(" = ")[0]);
    assert.deepEqual(cols, [...OUTCOME_COLUMNS, "resolved_at"]);
    for (const c of LOCK_COLUMNS) assert.ok(!cols.includes(c as never), `${c} is a creation column`);
  });

  it("the migration freezes rows, refuses deletes and is in the migrate list after the guard", () => {
    const REPO = path.resolve(ENGINE_ROOT, "..", "..");
    const sql = fs.readFileSync(path.join(REPO, "apps/web/supabase/migrations/20261130_earnings_forecasts.sql"), "utf8");
    assert.match(sql, /before update on public\.earnings_forecasts\s+for each row execute function public\.earnings_forecasts_immutable\(\)/);
    assert.match(sql, /before delete on public\.earnings_forecasts\s+for each row execute function public\.track_record_no_delete\(\)/);
    assert.match(sql, /before truncate on public\.earnings_forecasts\s+for each statement execute function public\.track_record_no_delete\(\)/);
    assert.match(sql, /if old\.resolved_at is not null then/);
    assert.match(sql, /create unique index if not exists earnings_forecasts_scored_uniq on public\.earnings_forecasts \(model, ticker, report_date\) where scored/);
    // The trigger's outcome list is the code's.
    const list = sql.match(/outcome text\[\] := array\[([\s\S]*?)\];/)![1]!.match(/'([a-z0-9_]+)'/g)!.map((x) => x.slice(1, -1));
    assert.deepEqual(list, [...OUTCOME_COLUMNS, "resolved_at"]);
    // Every creation column exists in the table.
    for (const c of LOCK_COLUMNS) assert.match(sql, new RegExp(`\\n  ${c} [a-z]`), c);
    const migrate = fs.readFileSync(path.join(ENGINE_ROOT, "scripts", "migrate.ts"), "utf8");
    assert.ok(migrate.indexOf("20261130_earnings_forecasts.sql") > migrate.indexOf("20261129_track_record_no_delete.sql"));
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

  it("resolveOpen fills every matured row once, from prices_daily and the benchmark", async () => {
    const db = fixture();
    await lockSessions(db, SESSIONS, { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS });
    const bench = async () => new Map([["2026-12-02", 100], ["2026-12-03", 100]]);
    const pending = await resolveOpen(db, { nowMs: Date.parse("2026-12-03T15:00:00Z"), benchCloses: bench });
    assert.equal(pending.open, 0);
    const done = await resolveOpen(db, { nowMs: Date.parse("2026-12-03T23:00:00Z"), benchCloses: bench });
    assert.equal(done.resolved, 1);
    const c = closes("2026-12-03");
    const y = Math.abs(c[c.length - 1]!.close / c[c.length - 2]!.close - 1);
    for (const r of db.locks.values()) {
      assert.ok(Math.abs(Number(r.realized_abs) - y) < 1e-12);
      assert.ok(Math.abs(Number(r.err_v2) - Math.abs(Number(r.forecast) - y)) < 1e-12);
      assert.ok(Math.abs(Number(r.err_implied) - Math.abs(Number(r.event_implied) - y)) < 1e-12);
    }
    const again = await resolveOpen(db, { nowMs: Date.parse("2026-12-04T23:00:00Z"), benchCloses: bench });
    assert.equal(again.open, 0);
  });
});

describe("the card and the lock agree", () => {
  it("the same inputs give identical numbers", async () => {
    const db = fixture();
    await lockSessions(db, ["2026-12-02"], { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS });
    const lock = [...db.locks.values()][0]! as unknown as LockRow;
    const s = straddle("2026-12-02", "2026-12-03", "before_open", 0.08 + 0.001 * SESSIONS.indexOf("2026-12-02"));
    const { history, skip } = historyInputs("XYZ", EVENTS, []);
    const input: CardInputs = {
      ticker: "XYZ",
      nowMs: Date.parse("2026-12-03T01:00:00Z"),
      release: { date: "2026-12-03", time: "before_open", estimated: false },
      straddle: { implied: s.implied_move, expiry: s.expiry, strike: s.strike, callMid: s.call_mid, putMid: s.put_mid, spot: s.spot, session: "2026-12-02", asOf: s.as_of, t1: s.t1, earningsDate: "2026-12-03", source: "OPRA via Databento" },
      closes: closes("2026-12-03"),
      skipDays: skip,
      history,
      params: PARAMS,
    };
    const card = buildEarningsCard(input).card!;
    assert.ok(card);
    assert.equal(card.expected, lock.forecast);
    assert.equal(card.low, lock.lo80);
    assert.equal(card.high, lock.hi80);
    assert.equal(card.low50, lock.lo50);
    assert.equal(card.high50, lock.hi50);
    assert.equal(card.traders, lock.event_implied);
    const i = card.inputs;
    assert.deepEqual(
      [i.straddle, i.t1, i.v1, i.s2, i.s2Returns, i.e2, i.fallback, i.naive, i.naiveN, i.c, i.w, i.qLo, i.qHi, i.qLo50, i.qHi50, i.paramsAsOf, i.expiry, i.strike, i.spot, i.snapshot, i.optionsAsOf],
      [lock.straddle_raw, lock.t1, lock.v1, lock.s2, lock.s2_returns, lock.e2, lock.fallback, lock.naive, lock.naive_n, lock.c, lock.w, lock.q_lo, lock.q_hi, lock.q_lo50, lock.q_hi50, lock.params_as_of, lock.expiry, lock.strike, lock.spot, lock.snapshot_session, lock.as_of],
    );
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
  const db = (listings?: Array<{ ticker: string; d: string }>) =>
    fakeDb({
      options: SESSIONS.map((s, i) => ({ ticker: "XYZ", as_of: s, daily: straddle(s, "2026-12-03", "before_open", 0.08 + 0.001 * i), scored: null })),
      prices: rawCloses.map((c) => ({ ticker: "XYZ", ...c })),
      events: rawEvents.map((e) => ({ ticker: "XYZ", ...e })),
      ...(listings ? { listings } : {}),
    });

  it("historyInputs and closesSinceListing drop what is dated before the listing start, and nothing without one", () => {
    const cut = historyInputs("XYZ", rawEvents, ["2026-06-01", "2026-11-20"], LISTED);
    assert.deepEqual(cut.history.map((h) => h.eventDate), ["2026-11-07", "2026-11-08", "2026-11-14", "2026-11-15"]);
    assert.deepEqual([...cut.skip].sort(), ["2026-11-07", "2026-11-08", "2026-11-14", "2026-11-15", "2026-11-20"]);
    assert.equal(historyInputs("XYZ", rawEvents, [], null).history.length, rawEvents.length);
    assert.equal(closesSinceListing(rawCloses, LISTED)[0]!.date, LISTED);
    assert.equal(closesSinceListing(rawCloses, null).length, rawCloses.length);
  });

  it("the lock reads s^2 and the naive from the listing on, and the card gives identical numbers", async () => {
    const d = db([{ ticker: "XYZ", d: LISTED }]);
    await lockSessions(d, ["2026-12-02"], { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS });
    const lock = [...d.locks.values()][0]! as unknown as LockRow;
    // 18 sessions from Nov 5 to Dec 1: 17 returns, none across the listing; the four own reactions only.
    assert.equal(lock.s2_returns, 17);
    assert.equal(lock.naive_n, 4);
    assert.ok(Math.abs(lock.naive - 0.125) < 1e-12);
    // The table missing: as before the listing cut.
    const plain = db();
    await lockSessions(plain, ["2026-12-02"], { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS });
    const uncut = [...plain.locks.values()][0]! as unknown as LockRow;
    assert.equal(uncut.s2_returns, 20);
    assert.equal(uncut.naive_n, 8);
    assert.notEqual(uncut.s2, lock.s2);
    // The card's path (apps/web/lib/earnings-move-server.ts): the same rows through the same helpers.
    const s = straddle("2026-12-02", "2026-12-03", "before_open", 0.08 + 0.001 * SESSIONS.indexOf("2026-12-02"));
    const { history, skip } = historyInputs("XYZ", rawEvents, [], LISTED);
    const card = buildEarningsCard({
      ticker: "XYZ",
      nowMs: Date.parse("2026-12-03T01:00:00Z"),
      release: { date: "2026-12-03", time: "before_open", estimated: false },
      straddle: { implied: s.implied_move, expiry: s.expiry, strike: s.strike, callMid: s.call_mid, putMid: s.put_mid, spot: s.spot, session: "2026-12-02", asOf: s.as_of, t1: s.t1, earningsDate: "2026-12-03", source: "OPRA via Databento" },
      closes: closesSinceListing(rawCloses, LISTED),
      skipDays: skip,
      history,
      params: PARAMS,
    }).card!;
    assert.ok(card);
    const i = card.inputs;
    assert.deepEqual(
      [card.expected, card.low, card.high, card.low50, card.high50, card.traders, i.s2, i.s2Returns, i.e2, i.naive, i.naiveN],
      [lock.forecast, lock.lo80, lock.hi80, lock.lo50, lock.hi50, lock.event_implied, lock.s2, lock.s2_returns, lock.e2, lock.naive, lock.naive_n],
    );
  });

  it("the resolver never measures the realized move from the earlier holder's close", async () => {
    const listings: Array<{ ticker: string; d: string }> = [];
    const d = db(listings);
    await lockSessions(d, ["2026-12-01", "2026-12-02"], { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS });
    assert.equal(d.locks.size, 1);
    // A listing start found later, on the reaction day: the base day's close is another security's.
    listings.push({ ticker: "XYZ", d: "2026-12-03" });
    const bench = async () => new Map([["2026-12-02", 100], ["2026-12-03", 100]]);
    const res = await resolveOpen(d, { nowMs: Date.parse("2026-12-18T23:00:00Z"), benchCloses: bench });
    assert.equal(res.excluded, 1);
    for (const r of d.locks.values()) assert.equal(r.status, "excluded: missing price in window");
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

describe("the calendar gate: no lock on an estimated date, an unknown time or a late confirmation", () => {
  const S = "2026-12-02";
  const T = "2026-12-03";
  const at = (iso: string) => iso;
  const db = (calendar: CalendarRow[] | null, time: EarningsTime = "before_open") =>
    fakeDb({
      options: [{ ticker: "XYZ", as_of: S, daily: straddle(S, T, time), scored: null }],
      prices: closes(T).map((c) => ({ ticker: "XYZ", ...c })),
      events: EVENTS.map((e) => ({ ticker: "XYZ", ...e })),
      calendar,
    });
  const run = async (d: ReturnType<typeof db>) => (await lockSessions(d, [S], { nowMs: Date.parse("2026-12-02T23:00:00Z"), params: LOCK_PARAMS }))[0]!;

  it("confirmed, undisputed, same time, confirmed before the 15:45 snapshot: locked", async () => {
    const d = db([calRow("XYZ", T, "before_open", { lockable_since: at("2026-12-02T14:00:00.000Z"), fetched_at: at("2026-12-02T22:00:00.000Z") })]);
    const r = await run(d);
    assert.equal(r.inserted, 1);
    assert.deepEqual(r.reasons, {});
  });

  it("each refusal is counted and nothing is written", async () => {
    const cases: Array<[string, CalendarRow[] | null, EarningsTime?]> = [
      ["estimated date", [calRow("XYZ", T, "before_open", { status: "estimated", lockable_since: null })]],
      ["sources disagree", [calRow("XYZ", T, "before_open", { conflict: true, lockable_since: null })]],
      ["time of day unknown", [calRow("XYZ", T, "unknown")], "unknown"],
      ["time differs from the calendar", [calRow("XYZ", T, "after_close")]],
      // Confirmed only after the snapshot (20:45 UTC): not as of the lock session's snapshot.
      ["not confirmed by the snapshot", [calRow("XYZ", T, "before_open", { lockable_since: "2026-12-02T21:00:00.000Z" })]],
      ["not in the earnings calendar", []],
      // The latest fetch lists another date: this one moved.
      ["date no longer listed", [calRow("XYZ", T, "before_open"), calRow("XYZ", "2026-12-10", "before_open", { fetched_at: "2026-12-02T12:00:00.000Z" })]],
      ["no earnings calendar table", null],
    ];
    for (const [why, cal, time] of cases) {
      const d = db(cal, time ?? "before_open");
      const r = await run(d);
      assert.equal(d.locks.size, 0, why);
      // An unknown time never even reaches the gate's insert; the reason is still counted.
      assert.equal(r.reasons[why], 1, `${why}: ${JSON.stringify(r.reasons)}`);
    }
  });
});

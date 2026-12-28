/**
 * Falcon v2 earnings forecasts: locked on time, then measured. The maths is the collectors' (computeFalconV2,
 * resolveLock).
 *
 * WHEN IT IS LOCKED: on the snapshot one session EARLIER than the model was built for. Databento's options data comes
 * around noon the next day; the last snapshot before a release would arrive after it. The model was fitted and
 * tested on that last snapshot. At this earlier one it was checked on 77 releases of December 2026 only (average error
 * 5.2 points, 5.3 a session later, 6.0 for the company's own past median): too few and too short to rely on. Every lock
 * says so in its payload.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { computeFalconV2, resolveLock } from "@falcon/collectors";
import { addDays, closeMinute, earningsReaction, lastClosedSession, nyInstant, prevSession, reactionSession, sessions, type EarningsTime } from "./calendar.ts";
import { BENCHMARK } from "./companies.ts";
import type { Db } from "./db.ts";

export const ACCURACY_NOTE = "barely tested at this lock time: 77 releases of December 2026; the model was fitted and tested on the snapshot one session later";

const paramsText = fs.readFileSync(new URL("../data/earnings-move.params.json", import.meta.url), "utf8");
type V2Input = Parameters<typeof computeFalconV2>[0];
const params = JSON.parse(paramsText) as V2Input["params"] & { asOf: string; fitMonth: string };
const paramsSha256 = crypto.createHash("sha256").update(paramsText).digest("hex");

/** The session whose snapshot locks a release: two before the session it moves. Null when the time of day is unknown. */
export function lockSession(date: string, time: EarningsTime): string | null {
  const reaction = earningsReaction(date, time);
  return reaction && prevSession(prevSession(reaction));
}

/** The first instant the release could be out. A forecast written later is worth nothing and is not written. */
export function releaseFrom(date: string, time: EarningsTime): number {
  return nyInstant(date, time === "after_close" ? closeMinute(date) : time === "during" ? 9 * 60 + 30 : 0);
}

type Reaction = { eventDate: string; move: number };

/** Item 2.02 filings the old site told apart from results: no past reaction, but not an ordinary day either. The events rules do not tell them apart. */
const NOT_RESULTS = new Set(["early results", "operating numbers", "other results filing"]);

/** Each company's past earnings reactions (from its 8-K item 2.02 filings and our prices), and the days it left out of ordinary variance. */
async function history(db: Db, ciks: readonly number[], before: string): Promise<Map<number, { moves: Reaction[]; skip: Set<string> }>> {
  const releases = await db.query(
    `select e.cik::float8 as cik, e.accepted_at, e.type, e.form from falcon.events e join falcon.companies c on c.cik = e.cik
     where e.cik = any($1::bigint[]) and '2.02' = any(e.items) and e.accepted_at >= coalesce((c.ticker_history->-1->>'from')::date, '2024-07-02')`,
    [ciks],
  );
  const splits = await db.query(`select cik::float8 as cik, date::text as date from falcon.prices where cik = any($1::bigint[]) and split_ratio is not null`, [ciks]);
  const out = new Map(ciks.map((c) => [c, { moves: [] as Reaction[], skip: new Set<string>() }]));
  for (const s of splits) out.get(s.cik)!.skip.add(s.date);
  const want = new Map<string, { cik: number; day: string; base: string; results: boolean }>();
  for (const r of releases) {
    const day = reactionSession(new Date(r.accepted_at).getTime());
    const results = !NOT_RESULTS.has(r.type) && !r.form.endsWith("/A");
    if (day < before) want.set(`${r.cik}|${day}`, { cik: r.cik, day, base: prevSession(day), results: results || (want.get(`${r.cik}|${day}`)?.results ?? false) });
  }
  const list = [...want.values()];
  const closes = new Map(
    (await db.query(`select p.cik::float8 as cik, p.date::text as date, p.close from unnest($1::bigint[], $2::date[]) x(cik, date) join falcon.prices p using (cik, date)`, [list.flatMap((w) => [w.cik, w.cik]), list.flatMap((w) => [w.base, w.day])])).map((r) => [`${r.cik}|${r.date}`, r.close as number]),
  );
  for (const w of list.sort((a, b) => (a.day < b.day ? -1 : 1))) {
    const c = out.get(w.cik)!;
    const a = closes.get(`${w.cik}|${w.base}`);
    const b = closes.get(`${w.cik}|${w.day}`);
    // A split day's raw move is not a reaction; the day itself is left out either way.
    if (w.results && a && b && !c.skip.has(w.day)) c.moves.push({ eventDate: w.day, move: Math.abs(b / a - 1) });
    c.skip.add(w.day);
  }
  return out;
}

export type LockSummary = { due: number; locked: number; reasons: Record<string, number> };

/** Locks the forecasts whose lock session is `session`. Again: nothing happens. Too late: nothing is written. */
export async function lockForecasts(db: Db, session: string, nowMs: number): Promise<LockSummary> {
  const out: LockSummary = { due: 0, locked: 0, reasons: {} };
  const no = (why: string) => (out.reasons[why] = (out.reasons[why] ?? 0) + 1);
  const rows = (
    await db.query(
      `select cik::float8 as cik, ticker, as_of, earnings_date::text as earnings_date, earnings_time, implied_move, expiry::text as expiry, strike, call_mid, put_mid, spot, sessions_to_expiry
       from falcon.option_snapshots where session = $1 and implied_move is not null order by ticker`,
      [session],
    )
  ).filter((r) => lockSession(r.earnings_date, r.earnings_time) === session);
  out.due = rows.length;
  if (!rows.length) return out;
  const ciks = rows.map((r) => r.cik as number);
  const past = await history(db, ciks, session);
  const closes = new Map<number, Array<{ date: string; close: number }>>();
  for (const r of await db.query(
    `select p.cik::float8 as cik, p.date::text as date, p.close from falcon.prices p join falcon.companies c using (cik)
     where p.cik = any($1::bigint[]) and p.date between $2 and $3 and p.date::text >= coalesce(c.ticker_history->-1->>'from', '') order by p.cik, p.date`,
    [ciks, addDays(session, -75), session],
  ))
    closes.set(r.cik, [...(closes.get(r.cik) ?? []), { date: r.date, close: r.close }]);

  for (const r of rows) {
    const time = r.earnings_time as EarningsTime;
    if (nowMs >= releaseFrom(r.earnings_date, time)) {
      no("too late: the release may be out");
      continue;
    }
    const h = past.get(r.cik)!;
    const got = computeFalconV2({
      straddle: { implied: r.implied_move, expiry: r.expiry, spot: r.spot, session, ...(r.sessions_to_expiry ? { t1: r.sessions_to_expiry } : {}) },
      closes: closes.get(r.cik) ?? [], skipDays: h.skip, history: h.moves, params,
    });
    if (!got.forecast) {
      no(got.reason.startsWith("only ") ? "fewer than 4 past reactions" : got.reason);
      continue;
    }
    const f = got.forecast;
    const reaction = earningsReaction(r.earnings_date, time)!;
    const payload = {
      model: "falcon-v2/method-b",
      lock_rule: "snapshot two sessions before the reaction",
      accuracy: ACCURACY_NOTE,
      params_as_of: params.asOf, params_sha256: paramsSha256,
      report_date: r.earnings_date, report_time: time, react_earliest: reaction, react_latest: reaction,
      snapshot_session: session, snapshot_as_of: new Date(r.as_of).toISOString(),
      forecast: f.v2, lo80: f.lo, hi80: f.hi, lo50: f.lo50, hi50: f.hi50,
      event_implied: f.eventImplied, straddle_raw: r.implied_move, naive: f.naive, naive_n: f.naiveN, past_moves: h.moves.filter((m) => m.eventDate < session).slice(-8),
      expiry: r.expiry, strike: r.strike, call_mid: r.call_mid, put_mid: r.put_mid, spot: r.spot, sessions_to_expiry: f.t1, daily_variance: f.s2, fallback: f.fallback,
    };
    const added = await db.query(`insert into falcon.locks (kind, key, cik, ticker, payload) values ('earnings_forecast', $1, $2, $3, $4) on conflict (key) do nothing returning seq`, [`falcon-v2:${r.cik}:${r.earnings_date}`, r.cik, r.ticker, JSON.stringify(payload)]);
    out.locked += added.length;
  }
  return out;
}

/** Sessions a release is waited for before its forecast is closed as having had none. */
const NO_RELEASE_AFTER = 3;

/** Measures the locked forecasts whose reaction session has closed. A result is a new row; the lock stays as it was. */
export async function measureForecasts(db: Db, nowMs: number): Promise<{ open: number; saved: number; waiting: number }> {
  const lastClosed = lastClosedSession(nowMs);
  const open = await db.query(
    `select l.seq::float8 as seq, l.cik::float8 as cik, l.payload from falcon.locks l left join falcon.lock_results r on r.lock_seq = l.seq
     where r.lock_seq is null and l.kind = 'earnings_forecast' and l.payload->>'react_latest' <= $1 order by l.seq`,
    [lastClosed],
  );
  const out = { open: open.length, saved: 0, waiting: 0 };
  if (!open.length) return out;
  const from = addDays(open.map((r) => r.payload.react_earliest as string).sort()[0]!, -10);
  const bars = await db.query(`select cik::float8 as cik, date::text as date, close, volume::float8 as volume, split_ratio from falcon.prices where cik = any($1::bigint[]) and date between $2 and $3`, [[...open.map((r) => r.cik), BENCHMARK.cik], from, lastClosed]);
  const releases = await db.query(`select cik::float8 as cik, accepted_at from falcon.events where cik = any($1::bigint[]) and '2.02' = any(items) and accepted_at >= $2`, [open.map((r) => r.cik), from]);
  const filed = new Set(releases.map((r) => `${r.cik}|${reactionSession(new Date(r.accepted_at).getTime())}`));
  const spy = new Map(bars.filter((b) => b.cik === BENCHMARK.cik).map((b) => [b.date as string, b.close as number]));
  for (const l of open) {
    const own = bars.filter((b) => b.cik === l.cik);
    const day = l.payload.react_earliest as string;
    let result: Record<string, unknown> | null;
    if (!filed.has(`${l.cik}|${day}`)) {
      // The company may have moved its date: without a release that day the price move is not a reaction.
      result = sessions(day, lastClosed).length > NO_RELEASE_AFTER ? { status: "excluded: no earnings release was filed for the expected session", react_day: day } : null;
    } else {
      result = resolveLock({
        row: l.payload, lastClosed,
        closes: new Map(own.map((b) => [b.date as string, { close: b.close as number, volume: b.volume as number }])),
        splitDays: own.filter((b) => b.split_ratio !== null).map((b) => b.date as string),
        bench: { ticker: BENCHMARK.ticker, closes: spy, source: "Databento EQUS.SUMMARY raw closes" },
      });
    }
    if (!result) {
      out.waiting++;
      continue;
    }
    out.saved += (await db.query(`insert into falcon.lock_results (lock_seq, status, payload) values ($1, $2, $3) on conflict do nothing returning 1`, [l.seq, result.status, JSON.stringify(result)])).length;
  }
  return out;
}

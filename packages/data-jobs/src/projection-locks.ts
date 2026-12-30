/**
 * The projections of all stocks (projection.ts, projection-v2.ts), locked once a week and measured 63 and 252 sessions later.
 *
 * WHAT IS LOCKED: after the first session of the week, from the pack that `daily` has just made, every listed stock with
 * its points or with the reason for none. One lock of falcon.locks for each week holds the hash of its rows
 * (supabase/migrations/20261230130000_falcon_projections.sql). What the page shows is what is measured, also when a
 * price is corrected later.
 *
 * BOTH VERSIONS: from the same inputs, next to each other. Version 2 needs the companies' figures and insider filings;
 * without them only version 1 is locked, and the lock says that version 1 is the one that is shown.
 *
 * LATE AND MISSED: a week that is still running is locked late, from the same first session, and says so. A week that
 * is over is never made up for: its place in the chain says that it was missed.
 *
 * WHAT CAME: a new row next to the projection, by section 4 of research/projection/PLAN.md (market.ts, laterPrice).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { addDays, firstOfWeek, newYork, sessionsAfter } from "./calendar.ts";
import { readShares, type Shares } from "./buyback.ts";
import type { Db } from "./db.ts";
import { FINANCIALS } from "./financials.ts";
import { cutAt, laterPrice, readMarket, type Market } from "./market.ts";
import { freezeDay, movesOf, MONTHS_12, MONTHS_3, plain, plainWidth, readParams, REASONS, run, type Points } from "./projection.ts";
import { moved, readSignals, readWeights, SHOWN, withRanks, type Signals } from "./projection-v2.ts";
import type { Rates } from "./treasury.ts";

export const HORIZONS = [MONTHS_3, MONTHS_12] as const;
type Horizon = (typeof HORIZONS)[number];
/** Results wait so many sessions more: a jump is asked about at SEC for eight days (splits.ts), and a result is never changed. */
export const SETTLE_WAIT = 6;
/** So many days later a stock that the pack no longer has gets a result that says so. */
const GIVE_UP_DAYS = 30;
/** Figures that end longer before the start day than this are old: the ranks would be of another day. */
const OLD_DAYS = 7;
/** What version 2 reads from a pack besides the prices. */
export const SIGNAL_FILES = ["insider.json", "upcoming.json", FINANCIALS] as const;

const params = readParams();
const [ONE, TWO] = [plain(params), moved(params, readWeights())];
/** The order of the numbers in a row, for each model and horizon. */
const POINTS = ["p10", "p25", "p50", "p75", "p90", "above"] as const satisfies readonly (keyof Points)[];

/** A row of falcon.projections. */
export type Stock = { cik: number; close: number | null; own_width: number | null; points: number[] | null; inputs: string; reason: string };
export type Week = { day: string; about: { models: Array<{ name: string; version: string }>; shown: string } & Record<string, unknown>; stocks: Stock[] };

/** Every stock that was listed on `day`, from what was known after its close. Without `signals` only version 1. Pure. */
export function projectDay(m: Market, day: string, shares: Shares, rates: Rates, signals: Signals | null): Week {
  const known = cutAt(m, day);
  const last = known.days.length - 1;
  if (known.days[last] !== day) throw new Error(`the prices do not have ${day}`);
  const models = signals ? [ONE, TWO] : [ONE];
  const frozen = freezeDay(known, last, shares, rates, params);
  const stocks = (signals ? withRanks(known, last, frozen, shares, signals) : frozen).map((i): Stock => {
    const said = models.map((model) => run(model, i));
    const base = { cik: i.cik, close: i.closes.findLast((c) => c !== null) ?? null, inputs: `\\x${said[0]!.hash}` };
    const none = said.find((p) => "none" in p);
    if (none && "none" in none) return { ...base, own_width: null, points: null, reason: none.none };
    return { ...base, own_width: plainWidth(movesOf(i.closes, i.splits)), points: said.flatMap((p) => ("none" in p ? [] : [p.months3, p.months12].flatMap((at) => POINTS.map((k) => at[k])))), reason: "" };
  });
  const about = {
    models: models.map(({ name, version }) => ({ name, version })),
    /** The version for the page. */
    shown: signals ? SHOWN : ONE.version,
    sessions: HORIZONS,
    /** The first pack that has the results in it. */
    results_from: Object.fromEntries(HORIZONS.map((h) => [h, sessionsAfter(day, h + SETTLE_WAIT)])),
    params_sha256: crypto.createHash("sha256").update(JSON.stringify([params, signals && readWeights()])).digest("hex"),
    /** The shape of the simple method: with each stock's own width it gives that method's ranges. */
    b: params.compared.b,
    reasons: REASONS,
  };
  return { day, about, stocks };
}

/** What version 2 needs out of a pack's folder, or why it is not there. */
export async function signalsIn(dir: string, day: string): Promise<Signals | string> {
  const file = path.join(dir, FINANCIALS);
  if (!fs.existsSync(file)) return "the pack has no financials";
  const body = fs.readFileSync(file);
  const { through } = JSON.parse(body.toString("utf8", 4, 4 + body.readUInt32LE())) as { through: string };
  if (through < addDays(day, -OLD_DAYS)) return `the financials end on ${through}`;
  return readSignals(dir).catch((err) => (err instanceof Error ? err.message : String(err)));
}

/** The projections of the newest week in the pack at `dir`, for the page of a development server. Nothing is locked. */
export async function newestWeek(dir: string, rates: (day: string) => Promise<Rates>, log: (line: string) => void): Promise<{ lock: object; stocks: Stock[] }> {
  const m = readMarket(dir);
  const day = firstOfWeek(m.days.at(-1)!);
  const signals = await signalsIn(dir, day);
  if (typeof signals === "string") log(`without version 2: ${signals}`);
  const { about, stocks } = projectDay(m, day, await readShares(path.join(dir, "cache", "shares"), day, false), await rates(day), typeof signals === "string" ? null : signals);
  return { lock: { ...about, day, late: false }, stocks };
}

/** Null: that week is locked or missed already. The database refuses a week that is over. */
export async function lockWeek(db: Db, { day, about, stocks }: Week): Promise<number | null> {
  const [r] = await db.query(`select falcon.lock_projections($1, $2, $3)::float8 as seq`, [day, JSON.stringify(about), JSON.stringify(stocks)]);
  return r!.seq as number | null;
}

export type Due = {
  /** The first session of this week, when the pack has it and it is not locked. */
  lock: string | null;
  /** The first sessions of weeks that are over and have no lock, since the first one. */
  missed: string[];
  settle: Array<{ seq: number; day: string; sessions: Horizon }>;
};

/** Where something that is locked once a week is kept. `key`: the key of the week of $1. The price forecasts are kept in the same way (price-forecast-locks.ts). */
export type Place = { locks: string; key: string; rows: string; results: string };
const PROJECTIONS: Place = { locks: "projection:%", key: "falcon.projection_key($1)", rows: "falcon.projections", results: "falcon.projection_results" };

/** What there is to do with a pack whose last session is `last`. */
export async function dueWork(db: Db, last: string, nowMs: number, at: Place = PROJECTIONS): Promise<Due> {
  const days = new Set((await db.query(`select l.payload->>'day' as day from falcon.locks l where l.kind = 'view' and l.key like $1 order by l.seq`, [at.locks])).map((l) => l.day as string));
  const now = firstOfWeek(newYork(nowMs).date);
  const due: Due = { lock: !days.has(now) && last >= now ? now : null, missed: [], settle: [] };
  for (let day = [...days].sort()[0]; day && day < now; day = firstOfWeek(addDays(day, 7))) if (!days.has(day)) due.missed.push(day);
  due.settle = (
    await db.query(
      `select l.seq::float8 as seq, l.payload->>'day' as day, h.sessions from falcon.locks l cross join unnest($1::int[]) as h(sessions)
       where l.kind = 'view' and l.key like $3 and l.payload->'results_from'->>h.sessions::text <= $2
         and (select count(*) from ${at.results} r where r.lock_seq = l.seq and r.sessions = h.sessions) < (l.payload->>'projected')::int
       order by l.seq, h.sessions`,
      [HORIZONS, last, at.locks],
    )
  ).map((r) => r as Due["settle"][number]);
  return due;
}

/** Writes that a week was missed into its place, so that nobody can lock it afterwards. */
export async function writeMissed(db: Db, day: string, at: Place = PROJECTIONS): Promise<void> {
  await db.query(`insert into falcon.locks (kind, key, payload) values ('view', ${at.key}, $2) on conflict (key) do nothing`, [day, JSON.stringify({ day, missed: true })]);
}

/** Writes what came of one week. A stock that has its result keeps it. Returns the new rows, and the stocks that still wait. */
export async function settleWeek(db: Db, m: Market, { seq, day, sessions }: Due["settle"][number], at: Place = PROJECTIONS): Promise<{ saved: number; waiting: number }> {
  const open = await db.query(
    `select p.cik from ${at.rows} p left join ${at.results} r on r.lock_seq = p.lock_seq and r.cik = p.cik and r.sessions = $2
     where p.lock_seq = $1 and p.reason = '' and r.cik is null`,
    [seq, sessions],
  );
  const firms = new Map(m.firms.map((f) => [f.cik, f]));
  const start = m.days.indexOf(day);
  if (start < 0 || start + sessions >= m.days.length) throw new Error(`the prices do not reach ${sessions} sessions after ${day}`);
  const over = m.days.at(-1)! > addDays(m.days[start + sessions]!, GIVE_UP_DAYS);
  const rows = open.flatMap(({ cik }) => {
    const f = firms.get(cik);
    const later = f ? laterPrice(m, f, start, sessions) : null;
    const row = { lock_seq: seq, cik, sessions, price: null as number | null, priced_on: null as string | null, early: false, reason: "" };
    if (later === "unclear") return [{ ...row, reason: "unclear split" }];
    // The pack leaves a company out while SEC does not answer about it.
    if (!later) return over ? [{ ...row, reason: "no prices" }] : [];
    return [{ ...row, price: later.price, priced_on: later.on, early: later.early }];
  });
  const saved = await db.query(
    `insert into ${at.results} (lock_seq, cik, sessions, price, priced_on, early, reason)
     select lock_seq, cik, sessions, price, priced_on, early, reason from jsonb_populate_recordset(null::${at.results}, $1::jsonb) on conflict do nothing returning 1`,
    [JSON.stringify(rows)],
  );
  return { saved: saved.length, waiting: open.length - rows.length };
}

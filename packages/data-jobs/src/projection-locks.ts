/**
 * The projections of all stocks (projection.ts), locked once a week and measured 63 and 252 sessions later.
 *
 * WHAT IS LOCKED: after the first session of the week, from the pack that `daily` has just made, every listed stock with
 * its points or with the reason for none. One lock of falcon.locks for each model and week holds the hash of its rows
 * (supabase/migrations/20261230130000_falcon_projections.sql). What the page shows is what is measured, also when a
 * price is corrected later.
 *
 * LATE AND MISSED: a week that is still running is locked late, from the same first session, and says so. A week that
 * is over is never made up for: its place in the chain says that it was missed.
 *
 * WHAT CAME: a new row next to the projection, by section 4 of research/projection/PLAN.md (market.ts, laterPrice).
 */

import crypto from "node:crypto";
import path from "node:path";
import { addDays, firstOfWeek, newYork, sessionsAfter } from "./calendar.ts";
import { readShares, type Shares } from "./buyback.ts";
import type { Db } from "./db.ts";
import { cutAt, laterPrice, readMarket, type Market } from "./market.ts";
import { freezeDay, movesOf, MONTHS_12, MONTHS_3, plain, plainWidth, readParams, REASONS, run, type Model, type Points } from "./projection.ts";
import type { Rates } from "./treasury.ts";

export const HORIZONS = [MONTHS_3, MONTHS_12] as const;
type Horizon = (typeof HORIZONS)[number];
/** Results wait so many sessions more: a jump is asked about at SEC for eight days (splits.ts), and a result is never changed. */
const SETTLE_WAIT = 6;
/** So many days later a stock that the pack no longer has gets a result that says so. */
const GIVE_UP_DAYS = 30;

const params = readParams();
/** Every one of them is locked, each week. A later one comes after the first and never changes what is there. */
export const MODELS: readonly Model[] = [plain(params)];

/** A row of falcon.projections. */
type Columns<H extends Horizon> = { [K in keyof Points as `${K}_${H}`]?: number };
export type Stock = { cik: number; close: number | null; own_width: number | null; inputs: string; reason: string } & Columns<63> & Columns<252>;

const columns = (h: Horizon, p: Points) => Object.fromEntries(Object.entries(p).map(([k, v]) => [`${k}_${h}`, v]));

/** Every stock that was listed on `day`, from what was known after its close. Pure. */
export function projectDay(m: Market, day: string, shares: Shares, rates: Rates, model: Model): Stock[] {
  const known = cutAt(m, day);
  if (known.days.at(-1) !== day) throw new Error(`the prices do not have ${day}`);
  return freezeDay(known, known.days.length - 1, shares, rates, params).map((i) => {
    const p = run(model, i);
    const base = { cik: i.cik, close: i.closes.findLast((c) => c !== null) ?? null, inputs: `\\x${p.hash}` };
    if ("none" in p) return { ...base, own_width: null, reason: p.none };
    return { ...base, own_width: plainWidth(movesOf(i.closes, i.splits)), reason: "", ...columns(MONTHS_3, p.months3), ...columns(MONTHS_12, p.months12) };
  });
}

/** The projections of the newest week in the pack at `dir`, for the page of a development server; nothing is locked. */
export async function newestWeek(dir: string, rates: (day: string) => Promise<Rates>): Promise<{ lock: object; stocks: Stock[] }> {
  const m = readMarket(dir);
  const day = firstOfWeek(m.days.at(-1)!);
  const [model] = MODELS as [Model];
  return { lock: { ...about(day), model: model.name, version: model.version, day }, stocks: projectDay(m, day, await readShares(path.join(dir, "cache", "shares"), day, false), await rates(day), model) };
}

/** What a lock says besides its rows. `b`: the shape of the simple method, which with each stock's own width gives its ranges. */
export const about = (day: string) => ({
  data_day: day,
  sessions: HORIZONS,
  /** The first pack that has the results in it. */
  results_from: Object.fromEntries(HORIZONS.map((h) => [h, sessionsAfter(day, h + SETTLE_WAIT)])),
  params_sha256: crypto.createHash("sha256").update(JSON.stringify(params)).digest("hex"),
  b: params.compared.b,
  reasons: REASONS,
});

/** Null: that week is locked or missed already. The database refuses a week that is over. */
export async function lockWeek(db: Db, model: Model, day: string, stocks: readonly Stock[]): Promise<number | null> {
  const [r] = await db.query(`select falcon.lock_projections($1, $2, $3, $4, $5)::float8 as seq`, [model.name, model.version, day, JSON.stringify(about(day)), JSON.stringify(stocks)]);
  return r!.seq as number | null;
}

export type Due = {
  /** The first session of this week, when the pack has it, and the models that are not locked for it. */
  lock: { day: string; models: Model[] } | null;
  /** Weeks that are over and have no lock, since each model's first one. */
  missed: Array<{ day: string; model: Model }>;
  settle: Array<{ seq: number; day: string; sessions: Horizon }>;
};

const PLACE = "l.kind = 'view' and l.key like 'projection:%'";

/** What there is to do with a pack whose last session is `last`. */
export async function dueWork(db: Db, last: string, nowMs: number): Promise<Due> {
  const locks = await db.query(`select l.payload->>'model' as model, l.payload->>'version' as version, l.payload->>'day' as day from falcon.locks l where ${PLACE} order by l.seq`);
  const now = firstOfWeek(newYork(nowMs).date);
  const due: Due = { lock: null, missed: [], settle: [] };
  const open: Model[] = [];
  for (const model of MODELS) {
    const days = new Set(locks.filter((l) => l.model === model.name && l.version === model.version).map((l) => l.day as string));
    if (!days.has(now) && last >= now) open.push(model);
    const first = [...days].sort()[0];
    for (let day = first; day && day < now; day = firstOfWeek(addDays(day, 7))) if (!days.has(day)) due.missed.push({ day, model });
  }
  if (open.length) due.lock = { day: now, models: open };
  due.settle = (
    await db.query(
      `select l.seq::float8 as seq, l.payload->>'day' as day, h.sessions from falcon.locks l cross join unnest($1::int[]) as h(sessions)
       where ${PLACE} and l.payload->'results_from'->>h.sessions::text <= $2
         and (select count(*) from falcon.projection_results r where r.lock_seq = l.seq and r.sessions = h.sessions) < (l.payload->>'projected')::int
       order by l.seq, h.sessions`,
      [HORIZONS, last],
    )
  ).map((r) => r as Due["settle"][number]);
  return due;
}

/** Writes that a week was missed into its place, so that nobody can lock it afterwards. */
export async function writeMissed(db: Db, { day, model }: Due["missed"][number]): Promise<void> {
  await db.query(
    `insert into falcon.locks (kind, key, payload) values ('view', falcon.projection_key($1, $2, $3), $4) on conflict (key) do nothing`,
    [model.name, model.version, day, JSON.stringify({ model: model.name, version: model.version, day, missed: true })],
  );
}

/** Writes what came of one week. A stock that has its result keeps it. Returns the new rows, and the stocks that still wait. */
export async function settleWeek(db: Db, m: Market, { seq, day, sessions }: Due["settle"][number]): Promise<{ saved: number; waiting: number }> {
  const open = await db.query(
    `select p.cik from falcon.projections p left join falcon.projection_results r on r.lock_seq = p.lock_seq and r.cik = p.cik and r.sessions = $2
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
    `insert into falcon.projection_results (lock_seq, cik, sessions, price, priced_on, early, reason)
     select lock_seq, cik, sessions, price, priced_on, early, reason from jsonb_populate_recordset(null::falcon.projection_results, $1::jsonb) on conflict do nothing returning 1`,
    [JSON.stringify(rows)],
  );
  return { saved: saved.length, waiting: open.length - rows.length };
}

/**
 * Where forecasts are kept: in the falcon schema (supabase/migrations/20261230190000_falcon_ai_forecasts.sql) or, until
 * those tables are there, in files that git does not know. Both only ever add: there is no way to change or to delete.
 */

import fs from "node:fs";
import path from "node:path";
import type { Db } from "../db.ts";
import type { Place } from "../projection-locks.ts";
import type { Said } from "./answer.ts";
import type { Ledger, Tokens } from "./call.ts";
import type { Before, Changed, Why } from "./due.ts";

export type Source = Changed & { id: string };
/** One horizon as it is shown: the percent of the AI, the dollars of the code. */
export type Shown = Omit<Said, "reasons"> & { price: number; low_price: number; high_price: number; reasons: Array<{ text: string; sources: Source[] }> };
/** `made_at`: written by the store's own clock. */
export type Row = {
  cik: number;
  ticker: string;
  /** The session whose close it starts from. */
  day: string;
  close: number;
  /** What it was asked with. */
  model: string;
  prompt: string;
  effort: string;
  why: Why[];
  changed: Changed[];
  /** The ids of everything that was given. */
  items: string[];
  request_sha256: string;
  /** "rejected": the answer broke a rule. "failed": there was no whole answer. Both say why in `reason`. */
  status: "forecast" | "rejected" | "failed";
  reason: string;
  months3: Shown | null;
  months12: Shown | null;
  /** The forecast before this one. */
  previous: { day: string; change3: number; change12: number } | null;
  /** The formula from the same close; "no change" is the close itself. */
  formula3: number | null;
  formula12: number | null;
  formula_none: string;
  tokens: Tokens | null;
  cost_usd: number;
  /** Word for word. */
  answer: string;
  /** The session 12 months later. */
  until: string;
  /** The first pack that has what came, by sessions. */
  results_from: Record<string, string>;
};
export type Kept = Row & { made_at: string };
export type Newest = { /** Of any answer, also a rejected one: the same things are not asked twice. */ asked: Before | null; shown: Row["previous"] };
export type Store = Ledger & { newest: (cik: number) => Promise<Newest>; save: (row: Row, request: string) => Promise<void> };

export const newestOf = (rows: ReadonlyArray<Pick<Row, "day" | "close" | "items" | "status" | "months3" | "months12">>): Newest => {
  const asked = rows.findLast((r) => r.status !== "failed");
  const shown = rows.findLast((r) => r.status === "forecast");
  return { asked: asked ? { day: asked.day, close: asked.close, items: asked.items } : null, shown: shown ? { day: shown.day, change3: shown.months3!.change, change12: shown.months12!.change } : null };
};

export const lines = <T>(file: string): T[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T) : []);
/** On the disk before anything goes on: the line is of something that was paid for. */
export function add(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const f = fs.openSync(file, "a");
  try {
    fs.writeSync(f, `${JSON.stringify(value)}\n`);
    fs.fsyncSync(f);
  } finally {
    fs.closeSync(f);
  }
}

type Spent = { id: string; at: string; month: string; usd: number; what: string } | { settled: string; usd: number };
const money = (n: number) => `$${n.toFixed(2)}`;
/** What a month has cost, with everything that is still reserved. Pure. */
export function spentIn(month: string, all: readonly Spent[]): number {
  const own = new Map(all.flatMap((s) => ("id" in s && s.month === month ? [[s.id, s.usd] as [string, number]] : [])));
  for (const s of all) if ("settled" in s && own.has(s.settled)) own.set(s.settled, s.usd);
  return [...own.values()].reduce((a, b) => a + b, 0);
}
export const overMonth = (spent: number, usd: number, cap: number): string | null => (spent + usd > cap + 1e-9 ? `the month has ${money(spent)} of its ${money(cap)} spent or reserved, and this may cost ${money(usd)} (FALCON_FORECAST_MONTH_USD)` : null);

/** Files in `dir`. One run at a time: whoever holds `run.lock` is alone. */
export function fileStore(dir: string, monthUsd: number, clock: () => number = Date.now): Store & { close: () => void; rows: () => Kept[]; spent: () => number } {
  fs.mkdirSync(dir, { recursive: true });
  const [ledger, forecasts, lock] = [path.join(dir, "ledger.ndjson"), path.join(dir, "forecasts.ndjson"), path.join(dir, "run.lock")];
  try {
    fs.mkdirSync(lock);
  } catch {
    throw new Error(`another run is going on (${lock}); if there is none, remove that folder`);
  }
  let n = 0;
  const month = () => new Date(clock()).toISOString().slice(0, 7);
  const spent = () => spentIn(month(), lines<Spent>(ledger));
  return {
    spent,
    rows: () => lines<Kept>(forecasts),
    close: () => fs.rmdirSync(lock),
    async reserve(usd, what) {
      const no = overMonth(spent(), usd, monthUsd);
      if (no) throw new Error(no);
      const id = `${clock()}-${process.pid}-${n++}`;
      add(ledger, { id, at: new Date(clock()).toISOString(), month: month(), usd, what });
      return id;
    },
    settle: async (id, usd) => add(ledger, { settled: id, usd }),
    newest: async (cik) => newestOf(lines<Kept>(forecasts).filter((r) => r.cik === cik)),
    async save(row, request) {
      const file = path.join(dir, "requests", `${row.request_sha256}.json`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (!fs.existsSync(file)) fs.writeFileSync(file, request);
      add(forecasts, { ...row, made_at: new Date(clock()).toISOString() });
    },
  };
}

/** For dueWork and settleWeek of projection-locks.ts: each forecast is a lock with one row. They have no weeks, so the key is never asked for. */
export const AI_FORECASTS: Place = { locks: "ai-forecast:%", key: "$1", rows: "falcon.ai_forecasts", results: "falcon.ai_forecast_results" };

/** The falcon schema, as falcon_jobs. The database's clock, its cap under a lock, and its triggers against any change. */
export const dbStore = (db: Pick<Db, "query">, monthUsd: number): Store => ({
  reserve: async (usd, what) => String((await db.query(`select falcon.reserve_ai_spend($1, $2, $3)::text as id`, [usd, monthUsd, what]))[0]!.id),
  settle: async (id, usd) => void (await db.query(`insert into falcon.ai_spend_settled (id, usd) values ($1, $2)`, [id, usd])),
  newest: async (cik) => newestOf((await db.query(`select day::text as day, close::float8 as close, items, status, months3, months12 from falcon.ai_forecasts where cik = $1 order by lock_seq`, [cik])) as never),
  save: async (row, request) => void (await db.query(`select falcon.save_ai_forecast($1, $2)`, [JSON.stringify(row), request])),
});


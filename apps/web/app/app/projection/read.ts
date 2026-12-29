/**
 * The locked projections, and how they turned out. What a page shows is always the newest week that is locked in the
 * database (packages/data-jobs/src/projection-locks.ts), never one that is counted now. All of it is worked out from
 * licensed prices: for anybody who may not see that (lib/auth/price-views.ts) nothing is read and the answer is null.
 *
 * A development server without those tables shows the week in .data/projection/current.json instead (git-ignored; made by
 * the command projection-file of packages/data-jobs). A live server never reads that file.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Query } from "@/lib/falcon/db";

/** The one switch. The final test was passed (research/projection/REPORT.md); with false every page gets the sentence instead. Locking goes on either way. */
export const SHOWN: boolean = true;
const NOT_SHOWN = "The projection did not pass its test, so it is not shown.";
/** The horizons in sessions. After 12 months nothing could be tested yet: our prices only go back to July 2024. */
export const HORIZONS = [
  { sessions: 63, name: "3 months", tested: true },
  { sessions: 252, name: "12 months", tested: false },
] as const;

/** Prices in dollars, in the shares of the day it starts from. */
export type Points = { p10: number; p25: number; p50: number; p75: number; p90: number };
export type Projection = {
  /** The version of the model that is shown for this week. */
  version: string;
  /** The first session of the week, after whose close it was made, and that close. */
  day: string;
  close: number;
  /** Locked after the next session had begun. */
  late: boolean;
  months3: Points;
  months12: Points;
};
type Lock = { models: Array<{ version: string }>; shown: string; day: string; late: boolean; missed?: true; reasons: Record<string, string>; results_from: Record<string, string> };
type Row = { cik: number; close: number | null; points: number[] | null; reason: string };

type Asked = { /** maySeePrices of whoever asks. */ prices: boolean; query: Query; env?: Readonly<Record<string, string | undefined>>; now?: number; shown?: boolean; local?: () => Promise<string> };

/** A week is over by then, and the next one should have been locked. */
const OLD_DAYS = 10;
/** So many numbers for each version and horizon in a row; the last one, the chance to be above the close, is no finding and stays out. */
const EACH = 6;

const fromFile = () => fs.readFile(path.join(process.cwd(), ".data", "projection", "current.json"), "utf8");
/** The migration is applied by hand: until then the tables are not there, which is no error. */
const orNone = (error: { code?: string }): [] => {
  if (error.code === "42P01" || error.code === "42883") return [];
  throw error;
};
const inWords = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });

/** What is locked for a company this week, or one sentence that says why there is nothing. */
export async function projectionOf(cik: string | number, { prices, query, env = process.env, now = Date.now(), shown = SHOWN, local = fromFile }: Asked): Promise<Projection | { none: string } | null> {
  if (!prices) return null;
  if (!shown) return { none: NOT_SHOWN };
  const [locked] = await query<{ lock: Lock; row: Row | null }>(
    `select l.payload as lock, case when p.cik is null then null else jsonb_build_object('cik', p.cik, 'close', p.close, 'points', p.points, 'reason', p.reason) end as row
     from (select seq, payload from falcon.locks where kind = 'view' and key like 'projection:%' order by seq desc limit 1) l
     left join falcon.projections p on p.lock_seq = l.seq and p.cik = $1`,
    [cik],
  ).catch(orNone);
  let found = locked;
  if (!found && env.NODE_ENV === "development") {
    const file = await local().then((text) => JSON.parse(text) as { lock: Lock; stocks: Row[] }, () => null);
    if (file) found = { lock: file.lock, row: file.stocks.find((s) => s.cik === Number(cik)) ?? null };
  } else if (found && (found.lock.missed || now - Date.parse(found.lock.day) > OLD_DAYS * 86_400_000)) return { none: "There is no projection for this week. The next one comes after the first trading day of next week." };
  if (!found) return { none: "No projections are locked yet." };
  const { lock, row } = found;
  if (!row) return { none: `Falcon had no prices of this company on ${inWords(lock.day)}.` };
  if (!row.points || row.close === null) return { none: lock.reasons[row.reason] ?? "There is no projection of this company." };
  const at = lock.models.findIndex((m) => m.version === lock.shown) * 2 * EACH;
  if (at < 0) throw new Error("the version that is shown is not among the locked ones");
  const points = (from: number): Points => {
    const [p10, p25, p50, p75, p90] = row.points!.slice(from, from + EACH);
    return { p10, p25, p50, p75, p90 };
  };
  return { version: lock.shown, day: lock.day, close: row.close, late: lock.late, months3: points(at), months12: points(at + EACH) };
}

/** Of one version and horizon, over all stocks and weeks whose time is over. `simple`: the last close with the stock's own usual moves. */
export type Outcome = { version: string; sessions: number; weeks: number; finished: number; in50: number; in80: number; simple50: number; simple80: number; early: number; unknown: number };
export type Held = {
  /** Weeks that are locked, and that were missed. */
  weeks: number;
  missed: number;
  since: string | null;
  /** The first day with results, for each horizon. */
  first: Record<string, string> | null;
  outcomes: Outcome[];
};

/** How often the locked ranges held. */
export async function readRecord({ prices, query }: Pick<Asked, "prices" | "query">): Promise<Held | null> {
  if (!prices) return null;
  const [about] = await query<{ weeks: number; missed: number; since: string | null; first: Record<string, string> | null }>(
    `select count(*) filter (where payload ? 'rows')::int as weeks, count(*) filter (where payload ? 'missed')::int as missed, min(payload->>'day') as since,
       (array_agg(payload->'results_from' order by seq) filter (where payload ? 'rows'))[1] as first
     from falcon.locks where kind = 'view' and key like 'projection:%'`,
  );
  const outcomes = about?.weeks
    ? await query<Outcome>(
        `select version, sessions::int, weeks::int, finished::int, in50::int, in80::int, simple50::int, simple80::int, early::int, unknown::int from falcon.projection_record()`,
      ).catch(orNone)
    : [];
  return { weeks: about?.weeks ?? 0, missed: about?.missed ?? 0, since: about?.since ?? null, first: about?.first ?? null, outcomes };
}

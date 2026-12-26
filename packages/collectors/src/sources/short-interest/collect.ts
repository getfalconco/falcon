/**
 * FINRA consolidated short interest for exchange-listed securities, with
 * days to cover and percent of SEC shares outstanding (math.ts).
 *
 * About 3 FINRA requests per settlement date (5000 rows each, OTC left out
 * at FINRA) plus 10 SEC frames requests per run. FINRA keeps one rolling year
 * online and can revise the two latest dates, so those are read again even
 * when the caller has them.
 */

import type { Env } from "../../shared/env.ts";
import { loadReference, settlementRecords, type Volumes } from "./build.ts";
import type { ShortRecord } from "./math.ts";
import { finraSettlementDates } from "./sources.ts";

const REVISIT = 2;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type ShortInterestOptions = {
  /** FINRA_API_CLIENT_ID and FINRA_API_CLIENT_SECRET, both optional. */
  env?: Env;
  /** Settlement dates looked at, newest first (1 to 26, default 1). */
  periods?: number;
  /** Only settlement dates on or after this day. */
  since?: string;
  /** These settlement dates alone. */
  dates?: readonly string[];
  /** Settlement dates the caller has: skipped, but for the two latest. */
  have?: Iterable<string>;
  /** Return these tickers alone (BRK-B spelling); FINRA is read whole either way. */
  tickers?: readonly string[];
  /** More tickers that exist, which help spell FINRA's symbols (BRKB is BRK-B). */
  extraTickers?: Iterable<string>;
  /** Daily volume for the rows FINRA has none for. */
  volumes?: Volumes;
  onRows?: (rows: ShortRecord[], date: string) => void;
  log?: (line: string) => void;
};

export type ShortInterestResult = { rows: ShortRecord[]; next: { dates: string[] }; problems: string[] };

export async function collectShortInterest(opts: ShortInterestOptions = {}): Promise<ShortInterestResult> {
  const env = opts.env ?? {};
  const log = opts.log ?? (() => undefined);
  const periods = opts.periods ?? (opts.since ? 26 : 1);
  if (!Number.isInteger(periods) || periods < 1 || periods > 26) throw new Error("periods is a whole number from 1 to 26");
  const today = new Date().toISOString().slice(0, 10);
  const have = new Set(opts.have ?? []);

  const available = await finraSettlementDates(addDays(today, -400), today, env);
  if (!available.length) throw new Error("FINRA listed no settlement dates");
  const dates = opts.dates ? available.filter((d) => opts.dates!.includes(d)) : available.slice(-periods).filter((d) => d >= (opts.since ?? ""));
  const revisit = new Set(available.slice(-REVISIT));
  const todo = dates.filter((d) => !have.has(d) || revisit.has(d));
  log(`FINRA settlement dates ${available[0]} to ${available.at(-1)} (${available.length}); fetching ${todo.length}: ${todo.join(", ") || "none"}`);
  const out: ShortInterestResult = { rows: [], next: { dates: [...have] }, problems: [] };
  if (!todo.length) return out;

  const ref = await loadReference(today, { months: 24, extraTickers: opts.extraTickers });
  out.problems.push(...ref.problems.map((p) => `SEC frames ${p}`));
  log(`SEC: ${ref.cikOf.size} tickers, shares outstanding for ${ref.shares.size} filers`);

  const only = opts.tickers?.length ? new Set(opts.tickers) : null;
  for (const date of todo) {
    const started = Date.now();
    try {
      const all = await settlementRecords(date, ref, env, opts.volumes);
      if (!all.length) throw new Error("no rows");
      const rows = only ? all.filter((r) => only.has(r.ticker)) : all;
      out.rows.push(...rows);
      opts.onRows?.(rows, date);
      have.add(date);
      log(`${date}: ${all.length} rows (days to cover ${all.filter((r) => r.dtc !== null).length}, % of shares ${all.filter((r) => r.pct !== null).length}) in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } catch (err) {
      out.problems.push(`${date}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  out.next.dates = [...have].sort();
  return out;
}

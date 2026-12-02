/**
 * One settlement date's records from the sources (sources.ts) and, when a
 * database is at hand, prices_daily volume for rows FINRA has no volume for.
 * Shared by the refresh CLI and the website's live mode.
 */

import { buildRecords, framePeriods, parseFinraRows, type SharesFact, type ShortRecord } from "./math.ts";
import { finraSettlement, secShares, secTickers, type SecTickers } from "./sources.ts";
import { readVolumes, type Db } from "./store.ts";

export type Reference = SecTickers & { shares: Map<string, SharesFact[]>; known: Set<string>; problems: string[] };

/** SEC tickers and shares outstanding (frames covering `months` back), plus extra known tickers (prices_daily). */
export async function loadReference(today: string, opts: { months?: number; extraTickers?: Iterable<string>; userAgent?: string; signal?: AbortSignal } = {}): Promise<Reference> {
  const sec = await secTickers(opts.userAgent, opts.signal);
  const { shares, problems } = await secShares(framePeriods(today, opts.months ?? 24), opts.userAgent, opts.signal);
  const known = new Set(sec.cikOf.keys());
  for (const t of opts.extraTickers ?? []) known.add(t);
  return { ...sec, shares, known, problems };
}

export async function settlementRecords(date: string, ref: Reference, db: Db | null, signal?: AbortSignal): Promise<ShortRecord[]> {
  const positions = parseFinraRows(await finraSettlement(date, signal)).filter((p) => p.settlementDate === date);
  let records = buildRecords(positions, { known: ref.known, cikOf: ref.cikOf, tickersOfCik: ref.tickersOfCik, shares: ref.shares });
  const missing = records.filter((r) => r.adv === null).map((r) => r.ticker);
  if (db && missing.length) {
    try {
      const volumes = await readVolumes(db, missing, date);
      if (volumes.size) records = buildRecords(positions, { known: ref.known, cikOf: ref.cikOf, tickersOfCik: ref.tickersOfCik, shares: ref.shares, volumes });
    } catch {
      // No prices table: those rows keep no volume.
    }
  }
  return records;
}

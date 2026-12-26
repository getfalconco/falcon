/**
 * One settlement date's records from the sources (sources.ts) and, when the
 * caller has them, daily volumes for rows FINRA has no volume for.
 */

import type { Env } from "../../shared/env.ts";
import { buildRecords, framePeriods, parseFinraRows, type DayVolume, type SharesFact, type ShortRecord } from "./math.ts";
import { finraSettlement, secShares, secTickers, type SecTickers } from "./sources.ts";

/** Daily volume bars by ticker, with the listing's start when the ticker was another security's before. */
export type Volumes = Map<string, { bars: DayVolume[]; listedFrom: string | null }>;

export type Reference = SecTickers & { shares: Map<string, SharesFact[]>; known: Set<string>; problems: string[] };

/** SEC tickers and shares outstanding (frames covering `months` back), plus extra known tickers. */
export async function loadReference(today: string, opts: { months?: number; extraTickers?: Iterable<string>; userAgent?: string; signal?: AbortSignal } = {}): Promise<Reference> {
  const sec = await secTickers(opts.userAgent, opts.signal);
  const { shares, problems } = await secShares(framePeriods(today, opts.months ?? 24), opts.userAgent, opts.signal);
  const known = new Set(sec.cikOf.keys());
  for (const t of opts.extraTickers ?? []) known.add(t);
  return { ...sec, shares, known, problems };
}

export async function settlementRecords(date: string, ref: Reference, env: Env, volumes?: Volumes, signal?: AbortSignal): Promise<ShortRecord[]> {
  const positions = parseFinraRows(await finraSettlement(date, env, signal)).filter((p) => p.settlementDate === date);
  return buildRecords(positions, { known: ref.known, cikOf: ref.cikOf, tickersOfCik: ref.tickersOfCik, shares: ref.shares, volumes });
}

/**
 * A ticker's SPDR sector ETF, the benchmark of every abnormal move News
 * Process measures (stock minus its sector ETF): the SEC SIC code in
 * packages/engine/data/company-sic.json mapped to a GICS-like sector
 * (scripts/sic-sectors.mjs), then to the sector's ETF (the map
 * study/earnings-events.ts and the news outcomes use); SPY when unknown.
 * Shared by the Process (run.ts) and the Today brief, so both measure a
 * company against the same ETF. Pure apart from the data file.
 */

import { MARKET_ETF, SECTOR_ETF } from "../../../../../packages/engine/src/study/earnings-events.ts";
import { sectorFor } from "../../../scripts/sic-sectors.mjs";
import companySic from "../../../../../packages/engine/data/company-sic.json";

const SIC: Record<string, number> = (companySic as { sic: Record<string, number> }).sic ?? {};

/** A ticker's sector ETF (SPY when unknown). */
export function etfOf(ticker: string): string {
  const dashed = ticker.replace(/\./g, "-");
  const sector = (sectorFor as (t: string, sic: number | undefined) => string | null)(dashed, SIC[dashed]);
  return (sector && SECTOR_ETF[sector]) || MARKET_ETF;
}

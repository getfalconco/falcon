/**
 * A ticker's SPDR sector ETF, the benchmark of every abnormal move News
 * Process measures (stock minus its sector ETF): the SEC SIC code in
 * data/company-sic.json (else company-industry.json) mapped to a GICS-like
 * sector (shared/sic-sectors.ts), then to the sector's ETF
 * (shared/earnings-events.ts); SPY when unknown. Pure apart from the data
 * files.
 */

import { MARKET_ETF, SECTOR_ETF } from "../../shared/earnings-events.ts";
import { sectorFor } from "../../shared/sic-sectors.ts";
import { readData } from "../../shared/data.ts";

const SIC = readData<{ sic: Record<string, number> }>("company-sic.json").sic;
/** The wider table (about 5,500 names, PHM and CTAS among them), used when company-sic.json lacks a ticker, as run.ts does. */
const INDUSTRY_SIC = readData<{ companies: Record<string, [number, number | null]> }>("company-industry.json").companies;

/** A ticker's sector ETF (SPY when unknown). */
export function etfOf(ticker: string): string {
  const dashed = ticker.replace(/\./g, "-");
  const sector = sectorFor(dashed, SIC[dashed] ?? INDUSTRY_SIC[dashed]?.[0]);
  return (sector && SECTOR_ETF[sector]) || MARKET_ETF;
}

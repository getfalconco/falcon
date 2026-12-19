/**
 * A ticker's sector and sector ETF, from the SEC SIC code Falcon stores for
 * every news and graph company (data/company-industry.json, with its market
 * value), mapped by apps/web/scripts/sic-sectors.mjs (the same mapping the
 * news outcomes use). Reads the file; the website passes it in (setSectorTable).
 */

import fs from "node:fs";
import path from "node:path";
import { ENGINE_ROOT } from "../http.ts";
// @ts-ignore plain .mjs without types in the engine (the Graph's SIC to GICS sector map); typed where allowJs is on (the website)
import { SECTORS, sectorFor } from "../../../../apps/web/scripts/sic-sectors.mjs";
import { MARKET_ETF, SECTOR_ETF } from "../study/earnings-events.ts";

type Industry = { companies: Record<string, [number | null, number | null]> };

let table: Industry["companies"] | null = null;

function companies(): Industry["companies"] {
  if (!table) {
    try {
      table = (JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "company-industry.json"), "utf8")) as Industry).companies;
    } catch {
      table = {};
    }
  }
  return table;
}

/**
 * Gives the table directly: a bundled serverless function (the website's
 * office runner) cannot read data/company-industry.json from disk, so it
 * imports the file and hands it over here. Without it every stock's sector
 * is unknown there (the Twin's sector cap then counts only funds).
 */
export function setSectorTable(companies: Industry["companies"]): void {
  table = companies;
}

export const SECTOR_NAMES: readonly string[] = SECTORS as string[];

/** The sector name, or null when the SIC code is unknown. */
export function sectorOfTicker(ticker: string): string | null {
  const dashed = ticker.replace(/\./g, "-");
  const row = companies()[dashed] ?? companies()[ticker];
  return (sectorFor as (t: string, sic: number | undefined) => string | null)(dashed, row?.[0] ?? undefined);
}

/** Market value in US dollar billions, or null. */
export function marketCapBn(ticker: string): number | null {
  const dashed = ticker.replace(/\./g, "-");
  const row = companies()[dashed] ?? companies()[ticker];
  return row?.[1] ?? null;
}

/** The SPDR sector ETF for a ticker (SPY when the sector is unknown); ETFs map to themselves. */
export function etfOfTicker(ticker: string): string {
  if (ticker === MARKET_ETF || Object.values(SECTOR_ETF).includes(ticker)) return ticker;
  const s = sectorOfTicker(ticker);
  return (s && SECTOR_ETF[s]) || MARKET_ETF;
}

export function etfOfSector(sector: string | null): string {
  return (sector && SECTOR_ETF[sector]) || MARKET_ETF;
}

export const SECTOR_ETFS: Readonly<Record<string, string>> = SECTOR_ETF;

/** Tickers with a known market value, largest first (the Twin's candidate pool). */
export function largestCompanies(limit: number): { ticker: string; capBn: number }[] {
  return Object.entries(companies())
    .flatMap(([ticker, row]) => (typeof row?.[1] === "number" && row[1] > 0 ? [{ ticker, capBn: row[1] }] : []))
    .sort((a, b) => b.capBn - a.capBn)
    .slice(0, Math.max(0, limit));
}

/**
 * News classification v1, step 3 (no model): what prices did after each
 * label.
 *
 *   - t: the first NYSE regular-session open strictly after the story's
 *     measure_at (the earlier of event_at and published_at), as
 *     shared/abnormal.ts entryIndex.
 *   - Window L sessions (1 and 5): bought at t's open, sold at the close of
 *     session t + L - 1, the DRIFT_L convention ("[t, t+1 session]"
 *     is t's open to t's close, "[t, t+5 sessions]" is t's open to the close
 *     four sessions later).
 *   - Abnormal return: the stock's buy-and-hold return minus its SPDR sector
 *     ETF's over the same span (shared/earnings-events.ts SECTOR_ETF via
 *     shared/sic-sectors.ts; SPY when the sector is unknown).
 *   - Stock prices: unadjusted daily bars (the prices collector's), with its
 *     splits applied between entry and exit, and listing cuts honored. ETF prices:
 *     Yahoo daily bars, split-adjusted, not dividend-adjusted, to match.
 *
 * Every number here comes from prices. Pure apart from fetchEtfBars.
 */

import fs from "node:fs";
import { dataPath } from "../../shared/data.ts";
import { entryIndex, nyseSessions, addDays } from "../../shared/abnormal.ts";
import { MARKET_ETF, SECTOR_ETF } from "../../shared/earnings-events.ts";
import { sectorFor } from "../../shared/sic-sectors.ts";
import type { Affected, ClassificationRecord, Direction, Role } from "../classify/classify.ts";
import { measureAt, type Story } from "../classify/stories.ts";
import type { DayBar, Listing, Split } from "./types.ts";

export const WINDOWS = [1, 5] as const;
export type Window = (typeof WINDOWS)[number];

export type OutcomeStatus = "ok" | "no_prices" | "missing_price" | "listing_cut" | "no_etf_prices";

/** One outcome. Returns are fractions (0.05 = 5%). */
export type OutcomeRow = {
  storyId: string;
  ticker: string;
  role: Role;
  direction: Direction;
  window: Window;
  measureAt: string;
  entryDate: string | null;
  exitDate: string | null;
  etf: string;
  stockReturn: number | null;
  etfReturn: number | null;
  abnormalReturn: number | null;
  status: OutcomeStatus;
  priceSource: string;
  /** Only when a free model, not Claude, wrote the label (ClassificationRecord). */
  service?: "openrouter";
  model?: string;
};

export const PRICE_SOURCE = "EQUS.SUMMARY daily+splits; etf yahoo split-adjusted";

/** The sector ETF for a ticker, SPY when its sector is unknown. Pure. */
export function etfFor(sector: string | null | undefined): string {
  return (sector && SECTOR_ETF[sector]) || MARKET_ETF;
}

/** Entry and exit sessions of a window, or null when the calendar (up to `lastDate`) does not reach the exit yet. Pure. */
export function windowSessions(measureAtIso: string, window: number, lastDate: string): { entry: string; exit: string } | null {
  const ms = Date.parse(measureAtIso);
  const from = new Date(ms).toISOString().slice(0, 10);
  const sessions = nyseSessions(addDays(from, -1), addDays(from, 20 + window * 2));
  const i = entryIndex(sessions, ms);
  if (i === null) return null;
  const exit = sessions[i + window - 1];
  if (!exit || exit > lastDate) return null;
  return { entry: sessions[i]!, exit };
}

/** Product of split ratios with entry < split date <= exit: multiply the exit close by it to compare with the entry open. Pure. */
export function splitFactor(splits: readonly Split[], ticker: string, entry: string, exit: string): number {
  return splits.filter((s) => s.ticker === ticker && s.date > entry && s.date <= exit && s.ratio > 0).reduce((f, s) => f * s.ratio, 1);
}

/** Buy-and-hold return from `entry`'s open to `exit`'s close, or null when either bar is missing or not positive. Pure. */
export function holdReturn(bars: ReadonlyMap<string, DayBar>, entry: string, exit: string, factor = 1): number | null {
  const a = bars.get(entry);
  const b = bars.get(exit);
  if (!a || !b || !(a.open > 0) || !(b.close > 0)) return null;
  return (b.close * factor) / a.open - 1;
}

export type MeasureInput = {
  storyId: string;
  measureAt: string;
  affected: Affected[];
  /** Last session with prices for every series . */
  lastDate: string;
  stockBars: ReadonlyMap<string, ReadonlyMap<string, DayBar>>;
  etfBars: ReadonlyMap<string, ReadonlyMap<string, DayBar>>;
  splits: readonly Split[];
  listings: readonly Listing[];
  sectorOf: (ticker: string) => string | null;
};

/**
 * Outcome rows for one classification: every affected ticker, every window
 * whose exit session has prices. A window not complete yet gives no row
 * (the next run measures it). Pure.
 */
export function measureClassification(input: MeasureInput): OutcomeRow[] {
  const out: OutcomeRow[] = [];
  for (const a of input.affected) {
    const etf = etfFor(input.sectorOf(a.ticker));
    for (const w of WINDOWS) {
      const span = windowSessions(input.measureAt, w, input.lastDate);
      if (!span) continue;
      const base: OutcomeRow = {
        storyId: input.storyId,
        ticker: a.ticker,
        role: a.role,
        direction: a.direction,
        window: w,
        measureAt: input.measureAt,
        entryDate: span.entry,
        exitDate: span.exit,
        etf,
        stockReturn: null,
        etfReturn: null,
        abnormalReturn: null,
        status: "ok",
        priceSource: PRICE_SOURCE,
      };
      const cut = input.listings.find((l) => l.ticker === a.ticker && l.status === "cut");
      if (cut && span.entry < cut.listedFrom) {
        out.push({ ...base, status: "listing_cut" });
        continue;
      }
      const bars = input.stockBars.get(a.ticker);
      if (!bars || !bars.size) {
        out.push({ ...base, status: "no_prices" });
        continue;
      }
      const stock = holdReturn(bars, span.entry, span.exit, splitFactor(input.splits, a.ticker, span.entry, span.exit));
      if (stock === null) {
        out.push({ ...base, status: "missing_price" });
        continue;
      }
      const etfBars = input.etfBars.get(etf);
      const er = etfBars ? holdReturn(etfBars, span.entry, span.exit) : null;
      if (er === null) {
        out.push({ ...base, stockReturn: stock, status: "no_etf_prices" });
        continue;
      }
      out.push({ ...base, stockReturn: stock, etfReturn: er, abnormalReturn: stock - er });
    }
  }
  return out;
}

// ---------------------------------------------------------------- ETF prices

/** Yahoo v8 chart answer -> daily bars (split-adjusted open and close, no dividend adjustment), New York dates. Pure. */
export function parseYahooChart(json: unknown): DayBar[] {
  const r = (json as { chart?: { result?: Array<{ timestamp?: number[]; meta?: { gmtoffset?: number }; indicators?: { quote?: Array<{ open?: (number | null)[]; close?: (number | null)[] }> } }> } })?.chart?.result?.[0];
  if (!r?.timestamp || !r.indicators?.quote?.[0]) return [];
  const q = r.indicators.quote[0];
  const off = (r.meta?.gmtoffset ?? -18_000) * 1000;
  const out: DayBar[] = [];
  r.timestamp.forEach((ts, i) => {
    const o = q.open?.[i];
    const c = q.close?.[i];
    if (typeof o === "number" && typeof c === "number" && o > 0 && c > 0) out.push({ date: new Date(ts * 1000 + off).toISOString().slice(0, 10), open: o, close: c });
  });
  return out;
}

/**
 * Daily bars of the sector ETFs and SPY from `from`, from Yahoo's chart API.
 * Bars after `lastDate` are dropped, so a session still trading never counts.
 */
export async function fetchEtfBars(etfs: string[], from: string, lastDate: string, log: (l: string) => void = () => undefined): Promise<Map<string, Map<string, DayBar>>> {
  const out = new Map<string, Map<string, DayBar>>();
  for (const etf of [...new Set(etfs)]) {
    const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(etf)}?period1=${p1}&period2=${Math.floor(Date.now() / 1000) + 86_400}&interval=1d`;
    let bars: DayBar[] = [];
    try {
      const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; research script)" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      bars = parseYahooChart(await res.json());
    } catch (err) {
      log(`etf ${etf}: ${err instanceof Error ? err.message : String(err)}`);
    }
    await new Promise((r) => setTimeout(r, 300));
    out.set(etf, new Map(bars.filter((b) => b.date <= lastDate).map((b) => [b.date, b])));
  }
  return out;
}

export const ALL_ETFS = [...new Set([...Object.values(SECTOR_ETF), MARKET_ETF])];

let sic: Record<string, number> | null = null;

/** A ticker's GICS-like sector from its SIC code (company-sic.json, share classes with a dash). */
export function sectorOf(ticker: string): string | null {
  sic ??= (JSON.parse(fs.readFileSync(dataPath("company-sic.json"), "utf8")) as { sic: Record<string, number> }).sic;
  const dashed = ticker.replace(/\./g, "-");
  return sectorFor(dashed, sic[dashed]);
}

/**
 * Outcomes of a set of labels, from prices up to `lastDate`. Labels that
 * failed or name no company give no rows. Pure.
 */
export function measureLabels(
  labels: readonly ClassificationRecord[],
  stories: readonly Pick<Story, "id" | "eventAt" | "publishedAt">[],
  prices: Pick<MeasureInput, "lastDate" | "stockBars" | "etfBars" | "splits" | "listings">,
): OutcomeRow[] {
  const byId = new Map(stories.map((s) => [s.id, s]));
  return labels.flatMap((l) => {
    const s = byId.get(l.storyId);
    if (!s || l.status !== "ok" || !l.label) return [];
    const rows = measureClassification({ ...prices, storyId: l.storyId, measureAt: measureAt(s), affected: l.label.affected, sectorOf });
    return l.service ? rows.map((r) => ({ ...r, service: l.service, model: l.model })) : rows;
  });
}

/**
 * The Twin's candidate universe, read from stored data (README "Build
 * round"): the largest US companies by market value
 * (data/company-industry.json), the core funds (the settings' candidates.coreFunds,
 * twin-build.ts CORE_FUNDS by default) and
 * whatever the book holds; each with its daily bars from prices_daily (the
 * fund's read-only FundData, every read bounded by asOf) and Yahoo's quote
 * fields (name, listing currency, market value, P/E, dividend yield). A
 * stock needs about a year of bars and a US dollar listing; a fund needs a
 * quarter of bars or Yahoo's 52-week change. Never throws: an empty list when
 * the data cannot be read.
 */

import { barAvailableMs, lastReadableBarDate, type FundData } from "../../fund/data.ts";
import { largestCompanies } from "../../fund/sectors.ts";
import { addDays } from "../../study/abnormal.ts";
import { barMetrics, CORE_FUNDS, SKIP_CLASSES, type TwinCandidate } from "../twin-build.ts";
import { BROAD_FUNDS, FUND_SECTORS } from "../twin-plan.ts";
import type { YahooQuoteFields } from "./yahoo.ts";

export type CandidateQuery = {
  held: readonly string[];
  stocks: number;
  asOf: string;
  /** Funds always offered when they have data (the settings' candidates.coreFunds; CORE_FUNDS by default). */
  coreFunds?: readonly string[];
};

export type CandidateSources = {
  data: FundData;
  quoteFields: (symbols: string[]) => Promise<Map<string, YahooQuoteFields>>;
  sectorOf: (ticker: string) => string | null;
};

const isFund = (t: string, f: YahooQuoteFields | undefined, core: readonly string[]) => core.includes(t) || BROAD_FUNDS.has(t) || t in FUND_SECTORS || f?.quoteType === "ETF";

/** The candidates for a round: held names first, then the funds, then stocks largest first (at most `stocks`). */
export async function loadTwinCandidates(src: CandidateSources, q: CandidateQuery): Promise<TwinCandidate[]> {
  try {
    const held = [...new Set(q.held.map((t) => t.toUpperCase()))];
    const core = q.coreFunds ?? CORE_FUNDS;
    const caps = largestCompanies(Math.ceil(q.stocks * 1.5) + 20).filter((c) => !SKIP_CLASSES.has(c.ticker));
    const capOf = new Map(caps.map((c) => [c.ticker, c.capBn]));
    const pool = [...new Set([...held, ...core, ...caps.map((c) => c.ticker)])];
    const to = lastReadableBarDate(q.asOf);
    const [bars, fields] = await Promise.all([src.data.bars(pool, addDays(to, -380), to, q.asOf), src.quoteFields(pool).catch(() => new Map<string, YahooQuoteFields>())]);
    const out: TwinCandidate[] = [];
    let stocks = 0;
    for (const t of pool) {
      const f = fields.get(t);
      const b = bars.get(t) ?? [];
      const m = barMetrics(b);
      const fund = isFund(t, f, core);
      const own = held.includes(t);
      if (!own) {
        if (f && f.currency && f.currency !== "USD") continue;
        if (fund ? b.length < 63 && f?.change52w == null : b.length < 230) continue;
        if (!fund && stocks >= q.stocks) continue;
        if ((m.lastClose ?? f?.price ?? 0) < 3) continue;
      }
      if (!fund && !own) stocks++;
      out.push({
        ticker: t,
        name: f?.name ?? null,
        kind: fund ? "fund" : "stock",
        sector: fund ? (FUND_SECTORS[t] ?? null) : src.sectorOf(t),
        capBn: fund ? null : (f?.marketCapBn ?? capOf.get(t) ?? null),
        metrics: m,
        barsAsOf: m.lastDate ? new Date(Math.min(barAvailableMs(m.lastDate), Date.parse(q.asOf))).toISOString() : null,
        trailingPe: fund ? null : (f?.trailingPe ?? null),
        forwardPe: fund ? null : (f?.forwardPe ?? null),
        dividendYield: f?.dividendYield ?? null,
        change52w: m.r12m === null ? (f?.change52w ?? null) : null,
        quoteAsOf: f?.at && Date.parse(f.at) <= Date.parse(q.asOf) + 60_000 ? f.at : null,
        held: own,
      });
    }
    const rank = (c: TwinCandidate) => (c.held ? 0 : c.kind === "fund" ? 1 : 2);
    return out.sort((a, b) => rank(a) - rank(b) || (b.capBn ?? 0) - (a.capBn ?? 0) || a.ticker.localeCompare(b.ticker));
  } catch (err) {
    console.warn("[office/twin] candidates", err instanceof Error ? err.message.slice(0, 200) : "failed");
    return [];
  }
}

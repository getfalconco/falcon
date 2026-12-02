/**
 * `short_interest(ticker?, sort?, universe?, order?, limit?, periods?)`:
 * FINRA consolidated short interest, read through the same server code as
 * GET /api/short-interest (lib/short-interest/server.ts: the stored table,
 * then the local cache, then FINRA live).
 *
 * With a ticker: its latest settlement (shares short, the change against the
 * prior settlement, FINRA's days to cover, % of SEC shares outstanding) and
 * its last `periods` settlement dates for the trend (loadShortHistory: the
 * table, else FINRA's API for that one symbol). Without one: a screen of the
 * top `limit` by days to cover, % of shares outstanding, change or shares
 * short, over every exchange-listed stock or the S&P 500, with the API's
 * defaults ($1 price, FINRA average volume 200,000 shares a day).
 *
 * FINRA settles short interest twice a month (mid-month and month end) and
 * publishes it seven business days later (publicationDate is that date
 * computed on NYSE sessions). FINRA's terms: FINRA is named as the owner and
 * source. % of shares outstanding is Falcon's computation from FINRA and SEC
 * (`sources`), not float.
 */

import { loadShortHistory, loadShortInterest, loadShortTicker } from "@/lib/short-interest/server";
import { DEFAULT_MIN_PRICE, DEFAULT_MIN_VOLUME, type ShortHistory, type ShortResponse, type ShortRow, type ShortSort, type ShortUniverse } from "@/lib/short-interest/types";
import { addDays, isNyseSession } from "../../../../../packages/engine/src/study/abnormal.ts";
import { ToolError, normalizeTicker, type DeskToolContext } from "./util";

export const SHORT_INTEREST_TOOL_NAME = "short_interest";
export const SHORT_SORTS = ["days_to_cover", "pct_shares_out", "change", "shares_short"] as const;
export type ShortSortInput = (typeof SHORT_SORTS)[number];
export const SHORT_SCREEN_DEFAULT = 15;
export const SHORT_SCREEN_MAX = 50;
export const SHORT_PERIODS_DEFAULT = 12;
export const SHORT_PERIODS_MAX = 24;

const SORT_OF: Record<ShortSortInput, ShortSort> = { days_to_cover: "dtc", pct_shares_out: "pct", change: "change", shares_short: "si" };
const SORT_TEXT: Record<ShortSort, string> = {
  dtc: "days to cover",
  pct: "short interest as % of SEC shares outstanding",
  change: "% change in shares short against the prior settlement",
  si: "shares short",
};

export const FINRA_URL = "https://www.finra.org/finra-data/browse-catalog/equity-short-interest/data";
export const FINRA_TERMS = "FINRA is the owner and source of this data (FINRA consolidated short interest); free for non-commercial use, no charge for the data.";
export const PCT_LABEL = "Computed by Falcon from FINRA and SEC: shares short / SEC shares outstanding (cover page), not float";
export const CHANGE_LABEL = "Computed by Falcon from FINRA: shares short against the prior settlement";
const OUR_DTC_LABEL = "Computed by Falcon from FINRA shares short and Falcon's 20-session daily volume (FINRA had no volume)";
const METHOD =
  "sharesShort: shares sold short and not yet covered at settlement, all exchange-listed and OTC venues (FINRA). daysToCover: FINRA's figure, shares short / FINRA's average daily volume over the cycle (FINRA reports at least 1.00). pctOfSharesOutstanding: shares short / SEC shares outstanding from the latest 10-K or 10-Q cover page on or before settlement; not float, and left out (null) for multi-class issuers, foreign filers (ordinary shares, not ADS) and where SEC's count disagrees with the market's. changePct: against the prior settlement's shares short.";

/** FINRA's publication date for a settlement date: seven business days after it (NYSE sessions; FINRA's own calendar may differ by a day). Pure. */
export function finraPublicationDate(settlement: string): string {
  let d = settlement;
  for (let n = 0; n < 7; ) {
    d = addDays(d, 1);
    if (isNyseSession(d)) n++;
  }
  return d;
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The timing block every result carries: settlement, publication and how old it is. Pure. */
export function shortTiming(settlement: string, today: string) {
  const publicationDate = finraPublicationDate(settlement);
  const age = dayDiff(settlement, today);
  return {
    settlementDate: settlement,
    publicationDate,
    daysSinceSettlement: age,
    lag: `Positions as of settlement ${settlement}, published by FINRA about ${publicationDate}; ${age} days old today. FINRA publishes twice a month (mid-month and month-end settlements), so this is not today's short interest.`,
  };
}

const finraSource = (settlement: string) => ({ label: `FINRA consolidated short interest, settlement ${settlement}`, url: FINRA_URL, as_of: settlement });

/** One ticker's result. Pure. */
export function shortTickerResult(ticker: string, latest: ShortRow | null, data: Pick<ShortResponse, "settlementDate" | "source" | "fetchedAt" | "notes"> | null, history: ShortHistory | null, today: string) {
  const t = ticker.replace("-", ".");
  const hist = history?.rows ?? [];
  // The newest settlement with this ticker: the dataset's when it lists it, else FINRA's own history.
  const settlement = latest ? data!.settlementDate : hist[0]?.settlementDate;
  if (!settlement) throw new ToolError(`FINRA has no short interest for ${t} in the last year. Check the ticker (exchange-listed US securities only).`);
  const h0 = hist[0];
  const ours = latest?.advSource === "prices_daily_20d";
  const row = latest
    ? {
        sharesShort: latest.sharesShort,
        priorSharesShort: latest.prev,
        change: latest.change,
        changePct: latest.changePct,
        daysToCover: latest.dtc,
        avgDailyVolume: latest.adv,
        advSource: latest.advSource,
        pctOfSharesOutstanding: latest.pct,
        sharesOutstanding: latest.sharesOutstanding,
        sharesOutstandingAsOf: latest.sharesAsOf,
        ...(latest.split ? { split: "FINRA flags a stock split in this cycle." } : {}),
        ...(latest.revised ? { revised: "FINRA revised this figure." } : {}),
      }
    : {
        sharesShort: h0!.sharesShort,
        priorSharesShort: h0!.prev,
        change: h0!.change,
        changePct: h0!.changePct,
        daysToCover: h0!.dtc,
        avgDailyVolume: h0!.adv,
        advSource: "finra" as const,
        pctOfSharesOutstanding: null,
        sharesOutstanding: null,
        sharesOutstandingAsOf: null,
      };
  const notes: string[] = [];
  if (row.pctOfSharesOutstanding === null) notes.push("No % of shares outstanding: a multi-class issuer, a foreign filer, a fund or ETF, or SEC's share count could not be matched. Say so rather than estimating one.");
  if (!latest) notes.push(`${t} is not in Falcon's list for settlement ${data?.settlementDate ?? "(not read)"}; the figures are FINRA's own rows for its newest settlement.`);
  if (latest && h0 && h0.settlementDate > settlement) notes.push(`FINRA already has settlement ${h0.settlementDate} for ${t} (see history[0]); Falcon's full list is still at ${settlement}.`);
  if (data?.notes.length) notes.push(...data.notes);
  const sources = [
    { covers: ["latest.pctOfSharesOutstanding"], label: PCT_LABEL, ...(row.sharesOutstandingAsOf ? { as_of: row.sharesOutstandingAsOf } : {}) },
    { covers: ["latest.sharesOutstanding", "latest.sharesOutstandingAsOf"], label: "SEC XBRL dei:EntityCommonStockSharesOutstanding (10-K or 10-Q cover page)", ...(row.sharesOutstandingAsOf ? { as_of: row.sharesOutstandingAsOf } : {}) },
    { covers: ["latest.change", "latest.changePct", "history.change", "history.changePct"], label: CHANGE_LABEL, as_of: settlement },
    ...(ours ? [{ covers: ["latest.daysToCover", "latest.avgDailyVolume"], label: OUR_DTC_LABEL, as_of: settlement }] : []),
  ];
  return {
    source: finraSource(settlement),
    ticker: t,
    name: latest?.name ?? history?.name ?? "",
    ...shortTiming(settlement, today),
    latest: row,
    history: hist.map((r) => ({ settlementDate: r.settlementDate, sharesShort: r.sharesShort, change: r.change, changePct: r.changePct, daysToCover: r.dtc, avgDailyVolume: r.adv })),
    historyNote: hist.length ? `${hist.length} settlement dates, newest first (${history!.source === "stored" ? "Falcon's stored FINRA rows" : "FINRA's API, read now"}).` : "No history: FINRA did not answer for this symbol.",
    sources,
    method: METHOD,
    terms: FINRA_TERMS,
    ...(notes.length ? { notes } : {}),
  };
}

/** A screen's result. Pure. */
export function shortScreenResult(res: ShortResponse, today: string) {
  const sources = [
    { covers: ["rows.pctOfSharesOutstanding"], label: PCT_LABEL },
    { covers: ["rows.changePct"], label: CHANGE_LABEL, as_of: res.settlementDate },
    { covers: ["rows.daysToCover"], when: { advSource: "prices_daily_20d" }, label: OUR_DTC_LABEL, as_of: res.settlementDate },
  ];
  return {
    source: finraSource(res.settlementDate),
    ...shortTiming(res.settlementDate, today),
    sortedBy: `${SORT_TEXT[res.sort]}, ${res.order === "desc" ? "highest" : "lowest"} first`,
    universe: res.universe === "sp500" ? "S&P 500" : "Exchange-listed US stocks (ETFs, funds, warrants and units left out)",
    filters: `Price at least $${res.minPrice} and FINRA average daily volume at least ${res.minVolume.toLocaleString("en-US")} shares`,
    matching: res.total,
    rows: res.rows.map((r, i) => ({
      rank: res.offset + i + 1,
      ticker: r.ticker.replace("-", "."),
      name: r.name,
      sharesShort: r.sharesShort,
      changePct: r.changePct,
      daysToCover: r.dtc,
      pctOfSharesOutstanding: r.pct,
      ...(r.advSource === "prices_daily_20d" ? { advSource: r.advSource } : {}),
    })),
    sources,
    method: METHOD,
    terms: FINRA_TERMS,
    ...(res.notes.length ? { notes: res.notes } : {}),
  };
}

/** Waits for a shared load without cancelling it: a load that outlives this call is there for the next one. */
function waitFor<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException("Timed out", "TimeoutError"));
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export type ShortInput = { ticker?: unknown; sort?: unknown; universe?: unknown; order?: unknown; limit?: number; periods?: number };

export async function shortInterestTool(input: ShortInput, ctx: DeskToolContext, signal: AbortSignal) {
  const today = new Date(ctx.now?.() ?? Date.now()).toISOString().slice(0, 10);
  const rawTicker = typeof input.ticker === "string" ? input.ticker.trim() : "";

  if (rawTicker) {
    const t = normalizeTicker(rawTicker);
    const periods = input.periods === undefined ? SHORT_PERIODS_DEFAULT : Math.round(input.periods);
    if (!Number.isFinite(periods) || periods < 1 || periods > SHORT_PERIODS_MAX) throw new ToolError(`periods must be 1 to ${SHORT_PERIODS_MAX}.`);
    const [data, history] = await Promise.all([
      // The ticker's own row whatever its size or kind. The load is shared and memoized.
      waitFor(loadShortTicker(t), signal).catch((err) => {
        if (signal.aborted) throw err;
        return null;
      }),
      waitFor(loadShortHistory(t, periods), signal).catch((err) => {
        if (signal.aborted) throw err;
        return null;
      }),
    ]);
    if (!data && !history) throw new ToolError("FINRA short interest is unavailable right now. Answer without it and say so.");
    return shortTickerResult(t, data?.row ?? null, data, history, today);
  }

  const sortIn = (typeof input.sort === "string" ? input.sort : "days_to_cover") as ShortSortInput;
  if (!SHORT_SORTS.includes(sortIn)) throw new ToolError(`sort must be one of ${SHORT_SORTS.join(", ")}.`);
  const universe = (typeof input.universe === "string" ? input.universe : "all") as ShortUniverse;
  if (universe !== "all" && universe !== "sp500") throw new ToolError("universe must be all or sp500.");
  const order = input.order === "asc" ? "asc" : "desc";
  const limit = input.limit === undefined ? SHORT_SCREEN_DEFAULT : Math.round(input.limit);
  if (!Number.isFinite(limit) || limit < 1 || limit > SHORT_SCREEN_MAX) throw new ToolError(`limit must be 1 to ${SHORT_SCREEN_MAX}.`);
  const res = await waitFor(loadShortInterest({ sort: SORT_OF[sortIn], order, universe, minPrice: DEFAULT_MIN_PRICE, minVolume: DEFAULT_MIN_VOLUME, limit, offset: 0, q: "" }), signal);
  return shortScreenResult(res, today);
}

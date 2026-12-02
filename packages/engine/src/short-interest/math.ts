/**
 * Short interest records (the Short Interest page, migration
 * apps/web/supabase/migrations/20261205_short_interest.sql) from FINRA's
 * consolidated short interest rows, SEC shares outstanding and our daily
 * volume. Pure: the fetching is in sources.ts.
 *
 *   days to cover  shares short / average daily volume. FINRA's own figure
 *                  (its volume is the cycle's average, non-media trades
 *                  left out) when FINRA has the volume; otherwise our
 *                  prices_daily volume over the ADV_WINDOW sessions up to
 *                  the settlement date.
 *   % of shares    shares short / SEC dei:EntityCommonStockSharesOutstanding
 *                  (the latest cover page dated on or before the settlement
 *                  date, at most SHARES_MAX_AGE_DAYS old). Not float: no
 *                  free source has float. Left out for multi-class issuers
 *                  (SEC's frames carry no class split), non-US filers (their
 *                  count is ordinary shares, not the ADS that trade here)
 *                  and above 100% (a split between the two dates).
 */

export const SOURCE = "finra_cnms";
/** Sessions of prices_daily volume averaged when FINRA has no volume. */
export const ADV_WINDOW = 20;
export const SHARES_MAX_AGE_DAYS = 400;
/** FINRA's days-to-cover when its volume is 0. */
const FINRA_DTC_CAP = 999.99;

/** One row of FINRA's otcMarket/consolidatedShortInterest dataset (the fields we read). */
export type FinraRow = {
  symbolCode?: unknown;
  issueName?: unknown;
  marketClassCode?: unknown;
  settlementDate?: unknown;
  currentShortPositionQuantity?: unknown;
  previousShortPositionQuantity?: unknown;
  averageDailyVolumeQuantity?: unknown;
  daysToCoverQuantity?: unknown;
  stockSplitFlag?: unknown;
  revisionFlag?: unknown;
};

export type ShortPosition = {
  symbol: string;
  name: string;
  market: string;
  settlementDate: string;
  sharesShort: number;
  prev: number | null;
  /** 0 when FINRA had no volume. */
  adv: number;
  /** FINRA's figure; null when its volume was 0. */
  dtc: number | null;
  split: boolean;
  revised: boolean;
};

/** Whether a FINRA market class is an exchange (NYSE, NNM, SC, AMEX, ARCA, BZX, TXSE...): OTC is left out (FINRA has no volume for it). Pure. */
export function listedMarket(market: string): boolean {
  return market !== "" && market !== "OTC";
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** A FINRA row, or null when it lacks a symbol, a date or a short position. Pure. */
export function parseFinraRow(r: FinraRow): ShortPosition | null {
  const symbol = str(r.symbolCode).toUpperCase();
  const settlementDate = str(r.settlementDate).slice(0, 10);
  const sharesShort = num(r.currentShortPositionQuantity);
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(settlementDate) || sharesShort === null || sharesShort < 0) return null;
  const adv = Math.max(0, num(r.averageDailyVolumeQuantity) ?? 0);
  const dtcRaw = num(r.daysToCoverQuantity);
  return {
    symbol,
    name: str(r.issueName),
    market: str(r.marketClassCode).toUpperCase(),
    settlementDate,
    sharesShort: Math.round(sharesShort),
    prev: num(r.previousShortPositionQuantity),
    adv: Math.round(adv),
    // FINRA writes 999.99 (and sometimes 0) when it has no volume.
    dtc: adv > 0 && dtcRaw !== null && dtcRaw < FINRA_DTC_CAP ? dtcRaw : null,
    split: str(r.stockSplitFlag).toUpperCase() === "S",
    revised: str(r.revisionFlag).toUpperCase() === "R",
  };
}

/** Exchange-listed rows of a FINRA answer, one per symbol (the first). Pure. */
export function parseFinraRows(rows: readonly FinraRow[]): ShortPosition[] {
  const out = new Map<string, ShortPosition>();
  for (const r of rows) {
    const p = parseFinraRow(r);
    if (!p || !listedMarket(p.market) || out.has(p.symbol)) continue;
    out.set(p.symbol, p);
  }
  return [...out.values()];
}

/**
 * FINRA symbol to the repo's spelling. FINRA drops the class separator
 * (BRKB); SEC and prices_daily write BRK-B. A symbol known as is stays; else
 * the last letter split off when that form is known. Pure.
 */
export function normalizeSymbol(symbol: string, known: ReadonlySet<string>): string {
  const s = symbol.toUpperCase().replace(/[./]/g, "-");
  if (known.has(s) || s.includes("-") || s.length < 4) return s;
  const split = `${s.slice(0, -1)}-${s.slice(-1)}`;
  return known.has(split) ? split : s;
}

/** Shares short / average daily volume, 2 decimals; null without volume. Pure. */
export function daysToCover(sharesShort: number, adv: number | null | undefined): number | null {
  if (!adv || adv <= 0 || !Number.isFinite(adv) || sharesShort < 0) return null;
  return Math.round((sharesShort / adv) * 100) / 100;
}

/** Shares short as a percent of `shares`, 2 decimals; null without shares or above 100%. Pure. */
export function pctOfShares(sharesShort: number, shares: number | null | undefined): number | null {
  if (!shares || shares <= 0 || !Number.isFinite(shares)) return null;
  const pct = (sharesShort / shares) * 100;
  if (pct > 100) return null;
  return Math.round(pct * 100) / 100;
}

/** Change against the prior cycle: shares and percent (null when the prior was 0 or missing). Pure. */
export function changeVsPrior(sharesShort: number, prev: number | null | undefined): { change: number | null; changePct: number | null } {
  if (prev === null || prev === undefined || !Number.isFinite(prev)) return { change: null, changePct: null };
  const change = sharesShort - prev;
  return { change, changePct: prev > 0 ? Math.round((change / prev) * 10_000) / 100 : null };
}

export type DayVolume = { date: string; volume: number };

/**
 * Mean volume of the last `window` bars dated on or before `end`, from the
 * ticker's listing start on (`listedFrom`, prices_listings). Null with fewer
 * than half the window. Pure.
 */
export function averageVolume(bars: readonly DayVolume[], end: string, window = ADV_WINDOW, listedFrom?: string | null): number | null {
  const usable = bars
    .filter((b) => b.date <= end && (!listedFrom || b.date >= listedFrom) && Number.isFinite(b.volume) && b.volume >= 0)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-window);
  if (usable.length < Math.ceil(window / 2)) return null;
  return Math.round(usable.reduce((s, b) => s + b.volume, 0) / usable.length);
}

/** One SEC frames value: a company's shares outstanding on its cover page. */
export type SharesFact = { end: string; val: number; loc: string };

/** The latest fact dated on or before `date`, at most `maxAgeDays` old. Pure. */
export function sharesAt(facts: readonly SharesFact[] | undefined, date: string, maxAgeDays = SHARES_MAX_AGE_DAYS): SharesFact | null {
  if (!facts?.length) return null;
  let best: SharesFact | null = null;
  for (const f of facts) if (f.end <= date && (!best || f.end > best.end)) best = f;
  if (!best) return null;
  const age = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${best.end}T00:00:00Z`)) / 86_400_000;
  return age <= maxAgeDays ? best : null;
}

/**
 * Whether SEC's count agrees with the shares a market cap implies (within
 * `tolerance` times either way). A reverse split after the cover page, or a
 * count of ordinary shares behind ADS, fails it. True when either is unknown. Pure.
 */
export function sharesAgree(secShares: number | null | undefined, impliedShares: number | null | undefined, tolerance = 2): boolean {
  if (!secShares || !impliedShares || secShares <= 0 || impliedShares <= 0) return true;
  const r = secShares / impliedShares;
  return r <= tolerance && r >= 1 / tolerance;
}

/** Whether a filer's share count can be compared with the listed shares: a US location (not ADS). Pure. */
export function usFiler(loc: string): boolean {
  return /^US-/.test(loc);
}

export type ShortRecord = {
  ticker: string;
  settlementDate: string;
  name: string;
  market: string;
  sharesShort: number;
  prev: number | null;
  adv: number | null;
  advSource: "finra" | "prices_daily_20d" | "none";
  dtc: number | null;
  sharesOutstanding: number | null;
  sharesAsOf: string | null;
  pct: number | null;
  split: boolean;
  revised: boolean;
};

export type RecordInputs = {
  /** Tickers SEC and prices_daily know, for the symbol spelling. */
  known: ReadonlySet<string>;
  /** Ticker to CIK (SEC company_tickers.json). */
  cikOf: ReadonlyMap<string, string>;
  /** CIK to its tickers. */
  tickersOfCik: ReadonlyMap<string, readonly string[]>;
  /** CIK to its frames facts. */
  shares: ReadonlyMap<string, readonly SharesFact[]>;
  /** Our volume per ticker when FINRA has none (with the listing start). */
  volumes?: ReadonlyMap<string, { bars: readonly DayVolume[]; listedFrom?: string | null }>;
};

/** Records for one settlement date's positions. Pure. */
export function buildRecords(positions: readonly ShortPosition[], inp: RecordInputs): ShortRecord[] {
  const tickers = positions.map((p) => normalizeSymbol(p.symbol, inp.known));
  const listed = new Set(tickers);
  const out: ShortRecord[] = [];
  const seen = new Set<string>();
  positions.forEach((p, i) => {
    const ticker = tickers[i]!;
    if (seen.has(ticker)) return;
    seen.add(ticker);

    let adv: number | null = p.adv > 0 ? p.adv : null;
    let advSource: ShortRecord["advSource"] = adv ? "finra" : "none";
    let dtc = adv ? (p.dtc ?? daysToCover(p.sharesShort, adv)) : null;
    if (!adv) {
      const v = inp.volumes?.get(ticker);
      const ours = v ? averageVolume(v.bars, p.settlementDate, ADV_WINDOW, v.listedFrom) : null;
      if (ours && ours > 0) {
        adv = ours;
        advSource = "prices_daily_20d";
        dtc = daysToCover(p.sharesShort, ours);
      }
    }

    let sharesOutstanding: number | null = null;
    let sharesAsOf: string | null = null;
    let pct: number | null = null;
    const cik = inp.cikOf.get(ticker);
    if (cik) {
      // Another listed common class of the same company: SEC's single count covers both.
      const siblings = (inp.tickersOfCik.get(cik) ?? []).filter((t) => t !== ticker && listed.has(t));
      const fact = siblings.length ? null : sharesAt(inp.shares.get(cik), p.settlementDate);
      if (fact && usFiler(fact.loc)) {
        pct = pctOfShares(p.sharesShort, fact.val);
        if (pct !== null) {
          sharesOutstanding = Math.round(fact.val);
          sharesAsOf = fact.end;
        }
      }
    }

    out.push({
      ticker,
      settlementDate: p.settlementDate,
      name: p.name,
      market: p.market,
      sharesShort: p.sharesShort,
      prev: p.prev,
      adv,
      advSource,
      dtc,
      sharesOutstanding,
      sharesAsOf,
      pct,
      split: p.split,
      revised: p.revised,
    });
  });
  return out;
}

/** SEC frames periods (instant, CYyyyyQnI) covering `months` back from `today`, newest first. Pure. */
export function framePeriods(today: string, months = 24): string[] {
  const y = Number(today.slice(0, 4));
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
  const out: string[] = [];
  for (let i = 0; i < Math.ceil(months / 3) + 1; i++) {
    const idx = y * 4 + (q - 1) - i;
    out.push(`CY${Math.floor(idx / 4)}Q${(idx % 4) + 1}I`);
  }
  return out;
}

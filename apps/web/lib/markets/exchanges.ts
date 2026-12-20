/**
 * The Markets page's exchanges: the indices it charts, each exchange's
 * session hours, which index a holding belongs to, and the member's main
 * market (the one most of their money is in).
 *
 * US sessions follow the NYSE calendar (holidays, early closes) through
 * ../workspace/market-status.ts. Other exchanges run on plain weekday hours
 * in their own time zone, without holidays or lunch breaks: close enough for
 * a badge, not for trading.
 *
 * Pure: the instant is a parameter.
 */

import { isNyseSession } from "../../../../packages/engine/src/study/abnormal.ts";
import { formatCountdown, marketStatus } from "../workspace/market-status";

export const MARKET_IDS = ["SPX", "IXIC", "DJI", "XU100", "GDAXI", "FTSE", "N225", "HSI", "FCHI", "STOXX50E"] as const;
export type MarketId = (typeof MARKET_IDS)[number];

export type MarketDef = {
  id: MarketId;
  /** The tab and card label. */
  label: string;
  /** The exchange people say they invest in ("Nasdaq", "Borsa Istanbul"). */
  exchange: string;
  /** Yahoo's symbol for the index. */
  yahoo: string;
  timeZone: string;
  /** Regular session, minutes after local midnight. */
  openMin: number;
  closeMin: number;
  /** US indices share the NYSE calendar, a pre-market, and the US-only sections (sectors, movers, calendar). */
  us: boolean;
};

const US_HOURS = { timeZone: "America/New_York", openMin: 9 * 60 + 30, closeMin: 16 * 60, us: true } as const;

export const MARKETS: Record<MarketId, MarketDef> = {
  SPX: { id: "SPX", label: "S&P 500", exchange: "NYSE", yahoo: "^GSPC", ...US_HOURS },
  IXIC: { id: "IXIC", label: "Nasdaq", exchange: "Nasdaq", yahoo: "^IXIC", ...US_HOURS },
  DJI: { id: "DJI", label: "Dow", exchange: "NYSE", yahoo: "^DJI", ...US_HOURS },
  XU100: { id: "XU100", label: "BIST 100", exchange: "Borsa Istanbul", yahoo: "XU100.IS", timeZone: "Europe/Istanbul", openMin: 10 * 60, closeMin: 18 * 60, us: false },
  GDAXI: { id: "GDAXI", label: "DAX", exchange: "Xetra", yahoo: "^GDAXI", timeZone: "Europe/Berlin", openMin: 9 * 60, closeMin: 17 * 60 + 30, us: false },
  FTSE: { id: "FTSE", label: "FTSE 100", exchange: "London", yahoo: "^FTSE", timeZone: "Europe/London", openMin: 8 * 60, closeMin: 16 * 60 + 30, us: false },
  N225: { id: "N225", label: "Nikkei 225", exchange: "Tokyo", yahoo: "^N225", timeZone: "Asia/Tokyo", openMin: 9 * 60, closeMin: 15 * 60 + 30, us: false },
  HSI: { id: "HSI", label: "Hang Seng", exchange: "Hong Kong", yahoo: "^HSI", timeZone: "Asia/Hong_Kong", openMin: 9 * 60 + 30, closeMin: 16 * 60, us: false },
  FCHI: { id: "FCHI", label: "CAC 40", exchange: "Euronext Paris", yahoo: "^FCHI", timeZone: "Europe/Paris", openMin: 9 * 60, closeMin: 17 * 60 + 30, us: false },
  STOXX50E: { id: "STOXX50E", label: "Euro Stoxx 50", exchange: "Euronext", yahoo: "^STOXX50E", timeZone: "Europe/Berlin", openMin: 9 * 60, closeMin: 17 * 60 + 30, us: false },
};

/** The chart's tabs after the member's own markets, in the spec's order. */
export const DEFAULT_TABS: readonly MarketId[] = ["SPX", "IXIC", "DJI", "XU100", "GDAXI", "FTSE", "N225"];

/** The world strip at the foot of the page: the most followed indices. */
export const WORLD_STRIP: readonly MarketId[] = ["SPX", "IXIC", "DJI", "XU100", "GDAXI", "FTSE", "FCHI", "STOXX50E", "N225", "HSI"];

export const DEFAULT_MARKET: MarketId = "SPX";

export function isMarketId(v: unknown): v is MarketId {
  return typeof v === "string" && (MARKET_IDS as readonly string[]).includes(v);
}

/* ------------------------------------------------------------------ holdings -> market */

/** Yahoo's `exchange` code -> the index the member would watch for it. NYSE and other US venues go to the S&P 500. */
const EXCHANGE_CODE: Record<string, MarketId> = {
  NMS: "IXIC", NGM: "IXIC", NCM: "IXIC", NAS: "IXIC",
  NYQ: "SPX", NYS: "SPX", ASE: "SPX", PCX: "SPX", BTS: "SPX", CBO: "SPX", PNK: "SPX", OQB: "SPX", OQX: "SPX",
  IST: "XU100",
  GER: "GDAXI", FRA: "GDAXI", BER: "GDAXI", STU: "GDAXI", MUN: "GDAXI", DUS: "GDAXI", HAM: "GDAXI", HAN: "GDAXI",
  LSE: "FTSE", IOB: "FTSE",
  JPX: "N225", TYO: "N225", OSA: "N225",
  HKG: "HSI",
  PAR: "FCHI",
  AMS: "STOXX50E", MIL: "STOXX50E", MCE: "STOXX50E", BRU: "STOXX50E", LIS: "STOXX50E",
};

/** Ticker suffix -> market, for when Yahoo gives no exchange code. */
const SUFFIX: Array<[RegExp, MarketId]> = [
  [/\.IS$/i, "XU100"],
  [/\.(DE|F)$/i, "GDAXI"],
  [/\.L$/i, "FTSE"],
  [/\.T$/i, "N225"],
  [/\.HK$/i, "HSI"],
  [/\.PA$/i, "FCHI"],
  [/\.(AS|MI|MC|BR|LS)$/i, "STOXX50E"],
];

/**
 * The market a holding trades on: Yahoo's exchange code when known, else the
 * ticker's suffix (THYAO.IS -> BIST 100), else US (the S&P 500). Null for
 * crypto, currencies and futures, which have no stock market.
 */
export function marketForTicker(ticker: string, exchangeCode?: string | null): MarketId | null {
  if (/-USD$|=X$|=F$/i.test(ticker)) return null;
  const byCode = exchangeCode ? EXCHANGE_CODE[exchangeCode.toUpperCase()] : undefined;
  if (byCode) return byCode;
  for (const [re, id] of SUFFIX) if (re.test(ticker)) return id;
  return "SPX";
}

export type HoldingWeight = { ticker: string; market: MarketId | null; value: number | null };

/**
 * The member's markets, largest first: each market's holdings summed by value
 * (every holding counts 1 when no value is known, a ticker list without
 * sizes). Markets with nothing in them are left out.
 */
export function rankMarkets(holdings: readonly HoldingWeight[]): MarketId[] {
  const sized = holdings.some((h) => h.value !== null && h.value > 0);
  const totals = new Map<MarketId, number>();
  for (const h of holdings) {
    if (!h.market) continue;
    const w = sized ? Math.max(0, h.value ?? 0) : 1;
    if (w <= 0) continue;
    totals.set(h.market, (totals.get(h.market) ?? 0) + w);
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1] || MARKET_IDS.indexOf(a[0]) - MARKET_IDS.indexOf(b[0])).map(([id]) => id);
}

/** The chart's tabs: the main market, then the member's other markets, then the defaults; `extra` (a strip card clicked) at the end. */
export function chartTabs(main: MarketId, own: readonly MarketId[], extra?: MarketId | null): MarketId[] {
  const out: MarketId[] = [];
  for (const id of [main, ...own, ...DEFAULT_TABS, ...(extra ? [extra] : [])]) if (!out.includes(id)) out.push(id);
  return out;
}

/* ------------------------------------------------------------------ sessions */

export type SessionState = "open" | "pre" | "closed";

export type SessionStatus = {
  state: SessionState;
  /** "Pre-market · opens in 2h 58m", "Open · closes in 3h 10m", "Closed · opens Mon". */
  label: string;
  /** The next open or close, epoch ms. */
  nextChangeMs: number;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The wall clock in a time zone: its date, weekday (0 = Sunday) and minutes after midnight. */
function wallClock(ms: number, timeZone: string): { ymd: string; weekday: number; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { ymd: `${parts.year}-${parts.month}-${parts.day}`, weekday: WEEKDAYS.indexOf(parts.weekday!), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Epoch ms of a wall-clock time in a time zone (two passes settle a DST change). */
function zonedMs(ymd: string, minutes: number, timeZone: string): number {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  let guess = naive;
  for (let i = 0; i < 2; i++) {
    const w = wallClock(guess, timeZone);
    const [wy, wm, wd] = w.ymd.split("-").map(Number) as [number, number, number];
    const shown = Date.UTC(wy, wm - 1, wd, 0, w.minutes);
    guess += naive - shown;
  }
  return guess;
}

function addDaysYmd(ymd: string, n: number): string {
  const t = Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** "opens in 2h 58m" within a day, else "opens Mon". */
function opensText(openMs: number, nowMs: number, weekday: number): string {
  return openMs - nowMs < 24 * 3_600_000 ? `opens in ${formatCountdown(openMs - nowMs)}` : `opens ${WEEKDAYS[weekday]}`;
}

/** An exchange's session at `nowMs`. */
export function sessionStatus(id: MarketId, nowMs: number): SessionStatus {
  const def = MARKETS[id];
  if (def.us) {
    const s = marketStatus(nowMs);
    if (s.state === "open") return { state: "open", label: `Open · closes in ${formatCountdown(s.nextChangeMs - nowMs)}`, nextChangeMs: s.nextChangeMs };
    const weekday = wallClock(s.nextChangeMs, def.timeZone).weekday;
    // Pre-market runs 04:00 to the open, New York time, on session days.
    const pre = s.state === "pre" && wallClock(nowMs, def.timeZone).minutes >= 4 * 60;
    return { state: pre ? "pre" : "closed", label: `${pre ? "Pre-market" : "Closed"} · ${opensText(s.nextChangeMs, nowMs, weekday)}`, nextChangeMs: s.nextChangeMs };
  }
  const w = wallClock(nowMs, def.timeZone);
  const weekday = w.weekday >= 1 && w.weekday <= 5;
  if (weekday && w.minutes >= def.openMin && w.minutes < def.closeMin) {
    const closeMs = zonedMs(w.ymd, def.closeMin, def.timeZone);
    return { state: "open", label: `Open · closes in ${formatCountdown(closeMs - nowMs)}`, nextChangeMs: closeMs };
  }
  // The next weekday open: today if before the open, else the next weekday.
  let day = w.ymd;
  let dow = w.weekday;
  if (!(weekday && w.minutes < def.openMin)) {
    do {
      day = addDaysYmd(day, 1);
      dow = (dow + 1) % 7;
    } while (dow === 0 || dow === 6);
  }
  const openMs = zonedMs(day, def.openMin, def.timeZone);
  return { state: "closed", label: `Closed · ${opensText(openMs, nowMs, dow)}`, nextChangeMs: openMs };
}

/** The exchange's local date (YYYY-MM-DD) at an instant. */
export function localDate(id: MarketId, nowMs: number): string {
  return wallClock(nowMs, MARKETS[id].timeZone).ymd;
}

/**
 * True once today's session has opened on that exchange (open now, or closed
 * after trading today): a quote's day change is today's then. False on a
 * weekend, a US holiday or before the open, when quotes still show the last
 * session's move.
 */
export function tradedToday(id: MarketId, nowMs: number): boolean {
  const def = MARKETS[id];
  const w = wallClock(nowMs, def.timeZone);
  if (def.us) return isNyseSession(w.ymd) && w.minutes >= def.openMin;
  return w.weekday >= 1 && w.weekday <= 5 && w.minutes >= def.openMin;
}

/** The day after a YYYY-MM-DD date. */
export function nextDay(ymd: string): string {
  return addDaysYmd(ymd, 1);
}

/* ------------------------------------------------------------------ chart ranges */

export const CHART_RANGES = ["1D", "5D", "1M", "6M", "1Y", "5Y"] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

/** Yahoo's range and candle size for each: 5-minute candles over a day, weekly over five years. */
export const RANGE_QUERY: Record<ChartRange, { range: string; interval: string; intraday: boolean }> = {
  "1D": { range: "1d", interval: "5m", intraday: true },
  "5D": { range: "5d", interval: "15m", intraday: true },
  "1M": { range: "1mo", interval: "60m", intraday: true },
  "6M": { range: "6mo", interval: "1d", intraday: false },
  "1Y": { range: "1y", interval: "1d", intraday: false },
  "5Y": { range: "5y", interval: "1wk", intraday: false },
};

export function isChartRange(v: unknown): v is ChartRange {
  return typeof v === "string" && (CHART_RANGES as readonly string[]).includes(v);
}

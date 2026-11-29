/**
 * Recent US IPOs for Falcon AI, from Finnhub's IPO calendar (/calendar/ipo):
 * the last 90 days, only priced or listed deals with a symbol, newest first,
 * at most 150. The chat route puts them in a short system block after the
 * cache breakpoint (next to deskDateLine), so the model knows companies that
 * listed after its training data; the lookup tool searches them too.
 *
 * Fetched once per New York day per server instance (one Finnhub call) and
 * kept in memory; a failure is remembered for 10 minutes and the block is
 * left out. Server-only apart from the pure helpers (cleanIpos,
 * formatIpoBlock, ipoExchange).
 */

import { addDays, displayName, nyParts } from "./tools/util";

export const IPO_DAYS = 90;
export const IPO_MAX = 150;
const FINNHUB = "https://finnhub.io/api/v1";
const FETCH_MS = 6_000;
const RETRY_AFTER_MS = 10 * 60_000;

export type IpoRow = { symbol: string; name: string; exchange: string; date: string };

const LEGAL_SUFFIX = /,?\s+(?:inc|incorporated|corp|corporation|ltd|limited|plc|llc|co)\.?$/i;

type RawIpo = { date?: unknown; exchange?: unknown; name?: unknown; status?: unknown; symbol?: unknown };

/** Finnhub's exchange names, shortened: "NASDAQ Global Select" -> "Nasdaq GS", "NYSE MKT" -> "NYSE American". */
export function ipoExchange(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return "US";
  if (/nasdaq/i.test(s)) return /select/i.test(s) ? "Nasdaq GS" : /global/i.test(s) ? "Nasdaq GM" : /capital/i.test(s) ? "Nasdaq CM" : "Nasdaq";
  if (/nyse\s*(mkt|american)|amex/i.test(s)) return "NYSE American";
  if (/arca/i.test(s)) return "NYSE Arca";
  if (/nyse/i.test(s)) return "NYSE";
  if (/cboe|bats/i.test(s)) return "Cboe";
  return s.slice(0, 20);
}

/**
 * The calendar's priced or listed deals with a symbol, dated within `days` up to `today`, one per symbol (the
 * latest), newest first, at most `max`. Pure.
 */
export function cleanIpos(raw: unknown, today: string, days = IPO_DAYS, max = IPO_MAX): IpoRow[] {
  const list = raw && typeof raw === "object" ? (raw as { ipoCalendar?: unknown }).ipoCalendar : undefined;
  if (!Array.isArray(list)) return [];
  const from = addDays(today, -days);
  const bySymbol = new Map<string, IpoRow>();
  for (const r of list as RawIpo[]) {
    if (!r || typeof r !== "object") continue;
    const status = typeof r.status === "string" ? r.status.trim().toLowerCase() : "";
    if (status !== "priced" && status !== "listed") continue;
    const symbol = typeof r.symbol === "string" ? r.symbol.trim().toUpperCase() : "";
    const date = typeof r.date === "string" ? r.date.slice(0, 10) : "";
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > today) continue;
    // Trailing "Inc." and the like cost tokens and add nothing to the name.
    const name = displayName(typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim() : "").replace(LEGAL_SUFFIX, "") || symbol;
    const row = { symbol, name: name.length > 60 ? `${name.slice(0, 59)}…` : name, exchange: ipoExchange(r.exchange), date };
    const had = bySymbol.get(symbol);
    if (!had || had.date < date) bySymbol.set(symbol, row);
  }
  return [...bySymbol.values()].sort((a, b) => (a.date === b.date ? a.symbol.localeCompare(b.symbol) : a.date < b.date ? 1 : -1)).slice(0, max);
}

/** The system block: a header line, then "TICKER | Name | Exchange | YYYY-MM-DD" per IPO. Null when there are none. Pure. */
export function formatIpoBlock(rows: IpoRow[], today: string, days = IPO_DAYS): string | null {
  if (!rows.length) return null;
  const head = `Recent US IPOs (Finnhub IPO calendar, priced in the ${days} days to ${today}; ticker | name | exchange | IPO date). These companies are publicly listed: use the ticker given, and run lookup for any company not here.`;
  return [head, ...rows.map((r) => `${r.symbol} | ${r.name.replace(/\|/g, "/")} | ${r.exchange} | ${r.date}`)].join("\n");
}

/** One Finnhub call: the IPO calendar for the `days` up to `today`. Throws on HTTP errors. */
export async function fetchRecentIpos(key: string, today: string, signal?: AbortSignal): Promise<IpoRow[]> {
  const from = addDays(today, -IPO_DAYS);
  const signals = [AbortSignal.timeout(FETCH_MS), ...(signal ? [signal] : [])];
  const res = await fetch(`${FINNHUB}/calendar/ipo?from=${from}&to=${today}`, { headers: { "X-Finnhub-Token": key }, signal: AbortSignal.any(signals) });
  if (!res.ok) throw new Error(`Finnhub /calendar/ipo: HTTP ${res.status}`);
  return cleanIpos(await res.json(), today);
}

/** The day's list per instance: { day, promise } while it loads or holds; a failure keeps null until `retryAt`. */
let memo: { day: string; p: Promise<IpoRow[] | null>; retryAt?: number } | null = null;

/** Today's recent IPOs (New York day), fetched once a day per instance; null when Finnhub failed or no key is set. Never throws. */
export function recentIpos(now = Date.now()): Promise<IpoRow[] | null> {
  const day = nyParts(now).date;
  if (memo && memo.day === day && (memo.retryAt === undefined || now < memo.retryAt)) return memo.p;
  const key = process.env.FINNHUB_API_KEY?.trim();
  if (!key) return Promise.resolve(null);
  const entry: { day: string; p: Promise<IpoRow[] | null>; retryAt?: number } = { day, p: Promise.resolve(null) };
  entry.p = fetchRecentIpos(key, day).catch((err: unknown) => {
    entry.retryAt = now + RETRY_AFTER_MS;
    console.warn("[desk/ipos]", JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    return null;
  });
  memo = entry;
  return entry.p;
}

/**
 * The recent-IPO system block for this request, or null (Finnhub failed, nothing priced, or not ready within
 * `waitMs`; a slow first fetch keeps loading for the next request). Never throws.
 */
export async function recentIposBlock(now = Date.now(), waitMs = 3_000): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs)));
  const rows = await Promise.race([recentIpos(now), late]).finally(() => clearTimeout(timer));
  return rows ? formatIpoBlock(rows, nyParts(now).date) : null;
}

/** For tests. */
export function resetIpos(): void {
  memo = null;
}

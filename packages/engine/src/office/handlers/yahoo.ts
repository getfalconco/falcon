/**
 * Yahoo Finance quoteSummary for the office (assetProfile, topHoldings,
 * fundProfile, earnings): the same source the Today page's Meet Falcon reads
 * (apps/web/lib/today/meet-server.ts). Yahoo needs a cookie and a crumb;
 * the session is kept an hour and rebuilt after a failure (a long-running
 * worker must not stay broken). Never throws: null when Yahoo has nothing.
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const HOUR_MS = 3_600_000;

let session: { cookie: string; crumb: string; at: number } | null = null;

async function yahooSession(signal?: AbortSignal): Promise<{ cookie: string; crumb: string }> {
  if (session && Date.now() - session.at < HOUR_MS) return session;
  const first = await fetch("https://fc.yahoo.com", { headers: { "User-Agent": UA }, redirect: "manual", signal });
  const cookie = (first.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const res = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": UA, Cookie: cookie }, signal });
  const crumb = (await res.text()).trim();
  if (!res.ok || !crumb || crumb.includes("<") || crumb.length > 64) throw new Error(`Yahoo crumb unavailable (HTTP ${res.status})`);
  session = { cookie, crumb, at: Date.now() };
  return session;
}

/** Yahoo's symbol for a ticker (BRK.B -> BRK-B). Pure. */
export function yahooSymbolOf(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\./g, "-");
}

/** The first quoteSummary result for `modules` (comma separated), or null. */
export async function yahooQuoteSummary(symbol: string, modules: string, signal: AbortSignal = AbortSignal.timeout(8_000)): Promise<Record<string, unknown> | null> {
  try {
    const { cookie, crumb } = await yahooSession(signal);
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(yahooSymbolOf(symbol))}?modules=${encodeURIComponent(modules)}&crumb=${encodeURIComponent(crumb)}`;
    const res = await fetch(url, { headers: { "User-Agent": UA, Cookie: cookie }, signal });
    if (res.status === 401 || res.status === 403) session = null;
    if (!res.ok) return null;
    const json = (await res.json()) as { quoteSummary?: { result?: Record<string, unknown>[] } };
    return json.quoteSummary?.result?.[0] ?? null;
  } catch {
    session = null;
    return null;
  }
}

const rawNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const r = v && typeof v === "object" ? (v as { raw?: unknown }).raw : null;
  return typeof r === "number" && Number.isFinite(r) ? r : null;
};

export type YahooProfile = {
  sector: string | null;
  industry: string | null;
  category: string | null;
  /** A fund's top holdings, weight as a share of the fund (0..1). */
  top: { symbol: string; weight: number }[];
  /** The business summary's first sentences. */
  business: string | null;
  /** A fund's sector split (GICS names, shares of the fund). */
  sectorWeights: Record<string, number>;
};

/** Yahoo's fund sector keys as GICS sectors. */
export const YAHOO_FUND_SECTORS: Readonly<Record<string, string>> = {
  realestate: "Real Estate",
  consumer_cyclical: "Consumer Discretionary",
  basic_materials: "Materials",
  consumer_defensive: "Consumer Staples",
  technology: "Information Technology",
  communication_services: "Communication Services",
  financial_services: "Financials",
  utilities: "Utilities",
  industrials: "Industrials",
  energy: "Energy",
  healthcare: "Health Care",
};

/** A quoteSummary answer as a profile. Pure. */
export function profileOfSummary(raw: Record<string, unknown> | null): YahooProfile {
  const r = (raw ?? {}) as {
    assetProfile?: { sector?: unknown; industry?: unknown; longBusinessSummary?: unknown };
    fundProfile?: { categoryName?: unknown };
    topHoldings?: { holdings?: { symbol?: unknown; holdingPercent?: unknown }[]; sectorWeightings?: Record<string, unknown>[] };
  };
  const s = (v: unknown, n = 80) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  const top = (r.topHoldings?.holdings ?? []).flatMap((h) => {
    const w = rawNum(h.holdingPercent);
    return typeof h.symbol === "string" && w !== null && w > 0 && w <= 1 ? [{ symbol: h.symbol.trim().toUpperCase().replace(/-/g, "."), weight: w }] : [];
  });
  const summary = s(r.assetProfile?.longBusinessSummary, 4000);
  const business = summary ? summary.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, 2).join(" ").slice(0, 400) : null;
  const sectorWeights: Record<string, number> = {};
  for (const row of r.topHoldings?.sectorWeightings ?? []) {
    for (const [k, v] of Object.entries(row ?? {})) {
      const w = rawNum(v);
      const name = YAHOO_FUND_SECTORS[k];
      if (name && w !== null && w > 0 && w <= 1) sectorWeights[name] = (sectorWeights[name] ?? 0) + w;
    }
  }
  return { sector: s(r.assetProfile?.sector), industry: s(r.assetProfile?.industry), category: s(r.fundProfile?.categoryName), top, business, sectorWeights };
}

/** Yahoo's sector names as the GICS sectors the office uses (fund/sectors.ts). */
export const YAHOO_SECTOR_TO_GICS: Readonly<Record<string, string>> = {
  Technology: "Information Technology",
  "Communication Services": "Communication Services",
  "Consumer Cyclical": "Consumer Discretionary",
  "Consumer Defensive": "Consumer Staples",
  Energy: "Energy",
  "Financial Services": "Financials",
  Healthcare: "Health Care",
  Industrials: "Industrials",
  "Basic Materials": "Materials",
  "Real Estate": "Real Estate",
  Utilities: "Utilities",
};

export type EarningsQuarter = { quarter: string; epsActual: number | null; epsEstimate: number | null };

/** The `earnings` module's quarters, oldest first. Pure. */
export function earningsOfSummary(raw: Record<string, unknown> | null): EarningsQuarter[] {
  const rows = ((raw as { earnings?: { earningsChart?: { quarterly?: { date?: unknown; actual?: unknown; estimate?: unknown }[] } } } | null)?.earnings?.earningsChart?.quarterly ?? []);
  return rows.flatMap((q) => (typeof q.date === "string" ? [{ quarter: q.date, epsActual: rawNum(q.actual), epsEstimate: rawNum(q.estimate) }] : []));
}

/** Valuation and listing fields of Yahoo's v7 quote for one symbol (the Twin's candidates). */
export type YahooQuoteFields = {
  symbol: string;
  name: string | null;
  /** EQUITY, ETF, MUTUALFUND, ... */
  quoteType: string | null;
  currency: string | null;
  price: number | null;
  marketCapBn: number | null;
  trailingPe: number | null;
  forwardPe: number | null;
  /** Fraction (0.012 is 1.2%). */
  dividendYield: number | null;
  /** Fraction over 52 weeks (Yahoo's fiftyTwoWeekChangePercent is in percent). */
  change52w: number | null;
  at: string | null;
};

/** One v7 quote row as fields. Pure. */
export function quoteFieldsOf(row: Record<string, unknown>): YahooQuoteFields | null {
  const symbol = typeof row.symbol === "string" ? row.symbol.toUpperCase() : "";
  if (!symbol) return null;
  const n = (v: unknown) => rawNum(v);
  const cap = n(row.marketCap);
  const yieldRaw = n(row.trailingAnnualDividendYield) ?? (n(row.dividendYield) !== null ? n(row.dividendYield)! / 100 : null);
  const ch = n(row.fiftyTwoWeekChangePercent);
  const t = n(row.regularMarketTime);
  const pe = (v: number | null) => (v !== null && v > 0 && v < 2000 ? v : null);
  return {
    symbol,
    name: typeof row.shortName === "string" ? row.shortName.trim().slice(0, 60) : typeof row.longName === "string" ? row.longName.trim().slice(0, 60) : null,
    quoteType: typeof row.quoteType === "string" ? row.quoteType : null,
    currency: typeof row.currency === "string" ? row.currency : null,
    price: n(row.regularMarketPrice),
    marketCapBn: cap !== null && cap > 0 ? cap / 1e9 : null,
    trailingPe: pe(n(row.trailingPE)),
    forwardPe: pe(n(row.forwardPE)),
    dividendYield: yieldRaw !== null && yieldRaw >= 0 && yieldRaw < 0.5 ? yieldRaw : null,
    change52w: ch !== null ? ch / 100 : null,
    at: t !== null ? new Date(t * 1000).toISOString() : null,
  };
}

/** Yahoo v7 quote fields for many symbols, 50 a request; symbols Yahoo does not answer are absent. Never throws. */
export async function yahooQuoteFields(symbols: readonly string[], signal: AbortSignal = AbortSignal.timeout(15_000)): Promise<Map<string, YahooQuoteFields>> {
  const out = new Map<string, YahooQuoteFields>();
  const want = [...new Set(symbols.map(yahooSymbolOf))];
  try {
    for (let i = 0; i < want.length; i += 50) {
      const chunk = want.slice(i, i + 50);
      const { cookie, crumb } = await yahooSession(signal);
      const url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${chunk.map(encodeURIComponent).join(",")}&crumb=${encodeURIComponent(crumb)}`;
      const res = await fetch(url, { headers: { "User-Agent": UA, Cookie: cookie }, signal });
      if (res.status === 401 || res.status === 403) session = null;
      if (!res.ok) continue;
      const json = (await res.json()) as { quoteResponse?: { result?: Record<string, unknown>[] } };
      for (const row of json.quoteResponse?.result ?? []) {
        const f = quoteFieldsOf(row);
        if (f) out.set(f.symbol, f);
      }
    }
  } catch {
    session = null;
  }
  return out;
}

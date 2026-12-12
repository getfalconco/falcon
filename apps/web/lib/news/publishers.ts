/**
 * News publishers' home domains, keyed by the `source` names stored in
 * public.news_items and public.news_stories (Finnhub's names: "Yahoo",
 * "SeekingAlpha", "BusinessWire"...), for the publisher icons on the stock
 * page's News column (GET /api/publisher-icon/[domain] serves only domains
 * listed here).
 *
 * Stored sources seen as of 2026-12-12: Yahoo, Benzinga, SeekingAlpha,
 * Fintel, ChartMill, CNBC, Reuters, BusinessWire, Bloomberg. The rest are
 * common financial publishers Finnhub may name later.
 *
 * Pure; safe in the browser.
 */

export const PUBLISHER_DOMAINS: Record<string, string> = {
  yahoo: "finance.yahoo.com",
  yahoofinance: "finance.yahoo.com",
  benzinga: "benzinga.com",
  seekingalpha: "seekingalpha.com",
  fintel: "fintel.io",
  chartmill: "chartmill.com",
  cnbc: "cnbc.com",
  reuters: "reuters.com",
  businesswire: "businesswire.com",
  bloomberg: "bloomberg.com",
  marketwatch: "marketwatch.com",
  wsj: "wsj.com",
  wallstreetjournal: "wsj.com",
  thewallstreetjournal: "wsj.com",
  barrons: "barrons.com",
  motleyfool: "fool.com",
  themotleyfool: "fool.com",
  fool: "fool.com",
  zacks: "zacks.com",
  investingcom: "investing.com",
  investing: "investing.com",
  tipranks: "tipranks.com",
  businessinsider: "businessinsider.com",
  insider: "businessinsider.com",
  forbes: "forbes.com",
  thefly: "thefly.com",
  fly: "thefly.com",
  globenewswire: "globenewswire.com",
  prnewswire: "prnewswire.com",
  sec: "sec.gov",
  secedgar: "sec.gov",
  financialtimes: "ft.com",
  ft: "ft.com",
  investorsbusinessdaily: "investors.com",
  ibd: "investors.com",
  thestreet: "thestreet.com",
  marketbeat: "marketbeat.com",
  accesswire: "accesswire.com",
};

/** Every domain the icon route will fetch for. */
export const PUBLISHER_DOMAIN_SET: ReadonlySet<string> = new Set(Object.values(PUBLISHER_DOMAINS));

/** A source name as a map key: lower case letters and digits only ("Investing.com" -> "investingcom"). Pure. */
export function publisherKey(source: string): string {
  return source.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The publisher's home domain for a stored source name, or null when unknown. Pure. */
export function publisherDomain(source: string | null | undefined): string | null {
  return PUBLISHER_DOMAINS[publisherKey(source ?? "")] ?? null;
}

/** Icon links in a home page's HTML, best first: apple-touch-icon, then icon, larger sizes first, SVG left out. Pure. */
export function iconLinks(html: string): string[] {
  const found: { href: string; score: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find((v) => v !== undefined) ?? "";
    const rel = attr("rel").toLowerCase();
    const href = attr("href").replace(/&amp;/g, "&");
    if (!href || /\.svg(\?|$)/i.test(href) || /svg/i.test(attr("type"))) continue;
    const touch = rel.includes("apple-touch-icon");
    if (!touch && !/(^|\s)icon(\s|$)/.test(rel)) continue;
    const size = Math.max(0, ...attr("sizes").split(/\s+/).map((s) => Number(s.split("x")[0]) || 0));
    found.push({ href, score: (touch ? 10_000 : 0) + Math.min(size || (touch ? 180 : 16), 512) });
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.href);
}

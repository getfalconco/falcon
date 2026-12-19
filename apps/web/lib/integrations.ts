/**
 * The Integrations page's broker list (app/app/_components/integrations/).
 *
 * Exactly the brokerages the site lists for Falcon's SnapTrade import
 * (app/components/BrokerMarquee.tsx, public/brokers/README.txt), each with a
 * local icon in public/brokers/. Connecting runs the one read-only SnapTrade
 * import (lib/portfolio-client.ts importBrokerHoldings), which opens
 * SnapTrade's Connection Portal straight at that broker's login.
 *
 * `regions`: where each one serves retail investors, for the Filters menu.
 * `snaptrade`: SnapTrade's slug for it, from referenceData.getPartnerInfo /
 * listAllBrokerages with Falcon's partner key (2026-12-13: all enabled, none
 * in maintenance). Only brokers SnapTrade offers to this key are listed.
 */

import type { PortfolioImport } from "./portfolio-holdings";

export type BrokerRegion = "us" | "canada" | "europe";
export const REGION_LABEL: Record<BrokerRegion, string> = { us: "United States", canada: "Canada", europe: "Europe" };
export const REGIONS: BrokerRegion[] = ["us", "canada", "europe"];

/** How the icon fills its tile: an app icon edge to edge, a mark inset on a colour, or a wordmark's first letter. */
export type BrokerIcon =
  | { kind: "app"; src: string; bg?: string; zoom?: number; inset?: boolean }
  | { kind: "letter"; src: string; viewBox: string; width: number; height: number };

export type Broker = { slug: string; name: string; regions: BrokerRegion[]; icon: BrokerIcon; snaptrade: string };

const app = (file: string, extra: Omit<Extract<BrokerIcon, { kind: "app" }>, "kind" | "src"> = {}): BrokerIcon => ({ kind: "app", src: `/brokers/${file}`, ...extra });

export const BROKERS: Broker[] = [
  { slug: "robinhood", name: "Robinhood", regions: ["us"], icon: app("robinhood.png"), snaptrade: "ROBINHOOD" },
  { slug: "fidelity", name: "Fidelity", regions: ["us"], icon: app("fidelity.jpg"), snaptrade: "FIDELITY" },
  { slug: "schwab", name: "Charles Schwab", regions: ["us"], icon: app("schwab.jpg"), snaptrade: "SCHWAB" },
  { slug: "etrade", name: "E*TRADE", regions: ["us"], icon: app("etrade.jpg"), snaptrade: "ETRADE" },
  { slug: "ibkr", name: "Interactive Brokers", regions: ["us", "canada", "europe"], icon: app("ibkr.jpg"), snaptrade: "INTERACTIVE-BROKERS-FLEX" },
  { slug: "webull", name: "Webull", regions: ["us", "canada"], icon: app("webull.jpg"), snaptrade: "WEBULL" },
  { slug: "vanguard", name: "Vanguard", regions: ["us"], icon: app("vanguard.jpg"), snaptrade: "VANGUARD" },
  // Wordmark-only files: the tile shows the wordmark's first letter, cropped from the SVG.
  { slug: "questrade", name: "Questrade", regions: ["canada"], icon: { kind: "letter", src: "/brokers/questrade.svg", viewBox: "0 0 106 100", width: 624.84, height: 100 }, snaptrade: "QUESTRADE" },
  { slug: "wealthsimple", name: "Wealthsimple", regions: ["canada"], icon: { kind: "letter", src: "/brokers/wealthsimple.svg", viewBox: "-8 -34 300 296.42", width: 1798.21, height: 296.42 }, snaptrade: "WEALTHSIMPLETRADE" },
  { slug: "trading212", name: "Trading 212", regions: ["europe"], icon: app("trading212.png", { bg: "#000000" }), snaptrade: "TRADING212" },
];

/** One line per card, the same for every broker. */
export function brokerDescription(b: Pick<Broker, "name">): string {
  return `Import your ${b.name} positions. Read-only.`;
}

/** The cards a search and region filter leave, in list order: the name contains the query (case and punctuation ignored). */
export function filterBrokers(list: readonly Broker[], query: string, regions: ReadonlySet<BrokerRegion>): Broker[] {
  const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const q = fold(query);
  return list.filter((b) => (!q || fold(b.name).includes(q) || fold(b.slug).includes(q)) && (!regions.size || b.regions.some((r) => regions.has(r))));
}

/* ------------------------------------------------------------------ test integration */

/**
 * Developer test integration: "Robinhood [TEST]" in Integrations. Its Connect
 * skips SnapTrade and hands a fixed sample Robinhood portfolio (testBrokerImport)
 * to the same save path a real broker import takes (setPortfolio, then
 * saveImport: POST /api/portfolio/holdings, validated and stored on the
 * member's account; in the preview it is kept in memory for the visit).
 * Quantities and average costs are fixed; prices and values are live.
 * Shift+R (DevResetHotkey) clears it. Set to false to hide it.
 */
export const TEST_BROKER_INTEGRATION = true;

export const TEST_BROKER: Broker = { slug: "robinhood-test", name: "Robinhood [TEST]", regions: ["us"], icon: app("robinhood.png"), snaptrade: "" };
export const TEST_BROKER_DESCRIPTION = "Adds a sample Robinhood portfolio. For testing.";

/** A broker account id (lib/portfolio-holdings.ts ACCOUNT_ID); fixed, so connecting again replaces the same account. */
const TEST_ACCOUNT_ID = "b_7e5700000000000000000001";
const TEST_CASH = 3_284.17;
const TEST_HOLDINGS: readonly { kind: "stock" | "etf"; ticker: string; name: string; quantity: number; avgCost: number }[] = [
  { kind: "stock", ticker: "AAPL", name: "Apple Inc.", quantity: 40, avgCost: 212.4 },
  { kind: "stock", ticker: "NVDA", name: "NVIDIA Corp", quantity: 120, avgCost: 118.75 },
  { kind: "stock", ticker: "MSFT", name: "Microsoft Corp", quantity: 18, avgCost: 402.1 },
  { kind: "stock", ticker: "AMZN", name: "Amazon.com Inc.", quantity: 35, avgCost: 178.6 },
  { kind: "stock", ticker: "GOOGL", name: "Alphabet Inc.", quantity: 30, avgCost: 165.25 },
  { kind: "stock", ticker: "TSLA", name: "Tesla Inc.", quantity: 15, avgCost: 241.8 },
  { kind: "etf", ticker: "VOO", name: "Vanguard S&P 500 ETF", quantity: 12, avgCost: 498.3 },
];

/**
 * The sample import, shaped like a SnapTrade broker import (source "broker",
 * one Robinhood account). No price or market value: the live quote values it.
 * The account's total is its cash plus the positions at cost.
 */
export function testBrokerImport(now = Date.now()): PortfolioImport {
  const asOf = new Date(now).toISOString();
  const atCost = TEST_HOLDINGS.reduce((s, h) => s + h.quantity * h.avgCost, 0);
  return {
    source: "broker",
    accounts: [
      {
        id: TEST_ACCOUNT_ID,
        source: "broker",
        name: "Individual",
        institution: "Robinhood",
        numberLast4: "5309",
        currency: "USD",
        totalValue: Math.round((TEST_CASH + atCost) * 100) / 100,
        cash: TEST_CASH,
        buyingPower: TEST_CASH,
        holdingsUnavailable: false,
        asOf,
      },
    ],
    positions: TEST_HOLDINGS.map((h) => ({
      accountId: TEST_ACCOUNT_ID,
      kind: h.kind,
      symbol: h.ticker,
      ticker: h.ticker,
      name: h.name,
      quantity: h.quantity,
      avgCost: h.avgCost,
      price: null,
      marketValue: null,
      unrealizedPnl: null,
      currency: "USD",
      optionType: null,
      strike: null,
      expiry: null,
      multiplier: null,
      asOf,
    })),
  };
}

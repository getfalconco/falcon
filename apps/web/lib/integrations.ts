/**
 * The Integrations page's broker list (app/app/_components/integrations/).
 *
 * Exactly the brokerages the site lists for Falcon's SnapTrade import
 * (app/components/BrokerMarquee.tsx, public/brokers/README.txt), each with a
 * local icon in public/brokers/. Connecting runs the one read-only SnapTrade
 * import (lib/portfolio-client.ts importBrokerHoldings); the broker itself is
 * picked on SnapTrade's page.
 *
 * `regions`: where each one serves retail investors, for the Filters menu.
 */

export type BrokerRegion = "us" | "canada" | "europe";
export const REGION_LABEL: Record<BrokerRegion, string> = { us: "United States", canada: "Canada", europe: "Europe" };
export const REGIONS: BrokerRegion[] = ["us", "canada", "europe"];

/** How the icon fills its tile: an app icon edge to edge, a mark inset on a colour, or a wordmark's first letter. */
export type BrokerIcon =
  | { kind: "app"; src: string; bg?: string; zoom?: number; inset?: boolean }
  | { kind: "letter"; src: string; viewBox: string; width: number; height: number };

export type Broker = { slug: string; name: string; regions: BrokerRegion[]; icon: BrokerIcon };

const app = (file: string, extra: Omit<Extract<BrokerIcon, { kind: "app" }>, "kind" | "src"> = {}): BrokerIcon => ({ kind: "app", src: `/brokers/${file}`, ...extra });

export const BROKERS: Broker[] = [
  { slug: "robinhood", name: "Robinhood", regions: ["us"], icon: app("robinhood.png") },
  { slug: "fidelity", name: "Fidelity", regions: ["us"], icon: app("fidelity.jpg") },
  { slug: "schwab", name: "Charles Schwab", regions: ["us"], icon: app("schwab.jpg") },
  { slug: "etrade", name: "E*TRADE", regions: ["us"], icon: app("etrade.jpg") },
  { slug: "ibkr", name: "Interactive Brokers", regions: ["us", "canada", "europe"], icon: app("ibkr.jpg") },
  { slug: "webull", name: "Webull", regions: ["us", "canada"], icon: app("webull.jpg") },
  { slug: "vanguard", name: "Vanguard", regions: ["us"], icon: app("vanguard.jpg") },
  { slug: "alpaca", name: "Alpaca", regions: ["us"], icon: app("alpaca.png", { zoom: 1.5 }) },
  { slug: "tradier", name: "Tradier", regions: ["us"], icon: app("tradier.png", { bg: "#FFFFFF", inset: true }) },
  // Wordmark-only files: the tile shows the wordmark's first letter, cropped from the SVG.
  { slug: "questrade", name: "Questrade", regions: ["canada"], icon: { kind: "letter", src: "/brokers/questrade.svg", viewBox: "0 0 106 100", width: 624.84, height: 100 } },
  { slug: "wealthsimple", name: "Wealthsimple", regions: ["canada"], icon: { kind: "letter", src: "/brokers/wealthsimple.svg", viewBox: "-8 -34 300 296.42", width: 1798.21, height: 296.42 } },
  { slug: "trading212", name: "Trading 212", regions: ["europe"], icon: app("trading212.png", { bg: "#000000" }) },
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

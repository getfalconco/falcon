import { screenshotImport, type PortfolioAccount, type PortfolioPosition } from "../portfolio-holdings";

/**
 * Development only: a sample portfolio with sizes for the preview
 * (/app?preview=1&sizes=1), so the Dashboard's POSITIONS card and Settings >
 * Portfolio can be looked at with real-looking rows. Read only by
 * GET /api/portfolio/holdings under `next dev` (a dynamic import inside a
 * NODE_ENV check, dropped from production builds). Quantities and costs are
 * made up for the preview; live prices still come from the quote source.
 *
 * FIXTURE_TICKERS is the ticker-only variant (/app?preview=1&tickers=1): a
 * list with no sizes, as older imports have, read by the Workspace's preview
 * list behind the same NODE_ENV check. Its live prices come from the quote source.
 */

export const FIXTURE_TICKERS: readonly { ticker: string; name: string }[] = [
  { ticker: "AAPL", name: "Apple Inc." },
  { ticker: "NVDA", name: "NVIDIA Corp" },
  { ticker: "MSFT", name: "Microsoft Corp" },
  { ticker: "AMD", name: "Advanced Micro Devices" },
  { ticker: "TSM", name: "Taiwan Semiconductor Manufacturing" },
  { ticker: "QQQ", name: "Invesco QQQ Trust" },
];

const AS_OF = "2026-11-14T21:00:00.000Z";

export const FIXTURE_ACCOUNTS: PortfolioAccount[] = [
  {
    id: "b_000000000000000000000001",
    source: "broker",
    name: "Individual",
    institution: "Robinhood",
    numberLast4: "4821",
    currency: "USD",
    totalValue: 85_000,
    cash: 12_480.22,
    buyingPower: 24_960.44,
    holdingsUnavailable: false,
    asOf: AS_OF,
  },
  {
    id: "screenshot",
    source: "screenshot",
    name: "Roth IRA",
    institution: null,
    numberLast4: null,
    currency: "USD",
    totalValue: null,
    cash: 1_250,
    buyingPower: null,
    holdingsUnavailable: false,
    asOf: AS_OF,
  },
];

const base = { ticker: null, name: "", avgCost: null, price: null, marketValue: null, unrealizedPnl: null, currency: "USD", optionType: null, strike: null, expiry: null, multiplier: null, asOf: AS_OF } as const;
const B = "b_000000000000000000000001";

/**
 * About $97k: NVDA well above a 10% cap (about 22%), INTC down about 17% from
 * its cost (at mid-November 2026 prices), the rest under the cap, and cash in
 * both accounts. Live prices move these a little.
 */
export const FIXTURE_POSITIONS: PortfolioPosition[] = [
  { ...base, accountId: B, kind: "stock", symbol: "NVDA", ticker: "NVDA", name: "NVIDIA Corp", quantity: 143, avgCost: 120 },
  { ...base, accountId: B, kind: "stock", symbol: "AAPL", ticker: "AAPL", name: "Apple Inc.", quantity: 25, avgCost: 300 },
  { ...base, accountId: B, kind: "stock", symbol: "INTC", ticker: "INTC", name: "Intel Corp", quantity: 155, avgCost: 65.8 },
  { ...base, accountId: B, kind: "stock", symbol: "MSFT", ticker: "MSFT", name: "Microsoft Corp", quantity: 16, avgCost: 450 },
  { ...base, accountId: B, kind: "stock", symbol: "AMD", ticker: "AMD", name: "Advanced Micro Devices", quantity: 14, avgCost: 300 },
  { ...base, accountId: B, kind: "stock", symbol: "TSM", ticker: "TSM", name: "Taiwan Semiconductor Manufacturing", quantity: 16, avgCost: 250 },
  {
    ...base,
    accountId: B,
    kind: "option",
    symbol: "NVDA261218C00150000",
    ticker: "NVDA",
    name: "NVDA Dec 18 2026 150 Call",
    quantity: 2,
    avgCost: 12,
    price: 14.8,
    optionType: "call",
    strike: 150,
    expiry: "2026-12-18",
    multiplier: 100,
  },
  { ...base, accountId: B, kind: "crypto", symbol: "BTC", name: "Bitcoin", quantity: 0.08, avgCost: 52_000 },
  { ...base, accountId: "screenshot", kind: "etf", symbol: "QQQ", ticker: "QQQ", name: "Invesco QQQ Trust", quantity: 14, avgCost: 560 },
  { ...base, accountId: "screenshot", kind: "etf", symbol: "SPY", ticker: "SPY", name: "SPDR S&P 500 ETF", quantity: 11, avgCost: 640 },
];

/**
 * Development only: a Wio-like screenshot import (/app?preview=1&sizes=wio),
 * read through the same screenshotImport as a real upload, so the cost basis
 * check runs on it. AAPL, MP and TSLA pass (cost = value minus gain); AMD's
 * percent does not match its gain (flagged, no cost basis); VOO shows no gain
 * (asked for later). The shown all-time total is -$125.67, the sum of the
 * shown gains. Share counts are made up (fractional, close to the values at
 * the December 18, 2026 close); live prices still come from the quote source.
 */
export const FIXTURE_WIO = screenshotImport(
  {
    is_portfolio: true,
    account: { name: "Wio", currency: "USD", total_value: null, cash: null, buying_power: null, total_gain: -125.67 },
    holdings: [
      wioRow("AAPL", "Apple Inc.", 1.576, 532.32, 32.6, 6.52),
      wioRow("MP", "MP Materials Corp", 10.7582, 377.72, -120.28, 24.15),
      wioRow("TSLA", "Tesla Inc", 1.0425, 410.05, -47.99, 10.48),
      wioRow("AMD", "Advanced Micro Devices", 0.4875, 250, 10, 9),
      wioRow("VOO", "Vanguard S&P 500 ETF", 0.8952, 600.4, null, null, "etf"),
    ],
  },
  Date.parse("2026-12-18T21:05:00.000Z"),
);

function wioRow(ticker: string, name: string, shares: number, value: number, gain: number | null, pct: number | null, kind = "stock") {
  return { ticker, name, kind, shares, value, avg_cost: null, price: null, unrealized_pnl: gain, unrealized_pnl_pct: pct, currency: null, option_type: null, strike: null, expiry: null, multiplier: null, underlying: null };
}

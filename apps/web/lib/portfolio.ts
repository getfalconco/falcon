import { TICKER_PATTERN } from "./onboarding";

/** Ticker cleanup for holdings imports (lib/portfolio-holdings.ts). Safe to import on both sides. */

/** Rows brokers put in the symbol column that are not holdings. */
const NOT_A_HOLDING = new Set([
  "CASH",
  "TOTAL",
  "TOTALS",
  "SUBTOTAL",
  "PENDING",
  "ACCOUNT",
  "MONEY",
  "SWEEP",
  "USD",
  "CORE",
]);

/** "brk-b" or "$BRK.B" to "BRK.B"; null when it isn't a ticker. */
export function cleanTicker(raw: string): string | null {
  // Brokers mark money market sweeps with "**" (Fidelity's SPAXX**).
  if (/\*\*\s*$/.test(raw)) return null;
  const ticker = raw.trim().toUpperCase().replace(/^\$/, "").replace(/\*+$/, "").replace(/-/g, ".").replace(/\s+/g, "");
  if (!TICKER_PATTERN.test(ticker) || NOT_A_HOLDING.has(ticker)) return null;
  return ticker;
}

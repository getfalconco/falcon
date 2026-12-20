/**
 * The questions the Markets page's "Why?" buttons hand to Falcon AI (spec:
 * "Falcon AI"). Each opens a new chat with the question already in the
 * composer (app/app/_components/lab/app-bridge.ts askFalconAI); the member can
 * edit it or send it as is. Every question names the market, the date and the
 * stock, and ends with the page's three rules, which Falcon AI's own system
 * prompt (lib/desk/system.ts) also holds.
 *
 * Pure.
 */

const RULES = "Show the source for each reason (news, earnings, filings). If there is no clear cause, say so plainly. Explain what happened; no buy or sell advice.";

const MINUS = "\u2212";
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(2)}%`;
const plain = (t: string) => t.replace(/\.[A-Z]+$/, "");

/** A chart candle: "Why did the S&P 500 move +0.42% on Dec 18, 2026 10:20 (New York time, 5-minute candle)?" */
export function askCandle(p: { market: string; when: string; zone: string; candle: string; open: number; close: number }): string {
  const move = p.open ? ((p.close - p.open) / p.open) * 100 : 0;
  return `Why did the ${p.market} move ${pct(move)} on ${p.when} (${p.zone} time, ${p.candle} candle)? ${RULES}`;
}

/** A top mover: "Why is NVDA up 4.80% today (Dec 18, 2026)?" */
export function askMover(p: { ticker: string; name: string | null; changePct: number | null; date: string }): string {
  const t = plain(p.ticker);
  const who = p.name ? `${t} (${p.name})` : t;
  const move = p.changePct === null ? "moving" : `${p.changePct >= 0 ? "up" : "down"} ${Math.abs(p.changePct).toFixed(2)}%`;
  return `Why is ${who} ${move} today (${p.date})? ${RULES}`;
}

/** A What's moving line: "How does this affect my holdings? ..." */
export function askImpact(p: { text: string; source: string; market: string; date: string }): string {
  return `How does this affect my holdings? "${p.text}" (${p.source}). Market: ${p.market}, ${p.date}. ${RULES}`;
}

/** The alert card's "Ask for details". */
export function askAlert(p: { what: string; market: string; date: string }): string {
  return `${p.what} (${p.market}, ${p.date}). What is behind it and what should I know? ${RULES}`;
}

/** "Dec 18, 2026" for a YYYY-MM-DD date. */
export function longDate(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/**
 * The chart header's "Ask Falcon": the selected index's move today, or in its
 * last session when it has not traded today (a weekend, a holiday, before the open).
 */
export function askIndexMove(p: { market: string; changePct: number | null; date: string; today: boolean }): string {
  const v = p.changePct;
  if (p.today) {
    const move = v === null ? "moving" : `${v >= 0 ? "up" : "down"} ${Math.abs(v).toFixed(2)}%`;
    return `Why is the ${p.market} ${move} today (${p.date})? ${RULES}`;
  }
  return `Why did the ${p.market} move ${v === null ? "" : `${pct(v)} `}in its last session (${p.date})? ${RULES}`;
}

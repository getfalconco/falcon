/**
 * News processing: the three lines at the top of the processed-story card,
 * and the market-closed sentence.
 *
 *   1. What is new        the model's sentence (ProcessResult.brief), else the summary's first sentence
 *   2. The surprise       the model's sentence, else the verdict and the consensus comparison
 *   3. Who is affected    code: the affected companies (what the news
 *      and priced in      says for the story's own company, a summary and
 *                         not a forecast; linked companies get their role
 *                         only), and the primary's measured move since the
 *                         news against its sector ETF (never a number the
 *                         model wrote)
 *
 * Pure and client-safe (the card imports it).
 */

import type { MarketMove, ProcessResult } from "./types.ts";

export const MARKET_CLOSED_TEXT = "The news came while the market was closed; no reaction yet.";

/** No regular session has traded since the news (the result records it at processing time). Pure. */
export function marketClosedSinceNews(m: { sessionsSinceNews?: number | null }): boolean {
  return m.sessionsSinceNews === 0;
}

const pct = (x: number) => `${x > 0 ? "+" : x < 0 ? "-" : ""}${Math.abs(x * 100).toFixed(1)}%`;
const VERDICT: Record<string, string> = { above: "Above expectations", in_line: "In line with expectations", below: "Below expectations", mixed: "Mixed against expectations", no_expectation: "No expectations to compare with" };

/** Whether the primary's move is priced in, in one clause, from the measured move. Pure. */
export function pricedIn(r: Pick<ProcessResult, "market" | "affected" | "story">): string {
  const primary = r.affected.find((a) => a.link === "primary");
  const ticker = primary?.ticker ?? r.story.primary;
  if (!ticker) return "No primary company, so no price reaction is measured.";
  if (marketClosedSinceNews(r.market)) return "Not priced in yet: the market has not traded since the news.";
  const m: MarketMove | undefined = r.market.moves.find((x) => x.ticker === ticker);
  if (!m || m.status !== "ok" || m.abnormalReturn === null) return `${ticker}'s reaction is not measured (${m ? m.status.replace(/_/g, " ") : "no price"}).`;
  const a = m.abnormalReturn;
  const move = `${ticker} ${pct(a)} vs its sector (${m.etf}) since the ${m.refDate ?? "reference"} close`;
  const dir = primary?.direction;
  if (Math.abs(a) < 0.01) return `Little reaction so far: ${move}.`;
  if (dir === "positive" || dir === "negative") {
    const sameWay = (dir === "positive") === a > 0;
    return sameWay ? `At least partly priced in: ${move}, the way the news reads.` : `The market moved against what the news says: ${move}.`;
  }
  return `Moved since the news: ${move}.`;
}

/** "NTAP (news reads positive), LITE (supplier), and 2 more": a direction for the story's own company only. Pure. */
export function affectedText(r: Pick<ProcessResult, "affected">, max = 4): string {
  const reads = (d: string) => (d === "unclear" ? "news unclear" : `news reads ${d}`);
  const shown = r.affected.slice(0, max).map((a) => `${a.ticker} (${a.link === "primary" ? reads(a.direction) : a.role})`);
  const more = r.affected.length - shown.length;
  return shown.length ? `${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}` : "No company identified";
}

const firstSentence = (s: string) => (/^(.+?[.!?])(\s|$)/.exec(s.trim())?.[1] ?? s.trim());

/** The three lines. Pure. */
export function briefLines(r: ProcessResult): { label: string; text: string }[] {
  return [
    { label: "What is new", text: r.brief?.whatIsNew || firstSentence(r.summary) },
    { label: "The surprise", text: r.brief?.surprise || `${VERDICT[r.surprise.verdict] ?? r.surprise.verdict}. ${r.surprise.versusConsensus}` },
    { label: "Affected", text: `${affectedText(r)}. ${pricedIn(r)}` },
  ];
}

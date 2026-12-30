/** When a stock is asked about again: only when something happened since its last forecast. The reasons stay with us and are never in the question. Pure. */

import { CLOSE_ERRORS } from "./answer.ts";
import type { Item } from "./inputs.ts";
import type { Size } from "../projection.ts";

export type Why = "first" | "filing" | "news" | "results" | "price";
export type Changed = { title: string; link: string | null; date: string };
/** The last time that it was asked. `close` in the shares of today. */
export type Before = { day: string; close: number; items: readonly string[] };

/** Headlines that name something that can change what a company is worth. Everything else is no reason to ask. */
const IMPORTANT: readonly RegExp[] = [
  /\b(merger|merge with|acqui(?:re|res|red|sition)|takeover|buyout|to buy|go(?:es|ing) private|spin[- ]?off|strategic (?:review|alternatives))\b/i,
  /\b(bankruptcy|chapter 11|insolven\w+|going concern|defaults?|delist\w*|restat\w+|material weakness)\b/i,
  /\b(sues?|sued|lawsuit|verdict|court|judge|jury|antitrust|settle(?:s|d|ment)|investigat\w+|probe|subpoena|indict\w+|fraud|short[- ]seller)\b/i,
  /\b(FDA|approv(?:al|es|ed)|reject(?:s|ed)|clinical hold|phase (?:2|3|II|III)|recall(?:s|ed)?)\b/i,
  /\b(CEO|CFO|chief executive|chief financial officer)\b.*\b(steps? down|resign\w*|depart\w*|leav\w+|fired|ousted|replac\w+|names?|appoint\w*|retire\w*)\b|\b(names?|appoints?)\b.*\b(CEO|CFO)\b/i,
  /\b(guidance|outlook|forecast)\b.*\b(cut|cuts|raise[sd]?|lower\w*|withdr\w+|slash\w*)\b|\b(cuts?|raise[sd]?|lower\w*|withdr\w+|slash\w*)\b.*\b(guidance|outlook|forecast|dividend)\b|\bprofit warning\b/i,
  /\b(layoffs?|job cuts|strike|data breach|cyberattack|export (?:ban|controls?)|sanction\w*|tariffs?)\b/i,
];
export const isImportant = (headline: string): boolean => IMPORTANT.some((r) => r.test(headline));

/** The usual error of "the price stays" after 3 months: a move as large as that has used up what the last forecast knew. */
export const bigMove = (size: Size): number => CLOSE_ERRORS.months3[size];

/** The press release with the results comes days before the report itself (gather.ts names it so). */
const isSaid = (i: Item) => i.id.startsWith("release-");

/** Empty: nothing happened, and nobody is asked. */
export function whyAsk(before: Before | null, now: { day: string; close: number; size: Size; items: readonly Item[] }): { why: Why[]; changed: Changed[] } {
  if (!before) return { why: ["first"], changed: [] };
  if (now.day <= before.day) return { why: [], changed: [] };
  const had = new Set(before.items);
  const fresh = now.items.filter((i) => i.about === "company" && !had.has(i.id) && i.date >= before.day);
  const [results, filings, news] = [fresh.filter((i) => i.type === "results" || (i.type === "filing" && isSaid(i))), fresh.filter((i) => i.type === "filing" && !isSaid(i)), fresh.filter((i) => i.type === "news" && isImportant(String(i.data.headline)))];
  const moved = Math.abs(Math.log(now.close / before.close)) > Math.log(1 + bigMove(now.size));
  return {
    why: [...(results.length ? ["results" as const] : []), ...(filings.length ? ["filing" as const] : []), ...(news.length ? ["news" as const] : []), ...(moved ? ["price" as const] : [])],
    changed: [...results, ...filings, ...news].map(({ title, link, date }) => ({ title, link, date })),
  };
}

/**
 * Pure: the checks on the one phrase a model may write in Meet Falcon
 * (./meet.ts): the shared story of two to four holdings. Kept apart from
 * ./meet.ts so the browser never loads the advice rules' dependencies.
 */

import { adviceProblems } from "../first-look/write";
import { copyProblems } from "../../../../packages/engine/src/fund/copy.ts";
import { STORY_MIN_SHARE, type MeetHolding } from "./meet";

const norm = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");

export const STORY_MAX_WORDS = 14;
export const STORY_MAX_CHARS = 100;

/** Why the model's story phrase cannot be shown (empty when it passes). Pure. */
export function phraseProblems(phrase: string): string[] {
  const p = phrase.trim().replace(/\.+$/, "");
  const out: string[] = [];
  if (p.length < 6) out.push("too short");
  if (p.length > STORY_MAX_CHARS || p.split(/\s+/).length > STORY_MAX_WORDS) out.push("too long");
  if (/\d/.test(p)) out.push("a digit");
  if (/\b(one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|percent|half|third|quarter)\b/i.test(p)) out.push("a number in words");
  out.push(...copyProblems(p));
  if (/[!?;:"()]/.test(p)) out.push("punctuation");
  if (/[^\p{L}\s,'&/.-]/u.test(p)) out.push("an unexpected character");
  if (/\b(I|me|my|you|your|we|our)\b/i.test(p)) out.push("a pronoun");
  out.push(...adviceProblems(p));
  return out;
}

/** The phrase as shown: trimmed, no closing period, first letter lower case unless it starts a name. */
export function cleanPhrase(phrase: string): string {
  const p = phrase.trim().replace(/[.\s]+$/, "").replace(/\s+/g, " ");
  const [first = "", second = ""] = p.split(" ");
  // A name: two capitals ("US", "OPEC"), a name Falcon keeps, or the start of a longer name ("United States", "Federal Reserve", "Department of Defense").
  const keep =
    /^[A-Z]{2}/.test(first) ||
    /^(U\.S\.|China|Chinese|America|American|Europe|European|Japan|Taiwan|Fed|India|Russia|Pentagon|Congress)$/.test(first) ||
    /^[A-Z]/.test(second) ||
    /^[A-Z]\S* (of|for|on) [A-Z]/.test(p);
  return keep ? p : p.charAt(0).toLowerCase() + p.slice(1);
}

/** A story the model named, checked against the holdings: two to four held tickers, together at least STORY_MIN_SHARE, a clean phrase. Pure. */
export function checkStory(story: { tickers: unknown; phrase: unknown } | null, holdings: readonly MeetHolding[]): { tickers: string[]; phrase: string } | { problems: string[] } {
  if (!story) return { problems: ["no story"] };
  const byTicker = new Map(holdings.map((h) => [norm(h.ticker), h]));
  const tickers = Array.isArray(story.tickers) ? [...new Set(story.tickers.filter((t): t is string => typeof t === "string").map(norm))] : [];
  const problems: string[] = [];
  if (tickers.length < 2 || tickers.length > 4) problems.push("not two to four holdings");
  if (tickers.some((t) => !byTicker.has(t))) problems.push("a ticker that is not held");
  const share = tickers.reduce((s, t) => s + (byTicker.get(t)?.weight ?? 0), 0);
  if (share < STORY_MIN_SHARE) problems.push(`together under ${STORY_MIN_SHARE}%`);
  const phrase = typeof story.phrase === "string" ? story.phrase : "";
  problems.push(...phraseProblems(phrase));
  return problems.length ? { problems } : { tickers: tickers.map((t) => byTicker.get(t)!.ticker), phrase: cleanPhrase(phrase) };
}

/**
 * Copy rules for everything the fund's agents write (shown on the public
 * page): no em or en dashes, no middle dots, no emojis, no "AI magic"
 * labels; and no figure that code did not provide (facts.ts). Pure.
 */

import { FACT_TOKEN } from "./facts.ts";

const EM_DASH = /—/;
const EN_DASH = /–/;
const MIDDLE_DOT = /[·•∙]/;
const EMOJI = /\p{Extended_Pictographic}/u;
const AI_LABELS = /\b(AI[- ]powered|AI magic|magic(al)?ly|supercharge[ds]?|sparkles?)\b/i;

/** Copy rule breaks in a text. Pure. */
export function copyProblems(text: string): string[] {
  const out: string[] = [];
  if (EM_DASH.test(text)) out.push("em dash");
  if (EN_DASH.test(text)) out.push("en dash");
  if (MIDDLE_DOT.test(text)) out.push("middle dot");
  if (EMOJI.test(text)) out.push("emoji");
  if (AI_LABELS.test(text)) out.push("AI label");
  return out;
}

/** Fixes copy rule breaks that have one safe fix (dashes, dots, emojis). Pure. */
export function cleanCopy(text: string): string {
  return text
    .replace(/(\d)\s*–\s*(\d)/g, "$1 to $2")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s*[·•∙]\s*/g, ", ")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

/**
 * Figures that are identifiers, not data: filing forms, fiscal periods,
 * years, dates, times of day, index names, ordinals, fact tokens.
 */
const ALLOWED = [
  /\b(?:19|20)\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?/g,
  /\b(?:doc|run|msg|wake|trade|slot|nav|doc_exec)_[A-Za-z0-9_]+\b/g,
  /\b(?:news|filing|quote|bars|fred|price|earnings|macro|historical_events|news_outcomes):[\w.:^=-]+/g,
  /\b\d{1,3}-(?:year|yr|month|week|day|session|hour|minute)s?\b/gi,
  /\b(?:1|5|10|20) sessions?\b/g,
  /\b(?:8-K|10-K|10-Q|20-F|40-F|6-K|S-1|S-3|S-4|F-1|424B\d|13D|13G|13F|DEF 14A|Form [345]|SC 13[DG]|11-K|N-CSR)(?:\/A)?\b/gi,
  /\b(?:Q[1-4]|[1-4]Q|H[12]|FY ?\d{2,4}|F[1-4]Q\d{2}|[1-4]Q\d{2,4}|Q[1-4] ?\d{4}|CY ?\d{2,4})\b/g,
  /\b(?:S&P ?500|S&P ?400|S&P ?600|Russell ?[123]000|Nasdaq[- ]100|Dow 30|MSCI \w+)\b/gi,
  /\b(?:19|20)\d{2}-\d{2}-\d{2}\b/g,
  /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.? \d{1,2}(?:st|nd|rd|th)?\b/g,
  /\b\d{1,2}(?::\d{2})\s?(?:a\.?m\.?|p\.?m\.?|AM|PM|ET)?\b/g,
  /\b(?:19|20)\d{2}s?\b/g,
  /\b\d{1,2}(?:st|nd|rd|th)\b/g,
  /\b[A-Z]{1,5}\d{1,2}[A-Z]?\b/g,
];

const NUMBER = /[-+]?\$?\d[\d,]*(?:\.\d+)?\s?(?:%|bps|bp|pp|x\b|[kKmMbB]n?\b|billion|million|thousand)?/g;

/**
 * Figures in a text that no fact or quoted source backs: fact tokens,
 * identifiers (ALLOWED) and passages in double quotes that appear verbatim
 * in a source text are removed first. Returns each offending figure once.
 */
export function unsourcedNumbers(text: string, sourceTexts: readonly string[] = []): string[] {
  let t = text.replace(FACT_TOKEN, " ");
  const haystack = sourceTexts.join("\n").toLowerCase();
  t = t.replace(/["“]([^"”]{3,400})["”]/g, (m, inner: string) => (haystack.includes(inner.toLowerCase()) ? " " : m));
  for (const re of ALLOWED) t = t.replace(re, " ");
  const out = new Set<string>();
  for (const m of t.matchAll(NUMBER)) {
    const s = m[0].trim();
    if (/^[-+]?\d$/.test(s)) continue; // a single digit ("2 analysts", "one of 3 ideas") is a count, not data
    out.add(s);
  }
  return [...out];
}

import { htmlBlocks, lastSentenceEnd } from "../news/filings";

/**
 * The stock page's description paragraph (Overview > Info): the opening of
 * the business section of the company's latest annual report on EDGAR,
 * verbatim, trimmed at a sentence end. Item 1 "Business" of a 10-K, or Item
 * 4.B "Business Overview" of a 20-F. Headings, the table of contents, the
 * forward-looking statements notice and "references to we / us" lines are
 * skipped. No rewriting. Pure; lib/stock/description-server.ts fetches.
 */

export const ANNUAL_FORMS = ["10-K", "10-KT", "20-F"] as const;
/** Bytes read from the main document: past the inline XBRL header and the table of contents (the business section starts within the first 1.3 MB of the largest reports). */
export const ANNUAL_READ_BYTES = 3_000_000;
export const MIN_WORDS = 60;
export const MAX_WORDS = 120;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Where the business section starts and what ends it, per form. */
function sectionMarks(form: string): { start: (b: string, next: string | undefined) => boolean; stop: RegExp } {
  if (/^20-F/i.test(form)) {
    return {
      start: (b) => b.length < 90 && /^(item\s*4\.?\s*)?(b\.?\s*)?business overview\b/i.test(b),
      stop: /^((item\s*4\.?\s*)?c\.?\s*organi[sz]ational structure|item\s*4a\b|item\s*5\b)/i,
    };
  }
  return {
    // "Item 1. Business", "Item 1. Business Description" (Berkshire), "Items 1 and 2. Business and Properties", or "Item 1." then "Business".
    start: (b, next) =>
      b.length < 70 &&
      (/^items?\s*1\s*((and|&)\s*2\s*)?[.:\-–—]?\s*business(\s+(description|overview|and properties))?\.?$/i.test(b) ||
        (/^items?\s*1\s*((and|&)\s*2\s*)?[.:]?$/i.test(b) && /^business(\s+(description|overview|and properties))?\.?$/i.test(next ?? ""))),
    stop: /^item\s*(1a|1b|1c|2)\b/i,
  };
}

/** Lines that are not the description: notices about terms, forward-looking statements, cross references. */
const BOILERPLATE =
  /forward[- ]looking|safe harbor|unless (otherwise indicated|the context)|the terms ["“]|references (in this|to) ["“]?(we|us|our|the company|the firm)|as used in this|in this (annual )?report[^.]{0,40}(we|us|our|the terms)|(we|us|our)["”]?,? ["“]?(us|our)["”]? (and|or) ["“]?(our|the company)|^see\b|^refer to\b|incorporated (herein )?by reference|table of contents/i;

const SENTENCE_END = /[.!?]["”’)]?$/;

/** A line that reads as prose: a sentence or more, mostly words rather than figures. */
function prose(b: string): boolean {
  const n = words(b);
  if (n < 10 || !SENTENCE_END.test(b)) return n >= 18 && b.length >= 120 && /[a-z,;]$/.test(b);
  const digits = (b.match(/\d/g) ?? []).length;
  return digits / b.length < 0.08 && !/^[•●▪·\-–]/.test(b);
}

/** Lines that a page break or a hard wrap split mid-sentence, joined back (a long line that ends without a full stop runs on). */
function joinBroken(blocks: string[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    if (prev && prev.length >= 70 && !SENTENCE_END.test(prev) && !/:$/.test(prev) && /^[a-z(“"0-9A-Z]/.test(b)) out[out.length - 1] = `${prev} ${b}`;
    else out.push(b);
  }
  return out;
}

/** Clip to at most `max` words at a sentence end; null when no sentence ends that early. Pure. */
export function clipAtSentence(text: string, max = MAX_WORDS): string | null {
  const t = text.trim();
  if (words(t) <= max && /[.!?]["”’)]?$/.test(t)) return t;
  const m = new RegExp(`^(\\S+\\s+){${max - 1}}\\S+`).exec(t);
  const limit = m ? m[0].length : t.length;
  const end = lastSentenceEnd(t, limit);
  return end > 0 ? t.slice(0, end).trim() : null;
}

/**
 * The business section's opening paragraphs, verbatim: whole paragraphs until
 * at least MIN_WORDS, clipped to MAX_WORDS at a sentence end. null when the
 * section or a prose paragraph in it is not found. Pure.
 */
export function businessDescription(html: string, form: string): string | null {
  const blocks = htmlBlocks(html);
  const { start, stop } = sectionMarks(form);
  for (let i = 0; i < blocks.length; i++) {
    if (!start(blocks[i]!, blocks[i + 1])) continue;
    // The table of contents lists the next item right away; the real heading has paragraphs before it.
    const section: string[] = [];
    for (let j = i + 1; j < blocks.length && j < i + 400; j++) {
      if (stop.test(blocks[j]!)) break;
      section.push(blocks[j]!);
    }
    // Whole paragraphs in order; a subheading ends the opening once it has 30 words (Apple's "Products").
    let text = "";
    let gap = false;
    for (const b of joinBroken(section)) {
      if (!prose(b) || BOILERPLATE.test(b)) {
        if (text) gap = true;
        continue;
      }
      if (text && gap && words(text) >= 30) break;
      text = text ? `${text} ${b}` : b;
      if (words(text) >= MIN_WORDS) break;
    }
    if (!text) continue;
    const clipped = clipAtSentence(text);
    if (clipped && words(clipped) >= 15) return clipped;
  }
  return null;
}

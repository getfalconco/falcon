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

/** A line that reads as prose: a sentence or more, mostly words rather than figures (a footnote marker or a missing last full stop is allowed once a sentence has ended). */
function prose(b: string): boolean {
  const n = words(b);
  if (n < 10) return false;
  if (!SENTENCE_END.test(b) && !(n >= 18 && /[.!?]["”’)]?\s+["“(]?[A-Z]/.test(b))) return false;
  const digits = (b.match(/\d/g) ?? []).length;
  return digits / b.length < 0.08 && !/^[•●▪·\-–]/.test(b);
}

/** Lines that a page break or a hard wrap split mid-sentence, joined back (a long line that ends without a full stop runs on). */
function joinBroken(blocks: string[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    // Runs on: the next line starts in lower case or with a bracket or quote, or the line breaks after a lower-case word or comma.
    const runsOn = /^[a-z(“"0-9]/.test(b) || (/[a-z,;]$/.test(prev ?? "") && /^[A-Z]/.test(b));
    if (prev && prev.length >= 70 && !SENTENCE_END.test(prev) && !/:$/.test(prev) && runsOn) out[out.length - 1] = `${prev} ${b}`;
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

/** Words whose period does not end a sentence ("Inc.", "U.S.", "e.g."). */
const ABBREVIATION = /(?:^|[\s(])(inc|corp|co|ltd|llc|plc|mr|mrs|ms|dr|st|no|nos|vs|jr|sr|approx|fig|ex|u\.s|l\.p|n\.v|s\.a|e\.g|i\.e|[a-z])\.$/i;

/** A paragraph's sentences, verbatim. Pure. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/[.!?]["”’)]?(?=\s+["“‘(]?[A-Z0-9$]|\s*$)/g)) {
    if (m[0][0] === "." && ABBREVIATION.test(text.slice(Math.max(0, m.index! - 8), m.index! + 1))) continue;
    const end = m.index! + m[0].length;
    const s = text.slice(from, end).trim();
    if (s) out.push(s);
    from = end;
  }
  // A trailing piece with no full stop (a line cut by a footnote) is left out.
  const rest = text.slice(from).trim();
  if (rest && !out.length) out.push(rest);
  return out;
}

/** Defined-term parentheticals about the company itself: (together with our subsidiaries, "we," "our" or the "Company"). */
function definesCompany(sentence: string): boolean {
  for (const m of sentence.matchAll(/\(([^()]*)\)/g)) {
    const inner = m[1]!;
    if (/[“"][^”"]{1,40}[”"]/.test(inner) && /\b(we|us|our|company|firm|registrant|group|corporation|partnership|issuer)\b/i.test(inner)) return true;
    if (/^the (company|firm|registrant|group)$/i.test(inner.trim())) return true;
  }
  return false;
}

/**
 * Legal boilerplate rather than a description of the business: where and how
 * the company is incorporated, "together with its subsidiaries", "referred
 * to as", and sentences that define the company's own terms. Pure.
 */
export function isBoilerplateSentence(sentence: string): boolean {
  return (
    /\b(a|an)\s+(Delaware|Nevada|Maryland|New York|California|Texas|Florida|Washington|Ohio|Pennsylvania|Massachusetts|New Jersey|Minnesota|Virginia|Georgia|Illinois|Michigan|Colorado|Utah|Oregon|Wisconsin|Indiana|North Carolina|Tennessee|Missouri|Connecticut|Cayman Islands|British Virgin Islands|Bermuda|Marshall Islands|Puerto Rico|Irish|Dutch|Luxembourg|Jersey)\s+(corporation|limited liability company|limited partnership|exempted company|statutory trust|public limited company|company)\b/.test(sentence) ||
    /\bincorporated (in|under)\b|\borganized under the laws\b|\bunder the laws of\b|\bformed under\b/i.test(sentence) ||
    /\btogether with (its|our|their|the) (\S+ ){0,3}subsidiaries\b/i.test(sentence) ||
    /\breferred to (herein |collectively |hereinafter )?as\b|\bherein(after)?\b/i.test(sentence) ||
    definesCompany(sentence) ||
    /\bwww\.|\b(internet|web) ?site\b|\bfree of charge\b|\binvestor relations\b|\bForm (10-K|10-Q|8-K|20-F)\b|\bSecurities and Exchange Commission\b|^a reference to\b|\bprincipal executive offices?\b/i.test(sentence) ||
    BOILERPLATE.test(sentence)
  );
}

/** Where and how the company is incorporated, its address, its filings, its website. */
const LEGAL_FACTS =
  /\bincorporated (in|under)\b|\borganized under the laws\b|\bunder the laws of\b|\bformed under\b|\b(a|an)\s+(Delaware|Nevada|Maryland|New York|California|Texas|Florida|Washington|Ohio|Pennsylvania|Massachusetts|New Jersey|Minnesota|Virginia|Georgia|Illinois|Michigan|Colorado|Utah|Oregon|Wisconsin|Indiana|North Carolina|Tennessee|Missouri|Connecticut|Cayman Islands|British Virgin Islands|Bermuda|Marshall Islands|Puerto Rico|Irish|Dutch|Luxembourg|Jersey)\s+(corporation|limited liability company|limited partnership|exempted company|statutory trust|public limited company|company)\b|\bprincipal executive offices?\b|\btelephone\b|\bwww\.|\b(internet|web) ?site\b|\bForm (10-K|10-Q|8-K|20-F)\b|\bSecurities and Exchange Commission\b/i;

/** A paragraph that opens with one segment of the business ("The G&NS segment includes..."): not a description of the company. */
const SEGMENT_LEAD = /^(the|our)\s+(\S+\s+){0,5}(segment|segments|reportable segment|division)\b/i;

/**
 * The business section's opening, verbatim: its first run of paragraphs
 * (up to the first subheading once it has 30 words), boilerplate sentences
 * and segment paragraphs left out, sentences until at least MIN_WORDS,
 * clipped to MAX_WORDS at a sentence end. When only a boilerplate sentence
 * says what the company is, that sentence alone. null when nothing in that
 * opening describes the business (the paragraph is then hidden). Pure.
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
    const kept: string[] = [];
    // A boilerplate sentence that still says what the company is ("The Walt Disney Company, together with ..., is a diversified worldwide entertainment company"): shown only when nothing else in the opening describes the business.
    let fallback: string | null = null;
    let started = false;
    let gap = false;
    for (const b of joinBroken(section)) {
      if (BOILERPLATE.test(b)) continue;
      if (!prose(b)) {
        if (started) gap = true;
        continue;
      }
      if (gap) {
        // A subheading ends the opening (Apple's "Products"), unless the opening has under 30 words of description.
        const n = words(kept.join(" "));
        if (n === 0 || n >= 30) break;
      }
      started = true;
      gap = false;
      const parts = sentences(b);
      if (!kept.length && SEGMENT_LEAD.test(parts[0] ?? "")) continue;
      for (const sentence of parts) {
        if (isBoilerplateSentence(sentence)) {
          // Only a naming clause may make it boilerplate: not incorporation, an address, filings or a website.
          if (!fallback && /\b(is|are) (a|an|the|one of)\b/.test(sentence) && words(sentence) >= 12 && !LEGAL_FACTS.test(sentence) && !BOILERPLATE.test(sentence)) fallback = sentence;
          continue;
        }
        // With the sentence before it left out, an opening that points back ("The most important of these...") has nothing to point to.
        if (!kept.length && /^((these|this|it|they|such)\b|[^,]{0,40}\bof these\b)/i.test(sentence)) continue;
        kept.push(sentence);
      }
      if (words(kept.join(" ")) >= MIN_WORDS) break;
    }
    if (!kept.length && fallback) kept.push(fallback);
    if (!kept.length) {
      if (started) return null;
      continue;
    }
    const clipped = clipAtSentence(kept.join(" "));
    if (clipped && words(clipped) >= 15) return clipped;
    if (started) return null;
  }
  return null;
}

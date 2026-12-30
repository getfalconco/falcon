/** Reading a filing's main document: its items, dates and sentences. Pure. */

import { nyTime } from "../../shared/edgar.ts";

/* ------------------------------------------------------------------ items */

/** "Item 5.02 ...", also behind a section heading ("Section 5 - Corporate Governance Item 5.02"). */
const ITEM_HEAD = /^(?:section\s*\d\b.{0,90}?)?item\.?\s*(\d)\s?\.\s?(\d{2})\b/i;
const END = /^signatures?\.?$|^pursuant to the requirements of the securities exchange act/i;

/** Item number -> its paragraphs, heading left in. A document with several items has them all. */
export function itemSections(blocks: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let item: string | null = null;
  for (const b of blocks) {
    if (item && END.test(b)) {
      if ([...out.values()].some((ps) => ps.some((p) => p.length > (ITEM_HEAD.test(p) ? 300 : 40)))) break;
      // Only headings so far: this was a table of contents.
      item = null;
      continue;
    }
    const head = ITEM_HEAD.exec(b);
    if (head && !/^item\.?\s*\d\.\d{2}\s+(?:of|above|below|is|and is)\b/i.test(b)) {
      item = `${head[1]}.${head[2]}`;
      if (!out.has(item)) out.set(item, []);
    }
    if (item) out.get(item)!.push(b);
  }
  return out;
}

/** The section's text without its headings. When it only points at another item ("set forth in Item 1.01 ... is incorporated"), that item's text follows. */
export function itemText(sections: ReadonlyMap<string, readonly string[]>, item: string, title: string): string[] {
  let own = body(sections.get(item) ?? [], title);
  // "Item 1.01 ... Item 2.03 ..." as one double heading: the text is under the second.
  if (!own.length) {
    const keys = [...sections.keys()];
    const next = keys[keys.indexOf(item) + 1];
    if (next && next !== "9.01") own = body(sections.get(next)!, "");
  }
  if (own.join(" ").length >= 700) return own;
  const pointed = [...new Set([...own.join(" ").matchAll(/items?\s*(\d\.\d{2})/gi)].map((m) => m[1]!))].filter((i) => i !== item && i !== "9.01" && sections.has(i));
  const refers = /\b(see|incorporated|set forth|described|disclosed|included|contained)\b/i.test(own.join(" "));
  return refers ? [...own, ...pointed.flatMap((i) => body(sections.get(i)!, ""))] : own;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Paragraphs without the item heading; text on the heading's own line stays. */
function body(paras: readonly string[], title: string): string[] {
  const t = words(title);
  return paras.flatMap((p, i) => {
    const m = ITEM_HEAD.exec(p);
    if (!m) return i <= 2 && t && t.startsWith(words(p)) ? [] : [p];
    let rest = p.slice(m[0].length).replace(/^[\s.:–—-]+/, "");
    if (rest.length <= 260 && !/[.]\s+\S.{40,}/.test(rest)) return [];
    // "Departure of Directors ...; Compensatory Arrangements of Certain Officers. On December 18, ..."
    const cut = /^[^.]{5,260}\.\s+(?=[A-Z("“])/.exec(rest);
    if (cut) rest = rest.slice(cut[0].length);
    return [rest];
  });
}

/* ------------------------------------------------------------------ sentences */

const ABBREVIATION = /(?:^|[\s("“])(?:inc|corp|co|ltd|no|nos|mr|mrs|ms|dr|jr|sr|vs|st|approx|sec|e\.g|i\.e|u\.s|u\.k|(?:[a-z]\.)+[a-z]|n\.v|s\.a|l\.p|n\.a|d\.c|p\.m|a\.m|ph\.d|m\.d|plc|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|[a-z])\.["”’)]*$/i;

/** Sentences of one paragraph, word for word. */
export function splitSentences(para: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of para.matchAll(/[.!?]["”’)]*\s+(?=["“‘(]?[A-Z0-9$•])/g)) {
    const end = m.index! + m[0].trimEnd().length;
    if (ABBREVIATION.test(para.slice(Math.max(from, end - 12), end))) continue;
    out.push(para.slice(from, end).trim());
    from = m.index! + m[0].length;
  }
  const last = para.slice(from).trim();
  if (last) out.push(last);
  return out;
}

export const sentencesOf = (paras: readonly string[]): string[] => paras.flatMap(splitSentences);

/* ------------------------------------------------------------------ said, or only possible */

/** The whole sentence is a condition, a definition, a contract's recital or a disclaimer; "(ii) and" may stand before its first word. */
const POSSIBLE = new RegExp(
  String.raw`^(?:[(]?[a-z0-9]{1,4}[).]\s+|[•●▪]\s*)?(?:(?:and|or|but|however|accordingly|therefore|in addition|additionally),?\s+)?(?:if|unless|in the event|in case|should (?:the|we|any|our)|upon (?:the |an |any )?(?:occurrence|event|failure))\b` +
    String.raw`|^["“][^"”]{2,80}["”] (?:means|shall mean|has the meaning|refers to)\b|^risk factors?\b|["“]risk factors|\brisk factors? (?:include|section|described|discussed|set forth|contained|identified)\b|\brisks and uncertainties\b|\bno assurances?\b|\bcannot (?:assure|guarantee|predict|be certain)\b|\bactual results\b.{0,80}\bdiffer\b|^whereas\b`,
  "i",
);
/** A contract's own terms, to the end of the sentence: when it may end, what a side may ask for. */
const TERMS = /\b(?:may|can|shall|will) (?:also )?(?:be )?terminated?\b[^.]{0,80}\b(?:by|if|upon|prior to|at any time|in the event)\b[\s\S]*|\bterminates? (?:automatically )?(?:upon|if|on the earl)[\s\S]*|\b(?:has|have|had|with) the (?:right|option)\b[^.]{0,120}\bto (?:terminate|require|redeem|convert)\b[\s\S]*|\b(?:events? of default|termination events?|lapse events?) (?:include|means?)\b[\s\S]*/i;
/** A clause that says what may happen, with its "(i) ...; (ii) ..." list. "If any" and "if thought fit, approve" are figures of speech. */
const CONDITION = /(?<!\b(?:as|even) )\b(?:if(?! (?:any|applicable|necessary|required|thought fit|deemed)\b)|unless|in the event|in case|upon the occurrence|whether)\b(?:[^;]|;(?=\s*(?:and |or )?\())*/gi;
/** Small letters only: "May 4" is a date. */
const MODAL = /\b(?:may|might|could)\b[^,;]*/g;

/** The part of a sentence that says something happened: conditions, contract terms, definitions and risks are cut. Empty when no statement is left. */
export function reported(sentence: string): string {
  if (POSSIBLE.test(sentence)) return "";
  const said = sentence.replace(TERMS, " ").replace(CONDITION, " ").replace(MODAL, " ").trimEnd();
  return said.length < sentence.length && said.length < 30 ? "" : said;
}

const POINTER = /^(?:the )?(?:information|disclosure|text)s? (?:set forth|contained|included|required|provided|in|under|regarding|disclosed|described|and)\b|^(?:reference is made|see item|to the extent required|as previously (?:disclosed|reported|announced))\b|\bis (?:hereby )?incorporated (?:herein )?by reference\b|\bshall not be deemed\b|\bnot (?:purport to be )?(?:complete|a complete)\b|\bforward[- ]looking\b|^\(?[a-z0-9]{1,3}[).]?$/i;

/** One sentence copied from the text: the first that has `quote`'s words, else the first real one; history (only years before `year`) and mere conditions come last. Null when there is none. */
export function evidence(paras: readonly string[], quote?: RegExp, year = 0): string | null {
  const all = sentencesOf(paras).filter((s) => s.length >= 40);
  const old = (s: string) => { const ys = [...s.matchAll(/\b(?:19|20)\d{2}\b/g)].map((m) => Number(m[0])); return ys.length > 0 && Math.max(...ys) < year; };
  const plain = all.filter((s) => !POINTER.test(s));
  const recent = plain.filter((s) => !old(s));
  const told = recent.filter((s) => reported(s));
  const real = told.length ? told : recent.length ? recent : plain;
  return (quote && real.find((s) => quote.test(s))) ?? real[0] ?? all[0] ?? null;
}

/* ------------------------------------------------------------------ dates */

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DATE = /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*((?:19|20)\d{2})\b|\b(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2})\b|\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/i;

/** The first date of a text as YYYY-MM-DD, or null. */
export function firstDate(text: string): string | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const [y, mo, d] = m[1] ? [Number(m[3]), MONTHS.findIndex((x) => x.startsWith(m[1]!.toLowerCase().slice(0, 3))) + 1, Number(m[2])] : m[4] ? [Number(m[6]), Number(m[4]), Number(m[5])] : [Number(m[7]), Number(m[8]), Number(m[9])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCMonth() === mo - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
}

/** The dates of what a sentence tells ("On June 16, 2026, ..."), up to `day`; not its deadlines and record dates ("until", "as of"). */
function toldDates(sentence: string, day: string): string[] {
  return [...sentence.matchAll(/\bon (?=[A-Z][a-z]{2})/gi)].map((m) => firstDate(sentence.slice(m.index!, m.index! + 25))).filter((d): d is string => d !== null && d <= day);
}
/** The latest day a sentence tells about, or null. */
export const toldDay = (sentence: string, day: string): string | null => toldDates(sentence, day).sort().at(-1) ?? null;
/** The sentence opens with a day, and all it tells happened more than `days` before `day`: history. */
export function toldLongAgo(sentence: string, day: string, days: number): boolean {
  if (toldDay(sentence.slice(0, 160), day) === null) return false;
  const last = toldDay(sentence, day);
  return last !== null && Date.parse(day) - Date.parse(last) > days * 86_400_000;
}

/** An 8-K cover's "Date of Report (Date of earliest event reported)": the tagged value, else the cover's text. */
export function coverDate(html: string, blocks: readonly string[]): string | null {
  const tag = /<ix:nonNumeric\b[^>]*\bname="dei:DocumentPeriodEndDate"[^>]*>([\s\S]{0,600}?)<\/ix:nonNumeric>/i.exec(html);
  if (tag) {
    const d = firstDate(tag[1]!.replace(/<[^>]+>/g, "").replace(/&nbsp;|&#160;|&#xa0;/gi, " "));
    if (d) return d;
  }
  const cover = blocks.slice(0, 80);
  const at = cover.findIndex((b) => /date of (?:the )?(?:report|earliest event)/i.test(b));
  if (at === -1) return null;
  for (const i of [at, at - 1, at + 1, at - 2, at + 2]) {
    const d = firstDate(cover[i] ?? "");
    if (d) return d;
  }
  return null;
}

/** New York midnight at the start of a date. */
export const dayStartMs = (ymd: string): number => {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  return nyTime(y, m, d).getTime();
};

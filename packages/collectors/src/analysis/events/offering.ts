/**
 * Prospectuses and registrations: is the company itself offering new shares?
 * Read from the prospectus cover. Debt, preferred stock, at-the-market
 * programs, resales by holders and paper supplements are told apart by their
 * cover wording; what is none of these is unsorted. Pure.
 */

import { firstDate, sentencesOf } from "./text.ts";

const COVER_CHARS = 5_000;
const SHARES = /\b(?:common (?:stock|shares|units)|ordinary shares|class [a-c] (?:common|ordinary|units)|american depositary shares|ADSs?|subordinate voting shares|pre-funded warrants)\b/i;
const DEBT = /\b(?:notes|bonds|debentures|debt securities|medium-term|certificates of deposit|trust preferred)\b/i;
const PREFERRED = /\bpreferred (?:stock|shares|units)\b/i;
const ATM = /\bat[- ]the[- ]market\b|\bATM\b|\b(?:sales|equity distribution|open market sale\S*) agreement\b/i;
const SUPPLEMENT = /\bsupplement no\. ?\d+|\bsupplements? and amends?\b|\b(?:being filed|purpose of this) .{0,120}\b(?:update|supplement|amend)|\battached to this (?:prospectus )?supplement\b/i;
const RESALE = /\bresales?\b|\bselling (?:stock|share|security|unit|warrant)?-?holders?\b|\bwe (?:will|are) not (?:receive|selling)\b/i;
const EXCHANGE = /\b(?:offer to exchange|merger consideration|in exchange for each|proxy statement|dividend reinvestment|stock purchase plan)\b/i;
const PRIMARY = /\b(?:we are|is|are) (?:hereby )?(?:offering|selling)\b|\bwe (?:may|will) (?:offer|issue)\b|\brelates to the (?:offer(?:ing)?(?: and sale)?|sale|issuance)\b|\bprimary offering\b|\bpublic offering of\b/i;

export type OfferingVerdict = { kind: "offering" | "unsorted"; sentence: string | null } | { kind: "drop"; why: string };

/** The prospectus cover: past the registration statement's own cover page, and at most COVER_CHARS long. */
export function prospectusCover(form: string, blocks: readonly string[]): string[] {
  let from = 0;
  if (/^[SF]-1/.test(form)) {
    const at = blocks.findIndex((b, i) => i > 15 && i < 400 && /^(?:the information (?:contained )?in this (?:preliminary )?prospectus|subject to completion|(?:preliminary )?prospectus\b)/i.test(b));
    if (at > 0) from = at;
  }
  const out: string[] = [];
  let n = 0;
  for (const b of blocks.slice(from)) {
    out.push(b);
    n += b.length;
    if (n > COVER_CHARS) break;
  }
  return out;
}

export function judgeOffering(form: string, blocks: readonly string[]): OfferingVerdict {
  const cover = prospectusCover(form, blocks);
  const text = cover.join("\n");
  const at = (re: RegExp) => { const i = text.search(re); return i === -1 ? Infinity : i; };
  if (at(SUPPLEMENT) < 2_500) return { kind: "drop", why: "Supplement to an earlier prospectus: no new offering." };
  if (at(EXCHANGE) < 2_500) return { kind: "drop", why: "Shares or notes for an exchange, merger or purchase plan: not a cash offering." };
  if (at(DEBT) < at(SHARES)) return { kind: "drop", why: "Debt offering." };
  if (at(PREFERRED) < at(SHARES)) return { kind: "drop", why: "Preferred stock offering." };
  if (at(ATM) < Infinity) return { kind: "drop", why: "At-the-market program: shares may be sold bit by bit, or not at all." };
  const all = sentencesOf(cover);
  const ours = all.find((s) => PRIMARY.test(s) && !/\bselling (?:stock|share|security|unit)?holders?\b|\bresale\b/i.test(s) && SHARES.test(s));
  if (at(RESALE) < Infinity && !(ours && /\bwe are (?:hereby )?(?:offering|selling)\b/i.test(ours))) return { kind: "drop", why: "Resale by holders: the company sells no new shares." };
  if (ours) return { kind: "offering", sentence: ours };
  return { kind: "unsorted", sentence: all.find((s) => SHARES.test(s) && s.length >= 40) ?? null };
}

/** The date a prospectus gives itself, or null. An older date than `from` is that of the base prospectus printed with it. */
export function prospectusDate(blocks: readonly string[], from = ""): string | null {
  for (const b of blocks.slice(0, 400)) {
    const m = /\b(?:the date of this (?:preliminary )?prospectus(?: supplement)? is|(?:prospectus(?: supplement)?|supplement) (?:is )?dated(?: as of)?:?|subject to completion,? dated|as filed with the (?:u\.s\. )?securities and exchange commission on)\s*(.{6,30})/i.exec(b) ?? /^((?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}, \d{4})\.?$/i.exec(b);
    // "(To prospectus dated March 4, 2026)" is the older base prospectus.
    if (m && !/\bto (?:the )?prospectus dated/i.test(b)) {
      const d = firstDate(m[1]!);
      if (d && d >= from) return d;
    }
  }
  return null;
}

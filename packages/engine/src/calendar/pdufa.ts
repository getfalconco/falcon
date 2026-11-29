/**
 * FDA decision dates (PDUFA goal or target action dates) as companies
 * disclose them in their own SEC filings: 8-K press releases (EX-99.1),
 * 10-Q, 10-K and 6-K text. The FDA publishes no calendar of pending
 * applications, so every date here is company-disclosed and carries the
 * filing it came from.
 *
 *   "assigned a PDUFA target action date of February 28, 2027"
 *   "with a February 28, 2027, Prescription Drug User Fee Act (“PDUFA”) goal date"
 *   "extended the PDUFA target action date ... from August 22, 2026 to November 22, 2026"  (only the new date)
 *
 * A date counts when a PDUFA phrase is within PHRASE_GAP characters of it and
 * the text around is not about the user-fee law itself (reauthorization,
 * PDUFA VII). The drug is read from the words before the date ("NDA for
 * AD109", "approval of bezuclastinib", "the Anaphylm NDA", "BBP-418 for
 * LGMD2I/R9 has a ... PDUFA date"); null when none is clear.
 *
 * Pure: no fs, no network, no clock.
 */

import { allDayEvent, slug, type MarketEvent } from "./events.ts";

export type PdufaMention = { date: string; drug: string | null; quote: string };

/** Characters allowed between a PDUFA phrase and its date. */
export const PHRASE_GAP = 90;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DATE = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sept?\.?|Oct\.?|Nov\.?|Dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g;
const PHRASE = /PDUFA|Prescription\s+Drug\s+User\s+Fee\s+Act|target\s+action\s+date|goal\s+(?:action\s+)?date/gi;
const LAW = /reauthori[sz]|PDUFA\s+(?:V|VI|VII|VIII)\b|user\s+fee\s+(?:program|legislation|provisions)|PDUFA\s+fees?\b|annual\s+(?:program\s+)?fee/i;

const iso = (mon: string, d: string, y: string) => {
  const m = MONTHS.findIndex((x) => x.startsWith(mon.toLowerCase().replace(/\.$/, "").slice(0, 3))) + 1;
  const day = Number(d);
  return m >= 1 && day >= 1 && day <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}` : null;
};

const STOP = new Set(
  "the a an its our their this that which such fda nda bla snda sbla maa u.s us approval approvals potential review treatment patients adults use filing filings application applications submission resubmission designed exclusivity priority accelerated standard label labeling expanded full conditional marketing supplemental new drug drugs biologics license company program product candidate indication data study trial phase date dates target goal action pdufa prescription user fee act"
    .split(" "),
);
/** INN-style endings of generic drug names (bezuclastinib, lorundrostat, povetacicept). */
const INN = /(?:mab|nib|cept|stat|tide|vir|cel|gene|parin|lisib|ciclib|afil|sartan|gliflozin|xaban|zole|tropin|plex|lukast|navir|ast|ant|ine|ide|one|ol|in|il|an|ib|ix|ex)$/i;

/** A drug name candidate, cleaned; null when it is a common word or an indication acronym. Pure. */
export function cleanDrug(s: string | undefined): string | null {
  if (!s) return null;
  const t = s.replace(/[™®©*]/g, "").replace(/\s+/g, " ").trim().replace(/[,;:.]+$/, "");
  if (t.length < 3 || t.length > 40 || !/[A-Za-z]/.test(t)) return null;
  const first = t.toLowerCase().split(" ")[0]!;
  if (STOP.has(t.toLowerCase()) || STOP.has(first)) return null;
  // A code (AD109, BBP-418, MR-107A-02), a brand (Anaphylm, Quimilza) or an INN (lorundrostat); not an indication acronym (GIST, IgAN).
  const code = /\d/.test(t) || /-/.test(t);
  const brand = /^[A-Z][a-z]{3,}/.test(t) || /^[A-Z]{6,}$/.test(t.split(" ")[0]!);
  const inn = /^[a-z]{6,}$/.test(first) && INN.test(first);
  return code || brand || inn ? t : null;
}

const NAME = String.raw`([A-Za-z][A-Za-z0-9-]{2,}(?:\s+(?:GR|HD|XR|ER|SR|CR|LA|IV|SC)\b)?)`;
const AFTER = new RegExp(String.raw`^,?\s*(?:for|of)\s+(?:the\s+|its\s+|our\s+)?(?:(?:s?NDA|s?BLA)\s+(?:for|of)\s+)?${NAME}`);

/** The drug named in the words before a date (the name nearest the date wins), or right after it (", for BBP-418"). Pure. */
export function drugBefore(before: string, after = ""): string | null {
  const next = cleanDrug(AFTER.exec(after)?.[1]);
  if (next) return next;
  const patterns: RegExp[] = [
    // "NDA for AD109", "Biologics License Application (BLA) for Deramiocel", "the BLA filing for Quimilza"
    new RegExp(String.raw`\b(?:s?NDA|s?BLA|MAA|New\s+Drug\s+Application|Biologics\s+License\s+Application|marketing\s+application)s?(?:\s*\([^)]{0,30}\))?(?:\s+(?:resubmission|filing|submission))?\s+(?:for|of)\s+${NAME}`, "gi"),
    // "approval of bezuclastinib in GIST"
    new RegExp(String.raw`\bapproval\s+of\s+${NAME}`, "gi"),
    // "the Anaphylm NDA", "Pitolisant GR NDA"
    new RegExp(String.raw`\b${NAME}\s+(?:s?NDA|s?BLA)\b`, "g"),
    // "BBP-418 for LGMD2I/R9 has a ... PDUFA date", "Encaleret for ADH1 | PDUFA date"
    new RegExp(String.raw`\b${NAME}\s+for\s+[A-Z0-9][A-Za-z0-9/-]{1,15}\b`, "g"),
    // "Anaphylm (dibutepinephrine)"
    /\b([A-Z][a-z]{3,}[A-Za-z]*)(?:™|®)?\s+\(([a-z]{5,})\)/g,
  ];
  let best: { at: number; name: string } | null = null;
  for (const re of patterns) {
    for (const m of before.matchAll(re)) {
      const name = cleanDrug(m[1]);
      const at = m.index! + m[0].lastIndexOf(m[1]!);
      if (name && (!best || at > best.at)) best = { at, name };
    }
  }
  return best?.name ?? null;
}

/**
 * Every PDUFA date a text states, once per date (the first mention with a
 * drug wins), in text order. Pure.
 */
export function extractPdufa(text: string): PdufaMention[] {
  const flat = text.replace(/\s+/g, " ");
  const phrases = [...flat.matchAll(PHRASE)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
  if (!phrases.length) return [];
  const out = new Map<string, PdufaMention>();
  for (const m of flat.matchAll(DATE)) {
    const date = iso(m[1]!, m[2]!, m[3]!);
    if (!date) continue;
    const de = m.index! + m[0].length;
    // "from August 22, 2026 to November 22, 2026": the old date is not a pending one; the new one stands where "from" does.
    if (/\bfrom\s+$/i.test(flat.slice(Math.max(0, m.index! - 6), m.index!)) && new RegExp(String.raw`^\s+to\s+${DATE.source}`, "i").test(flat.slice(de, de + 40))) continue;
    const moved = new RegExp(String.raw`\bfrom\s+${DATE.source}\s+to\s+$`, "i").exec(flat.slice(Math.max(0, m.index! - 45), m.index!));
    const ds = moved ? Math.max(0, m.index! - 45) + moved.index : m.index!;
    // An approval that came early ("approved ... four months ahead of the January 4, 2027, target action date"): no pending date.
    if (/\bahead\s+of\s+(?:the\s+)?(?:its\s+)?$/i.test(flat.slice(Math.max(0, ds - 30), ds))) continue;
    const dist = (p: { start: number; end: number }) => (p.start >= de ? p.start - de : ds >= p.end ? ds - p.end : 0);
    const gap = Math.min(...phrases.map(dist));
    if (gap > PHRASE_GAP) continue;
    const near = phrases.find((p) => dist(p) === gap)!;
    const between = flat.slice(Math.min(near.end, de), Math.max(near.start, ds));
    // A full stop between the phrase and the date ends the thought ("... PDUFA. On March 3, 2026 we ...").
    if (/\.\s+[A-Z]/.test(between)) continue;
    // Another date between them, or right after a phrase that follows this date, is the phrase's own date.
    if (new RegExp(DATE.source, "i").test(between)) continue;
    if (near.start >= de && new RegExp(String.raw`^\s*(?:\([^)]{0,20}\)\s*)?(?:(?:target|goal|action|date|PDUFA)\s+)*(?:of|is|was|set\s+for|on)?\s*${DATE.source}`, "i").test(flat.slice(near.end, near.end + 40))) continue;
    const around = flat.slice(Math.max(0, Math.min(ds, near.start) - 200), Math.max(de, near.end) + 120);
    if (LAW.test(around)) continue;
    const from = Math.max(0, Math.min(ds, near.start) - 260);
    const drug = drugBefore(flat.slice(from, Math.max(ds, near.start)), flat.slice(de, de + 60));
    const quote = flat.slice(Math.max(0, Math.min(ds, near.start) - 160), Math.min(flat.length, Math.max(de, near.end) + 80)).trim();
    const had = out.get(date);
    if (!had || (!had.drug && drug)) out.set(date, { date, drug, quote });
  }
  return [...out.values()];
}

export type PdufaFiling = { ticker: string; company: string; cik: string; accession: string; form: string; filed: string; url: string };
export type PdufaDate = PdufaMention & { filing: PdufaFiling };

const drugKey = (d: string | null) => (d ? d.toLowerCase().split(/[\s-]/)[0]! : "");

/**
 * The current dates per company and drug, from every filing's mentions: for
 * each drug, only the dates its newest mentioning filing still states (an
 * older date it no longer states was moved or has passed); a date before its
 * filing's own date is history and left out; one entry per (ticker, date),
 * from the newest filing. Pure.
 */
export function currentPdufaDates(found: readonly PdufaDate[]): PdufaDate[] {
  const live = found.filter((f) => f.date >= f.filing.filed);
  const newest = new Map<string, string>();
  for (const f of live) {
    const k = `${f.filing.ticker}|${drugKey(f.drug)}`;
    if ((newest.get(k) ?? "") < f.filing.filed) newest.set(k, f.filing.filed);
  }
  const kept = live.filter((f) => {
    const k = `${f.filing.ticker}|${drugKey(f.drug)}`;
    const top = newest.get(k)!;
    if (f.filing.filed === top) return true;
    // Superseded unless the newest filing for this drug states the same date.
    return live.some((g) => g.filing.ticker === f.filing.ticker && drugKey(g.drug) === drugKey(f.drug) && g.filing.filed === top && g.date === f.date);
  });
  const byDate = new Map<string, PdufaDate>();
  for (const f of kept.sort((a, b) => (a.filing.filed < b.filing.filed ? -1 : a.filing.filed > b.filing.filed ? 1 : 0))) {
    const k = `${f.filing.ticker}|${f.date}`;
    const had = byDate.get(k);
    // Newest filing wins; a drug name is kept from an older one when the newest names none.
    byDate.set(k, had && !f.drug && had.drug ? { ...f, drug: had.drug } : f);
  }
  return [...byDate.values()];
}

/** The calendar event of a PDUFA date. Pure. */
export function pdufaEvent(p: PdufaDate): MarketEvent {
  return allDayEvent({
    id: `fda:${p.filing.ticker}:${p.date}:${slug(p.drug ?? "unnamed")}`,
    type: "fda",
    ticker: p.filing.ticker,
    title: p.drug ? `${p.filing.ticker} FDA decision date (PDUFA): ${p.drug}` : `${p.filing.ticker} FDA decision date (PDUFA)`,
    date: p.date,
    timeLabel: null,
    details: {
      drug: p.drug,
      quote: p.quote.slice(0, 400),
      company: p.filing.company,
      filing: { form: p.filing.form, filed: p.filing.filed, accession: p.filing.accession, url: p.filing.url },
      note: "Date as disclosed by the company in its SEC filing; the FDA can act earlier or extend it",
      sourceKey: p.filing.accession,
    },
    source: `SEC EDGAR, ${p.filing.form} filed ${p.filing.filed} (company-disclosed)`,
    sourceUrl: p.filing.url,
    status: "company-disclosed",
  });
}

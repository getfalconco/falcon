/** Applies the rule table (rules.ts) to one filing. Pure. */

import { htmlBlocks, pressRelease, type StoredDoc } from "../../shared/edgar.ts";
import { officerChange } from "./officer.ts";
import { judgeOffering, prospectusDate } from "./offering.ts";
import { BUYBACK_MIN, DROP_NAMES, DROP_SIC, FIRST_TYPES, FOREIGN, FUND_FILE_NUMBER, ITEM_RULES, LAST_TYPES, LATE, OFFERING, OLD_NEWS, OTHER_FORMS, OWN_STOCK, PHRASE_RULES, REGAINED, SHELL, SUBSIDIARY_NEWS, TOLD_DAYS, type ItemRule, type Outcome, type Strength } from "./rules.ts";
import { coverDate, evidence, firstDate, itemSections, itemText, reported, sentencesOf, toldDay, toldLongAgo } from "./text.ts";

/** A row of `collect filings` (its FilingRow), as far as the rules read it. */
export type Filing = {
  accession: string;
  symbols: string[];
  company: string;
  form: string;
  items: string[];
  headline: string;
  url: string;
  documents: StoredDoc[];
  /** SEC's acceptance time. */
  publishedAt: string;
  /** When the filing was first seen, if the caller recorded it. */
  seenAt?: string;
};

/** One rule that matched. */
export type Match = { rule: string; type: string; strength: Strength; reason: string; evidence: string | null };

export type Happened = { date: string | null; basis: "date of earliest event on the 8-K cover" | "date in the quoted sentence" | "first date in the report" | "date of the prospectus" | "date signed on the notice" | "not found in the filing" };

export type Decision = { kept: true; matches: Match[]; happened: Happened } | { kept: false; reason: string };

const isEightK = (form: string) => /^8-K/.test(form);
export const isLate = (form: string) => LATE.forms.includes(form.replace(/\/A$/, ""));
const isOffering = (form: string) => OFFERING.forms.includes(form);
const RULE = new Map(ITEM_RULES.map((r) => [r.item, r]));
const ORDER: Record<Strength, number> = { strong: 0, medium: 1, earnings: 2, unsorted: 3 };

/** Why a filing is out by its form, items, name or industry code alone; null when its text must be read. */
export function dropWithoutReading(f: Filing, sic: number | null): string | null {
  const shellEnds = f.items.includes("5.06");
  if (sic !== null && DROP_SIC[sic] && !(sic === 6770 && shellEnds)) return DROP_SIC[sic]!;
  for (const [re, why] of DROP_NAMES) if (re.test(f.company)) return why;
  if (isEightK(f.form)) {
    const live = f.items.filter((i) => (RULE.get(i)?.outcome ?? "drop") !== "drop");
    if (live.length) return null;
    return f.items.length ? `Routine: ${f.items.map((i) => `${i} ${RULE.get(i)?.type ?? "unknown item"}`).join(", ")}.` : "No item numbers.";
  }
  if (isLate(f.form) || isOffering(f.form) || FOREIGN.form.test(f.form)) return null;
  return OTHER_FORMS.find(([re]) => re.test(f.form))?.[1] ?? "Form not in the rules.";
}

/** Fund or shell by the document's own words, or null. */
function dropByText(f: Filing, blocks: readonly string[]): string | null {
  const cover = blocks.slice(0, 80).join(" ");
  if (FUND_FILE_NUMBER.test(cover)) return "Fund or business development company.";
  if (f.items.includes("5.06")) return null;
  const all = blocks.join(" ");
  if (SHELL.text.every((re) => re.test(all)) && (SHELL.name.test(f.company) || SHELL.cover.test(cover))) return "Shell company (blank check).";
  return null;
}

/** An amendment that only hands in financial statements of a deal already reported. */
const STATEMENTS_ONLY = /\b(?:amend\w*|purpose)\b.{0,400}\b(?:financial statements (?:required|and|of|described)|pro forma financial information|item 9\.01)/i;
/** An amendment that only attaches the agreements of an event already reported. */
const COPIES_ONLY = /\b(?:for the (?:sole |limited )?purpose of|solely (?:to|for)|in order to)\b.{0,60}\bfil(?:e|ing)\b.{0,60}\b(?:cop(?:y|ies)|exhibits?)\b/i;

/** The sentences searched for phrases: the item's own text, then the press release's title and first paragraphs. */
function phraseText(own: readonly string[], release: readonly string[] | null): string[] {
  if (!release) return sentencesOf(own);
  const { title } = pressRelease([...release]);
  const lead = release.filter((b) => b.length >= 80 && !/^(?:forward[- ]looking|about\b|cautionary|safe harbor)/i.test(b)).slice(0, 4);
  return [...sentencesOf(own), ...(title ? [title] : []), ...sentencesOf(lead)];
}

/** The first "$5 million" of a sentence, in US$ billion. */
function dollarsBn(s: string): number | null {
  const m = /\$ ?([\d.,]+) ?(million|billion)\b/i.exec(s);
  return m ? Number(m[1]!.replace(/,/g, "")) / (m[2]!.toLowerCase() === "million" ? 1000 : 1) : null;
}
const smallBuyback = (m: Match, capUsdBn: number | null) => {
  const bn = m.type === "buyback" && m.evidence ? dollarsBn(m.evidence) : null;
  return bn !== null && !!capUsdBn && bn < BUYBACK_MIN * capUsdBn;
};

/** What an item comes to: a match, nothing, or the kind of routine thing it is. */
type Verdict = Match | { routine: string } | null;

/**
 * Sentences about a listing case that is over: the company says it meets the
 * rule again. Only a notice of a later day than that is a new one.
 */
function settled(sentences: readonly string[], day: string): { covers: (sentence: string) => boolean; news: string | null } | null {
  const again = sentences.filter((s) => REGAINED.said.test(reported(s)) && !REGAINED.not.test(s) && !OLD_NEWS.test(s) && !toldLongAgo(s, day, REGAINED.days));
  if (!again.length) return null;
  const closed = again.map((s) => toldDay(s, day)).filter((d): d is string => d !== null).sort().at(-1) ?? day;
  const hadCase = sentences.some((s) => REGAINED.hadCase.test(reported(s)));
  return { covers: (s) => (toldDay(s, day) ?? "") <= closed, news: hadCase ? (again.find((s) => s.length >= 40) ?? again[0]!) : null };
}

/** `foreign` says that a sentence's news on the stock itself is another company's. */
function phraseMatch(item: string, sentences: readonly string[], f: Filing, capUsdBn: number | null, foreign: (sentence: string) => boolean = () => false): Verdict {
  const day = dayOf(f.publishedAt);
  const over = settled(sentences, day);
  // A phrase counts only in the part of a sentence that says something happened; `not` and the quote see all of it.
  const facts = sentences.map((full) => ({ full, said: reported(full) })).filter((x) => x.said && !OLD_NEWS.test(x.full) && !toldLongAgo(x.full, day, TOLD_DAYS));
  const hits = PHRASE_RULES.flatMap((p) => {
    const skip = (s: string) => (REGAINED.phrases.includes(p.id) && !!over?.covers(s)) || (OWN_STOCK.includes(p.type) && foreign(s));
    const said = facts.filter((x) => p.match.test(x.said) && !p.not?.test(x.full) && !skip(x.full)).map((x) => x.full);
    const s = said.find((x) => x.length >= 40) ?? said[0];
    return s ? [{ rule: `${item} phrase: ${p.id}`, type: p.type, strength: p.strength as Strength, reason: p.why, evidence: s }] : [];
  });
  // First: it often followed a reverse split, told in the same report.
  if (over?.news) hits.unshift({ rule: `${item} phrase: regained`, type: REGAINED.type, strength: REGAINED.strength, reason: REGAINED.why, evidence: over.news });
  const kept = hits.filter((h) => !smallBuyback(h, capUsdBn));
  return strongest(kept)[0] ?? (hits.length ? { routine: "small buyback" } : null);
}

function itemMatch(rule: ItemRule, f: Filing, paras: readonly string[], sentences: () => string[], capUsdBn: number | null): Verdict {
  const year = Number(f.publishedAt.slice(0, 4));
  if (rule.item === "3.01") {
    // A case that is over: read what is new in the item, if anything.
    const all = sentencesOf(paras);
    const over = settled(all, dayOf(f.publishedAt));
    const fresh = over ? all.findIndex((s) => !over.covers(s) && !REGAINED.said.test(s)) : 0;
    if (fresh === -1) return phraseMatch("3.01", all, f, capUsdBn) ?? { routine: "listing rule met again" };
    paras = fresh ? all.slice(fresh) : paras;
  }
  const text = sentencesOf(paras).map(reported).join("\n");
  const base = { rule: `item ${rule.item}`, type: rule.type, reason: rule.why };
  const of = (o: Outcome, m: Omit<Match, "strength">): Verdict => (o === "drop" ? { routine: m.type } : { ...m, strength: o });
  if (rule.outcome === "officer") {
    const v = officerChange(paras);
    if (v.verdict === "change") return { ...base, strength: "medium", evidence: v.sentence };
    if (v.verdict === "uncertain") return { ...base, strength: "unsorted", reason: "The text names the CEO or CFO, but not clearly as the one who leaves or arrives.", evidence: v.sentence };
    return null;
  }
  const ex = rule.except?.find((e) => e.when.test(text) && !e.unless?.test(text) && !e.unlessItems?.some((i) => f.items.includes(i)));
  if (ex) return of(ex.then, { rule: `${base.rule} (${ex.id})`, type: ex.type ?? rule.type, reason: ex.why, evidence: evidence(paras, rule.quote ?? ex.when, year) });
  if (rule.outcome === "phrases") return phraseMatch(rule.item, sentences(), f, capUsdBn) ?? { ...base, strength: "unsorted", evidence: evidence(paras, undefined, year) };
  return of(rule.outcome, { ...base, evidence: evidence(paras, rule.quote, year) });
}

/** Items before phrases, then the table's order of types; the vague types after everything else. */
const typeRank = ({ type: t, rule }: Match) => (LAST_TYPES.includes(t) ? 400 + LAST_TYPES.indexOf(t) : (/phrase|^6-K/.test(rule) ? 200 : 0) + (FIRST_TYPES.includes(t) ? FIRST_TYPES.indexOf(t) : 100));
/** Strongest first; within one strength, by the kind of event. */
function strongest(ms: readonly Match[]): Match[] {
  return [...ms].sort((a, b) => ORDER[a.strength] - ORDER[b.strength] || typeRank(a) - typeRank(b));
}

const NOT_FOUND: Happened = { date: null, basis: "not found in the filing" };
const dayOf = (iso: string, plusDays = 0) => new Date(Date.parse(iso) + plusDays * 86_400_000).toISOString().slice(0, 10);

/** When it happened: the date the quoted sentence opens with ("On December 16, 2026, the Company completed ..."), else the cover's earliest date. */
function happenedOn(f: Filing, quoted: string | null, cover: string | null): Happened {
  const lead = quoted && /^(?:effective )?(?:on|as of) /i.test(quoted) && !/\bpress release\b|\bannounc(?:ed|ing|es) (?:that|the|its|an?)\b/i.test(quoted) ? firstDate(quoted.slice(0, 60)) : null;
  if (lead && lead <= dayOf(f.publishedAt) && lead >= dayOf(f.publishedAt, -30)) return { date: lead, basis: "date in the quoted sentence" };
  return cover ? { date: cover, basis: "date of earliest event on the 8-K cover" } : NOT_FOUND;
}

/** A 6-K: phrases, a CEO or CFO change, or results, in its own first paragraphs and its first exhibit. */
function judgeForeign(f: Filing, blocks: readonly string[], release: string | null, capUsdBn: number | null): Decision {
  const cover = blocks.slice(0, 80).reduce((at, b, i) => (/form 40-f|12g3-2|regulation s-t/i.test(b) ? i : at), -1);
  const rest = blocks.slice(cover + 1);
  const end = rest.findIndex((b) => /^signatures?\.?$|^pursuant to the requirements of the securities exchange act/i.test(b));
  const own = (end === -1 ? rest : rest.slice(0, end)).slice(0, 25);
  const exhibit = release ? htmlBlocks(release) : null;
  const title = exhibit ? pressRelease([...exhibit]).title : null;
  const sentences = phraseText(own, exhibit).filter((s) => s.length < 1_500);
  const matches: Match[] = [];
  const byParent = own.some((b) => SUBSIDIARY_NEWS.test(b)) ? sentencesOf(own) : null;
  const phrase = phraseMatch("6-K", sentences, f, capUsdBn, (s) => !!byParent && !byParent.includes(s));
  if (phrase && "rule" in phrase) matches.push(phrase);
  const officer = officerChange(sentences.filter((s) => s.length < 600));
  if (officer.verdict === "change") matches.push({ rule: "6-K officer", type: RULE.get("5.02")!.type, strength: "medium", reason: RULE.get("5.02")!.why, evidence: officer.sentence });
  const results = [...(title ? [title] : []), ...own.filter((b) => b.length < 300), ...(exhibit ?? []).slice(0, 12).filter((b) => b.length < 300)].find((s) => FOREIGN.results.test(s) && !FOREIGN.notResults.test(s));
  if (results) matches.push({ rule: "6-K results", type: "earnings", strength: "earnings", reason: RULE.get("2.02")!.why, evidence: results });
  if (!matches.length) return { kept: false, reason: FOREIGN.dropped };
  const sorted = strongest(matches);
  const near = (d: string | null) => (d && d <= dayOf(f.publishedAt, 1) && d >= dayOf(f.publishedAt, -30) ? d : null);
  // An agreement can be reported months later: the day its own sentence opens with stands, however old.
  const told = /^on /i.test(sorted[0]!.evidence ?? "") ? firstDate(sorted[0]!.evidence!.slice(0, 30)) : null;
  const opens = told && told <= dayOf(f.publishedAt) && told >= dayOf(f.publishedAt, -180) ? told : null;
  const date = near(firstDate(sorted[0]!.evidence ?? "")) ?? opens ?? [...own, ...(exhibit ?? []).slice(0, 30)].map((b) => near(firstDate(b))).find((d) => d) ?? null;
  return { kept: true, matches: sorted, happened: date ? { date, basis: "first date in the report" } : NOT_FOUND };
}

/**
 * The decision on a filing whose text was read. `doc` is the main document's
 * HTML (null when it could not be read: fixed item rules still apply, the
 * rest is unsorted), `release` the first press release (EX-99), needed for
 * items 7.01 and 8.01 alone.
 */
export function judge(f: Filing, sic: number | null, doc: string | null, release: string | null = null, capUsdBn: number | null = null): Decision {
  const early = dropWithoutReading(f, sic);
  if (early) return { kept: false, reason: early };
  const blocks = doc ? htmlBlocks(doc) : [];
  const byText = dropByText(f, blocks);
  if (byText) return { kept: false, reason: byText };
  const unread = "The document could not be read.";
  if (FOREIGN.form.test(f.form)) return judgeForeign(f, blocks, release, capUsdBn);

  if (isLate(f.form)) {
    const { sentence, signed } = lateNotice(blocks);
    return { kept: true, matches: [{ rule: `form ${f.form}`, type: LATE.type, strength: LATE.strength, reason: LATE.why, evidence: sentence }], happened: signed ? { date: signed, basis: "date signed on the notice" } : { date: null, basis: "not found in the filing" } };
  }
  if (isOffering(f.form)) {
    const v = judgeOffering(f.form, blocks);
    if (v.kind === "drop") return { kept: false, reason: v.why };
    const date = prospectusDate(blocks, dayOf(f.publishedAt, -30));
    const unsorted = v.kind === "unsorted";
    return {
      kept: true,
      matches: [{ rule: `form ${f.form}`, type: OFFERING.type, strength: unsorted ? "unsorted" : OFFERING.strength, reason: unsorted ? (doc ? "The cover does not say clearly who sells what." : unread) : OFFERING.why, evidence: v.sentence }],
      happened: date ? { date, basis: "date of the prospectus" } : { date: null, basis: "not found in the filing" },
    };
  }

  const sections = itemSections(blocks);
  const head = blocks.slice(0, 120).join(" ");
  if (f.form.endsWith("/A") && f.items.includes("2.01") && STATEMENTS_ONLY.test(head)) return { kept: false, reason: "Amendment that only adds financial statements." };
  if (f.form.endsWith("/A") && COPIES_ONLY.test(head)) return { kept: false, reason: "Amendment that only adds copies of agreements." };
  const results = f.items.includes("2.02");
  const exhibit = release && !results ? htmlBlocks(release) : null;
  const matches: Match[] = [];
  const out: string[] = [];
  for (const item of [...new Set(f.items)]) {
    const rule = RULE.get(item);
    if (!rule || rule.outcome === "drop") continue;
    const paras = itemText(sections, item, rule.title);
    const m = !doc && (rule.outcome === "officer" || rule.outcome === "phrases") ? { rule: `item ${item}`, type: rule.type, strength: "unsorted" as const, reason: unread, evidence: null } : itemMatch(rule, f, paras, () => phraseText(paras, exhibit), capUsdBn);
    if (m && "rule" in m) matches.push(m);
    else out.push(`${item} ${m ? m.routine : rule.outcome === "officer" ? "director, other officer or pay" : rule.type}`);
  }
  // Results come with a 7.01 or 8.01 pointing at the same release: the earnings group says it all.
  const sorted = strongest(matches.some((m) => m.strength !== "unsorted") ? matches.filter((m) => m.strength !== "unsorted") : matches);
  if (!sorted.length) return { kept: false, reason: `Routine: ${out.join(", ")}.` };
  const date = coverDate(doc ?? "", blocks);
  return { kept: true, matches: sorted, happened: happenedOn(f, sorted[0]!.evidence, date) };
}

/** A Form 12b-25: the reason given in Part III, and the date signed. */
export function lateNotice(blocks: readonly string[]): { sentence: string | null; signed: string | null } {
  const start = blocks.findIndex((b) => /^part\s*iii\b/i.test(b));
  const end = blocks.findIndex((b, i) => i > start && /^part\s*iv\b/i.test(b));
  const part = start === -1 ? [...blocks] : blocks.slice(start + 1, end === -1 ? undefined : end);
  const own = part.filter((b) => !/^state below in reasonable detail|^\(?attach extra sheets|^narrative$/i.test(b));
  const tail = blocks.slice(Math.max(0, end));
  const dated = [...tail].reverse().find((b) => /\bdated?\b/i.test(b) && firstDate(b)) ?? [...tail].reverse().find((b) => firstDate(b) && b.length < 60);
  return { sentence: evidence(own, /\b(?:unable|could not|not (?:be )?(?:able|filed|complete)|additional time|require|delay|without unreasonable)/i), signed: dated ? firstDate(dated) : null };
}

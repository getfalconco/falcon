/**
 * IPO lock-up expirations, read from the final IPO prospectus (424B4, or
 * 424B1) on EDGAR. Only dates the prospectus fixes by a day count from "the
 * date of this prospectus" are placed on the calendar:
 *
 *   tiers     "for a period of 180 days after the date of this prospectus",
 *             "the 365th day after the date of this prospectus": the end of a
 *             restricted period (one event per distinct day count).
 *   releases  staggered early releases: "on or after 6:00 AM Eastern Time on
 *             each of the dates that are 27 and 48 days, respectively, after
 *             the date of this prospectus, up to 6.0% ... may be Transferred"
 *             (one event per day, with the percentage).
 *
 * Releases tied to an earnings release or to the share price ("the second
 * full trading day after our Q1 earnings release", "if the closing price is
 * at least 25% above the IPO price for 10 of 15 trading days") have no fixed
 * date: they are listed as conditions, never placed on a date.
 *
 * Trading days (NYSE calendar): a tier ends on its day N; when day N is not a
 * session it moves to the session before when the prospectus says so ("the
 * last trading day immediately preceding"), else to the next session. A
 * release on a day that is not a session moves to the next session, as the
 * prospectuses state. `firstSale` is the first session shares can trade.
 *
 * Pure: no fs, no network, no clock.
 */

import { addDays, isNyseSession } from "../../shared/abnormal.ts";
import { nextSession, prevSession, sessionOnOrAfter } from "../../shared/earnings-events.ts";
import { allDayEvent, type MarketEvent } from "./events.ts";

export type LockupTier = { days: number; dayN: string; date: string; firstSale: string; quote: string };
/** A staggered release on one day; `pcts` lists the percentages the holder groups may sell from it. */
export type LockupRelease = { days: number; dayN: string; date: string; pcts: number[]; quote: string };
export type LockupTerms = {
  prospectusDate: string | null;
  tiers: LockupTier[];
  releases: LockupRelease[];
  conditions: string[];
  /** The shares the lock-up covers, as printed ("approximately 15.5 billion shares"), and as a number. */
  sharesText: string | null;
  shares: number | null;
};

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "November 18, 2026" -> "2026-11-18". Pure. */
export function longDate(s: string | undefined): string | null {
  const m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s*(\d{4})$/.exec((s ?? "").trim());
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.startsWith(m[1]!.toLowerCase().slice(0, 3))) + 1;
  const day = Number(m[2]);
  return month >= 1 && day >= 1 && day <= 31 ? `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : null;
}

/** "Prospectus dated November 18, 2026" or "The date of this prospectus is ..." on the cover. Pure. */
export function prospectusDate(text: string): string | null {
  const flat = text.slice(0, 20_000).replace(/\s+/g, " ");
  const m = /(?:Prospectus\s+dated|date\s+of\s+this\s+prospectus\s+is)\s+([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s*\d{4})/i.exec(flat);
  return longDate(m?.[1]);
}

const LOCK = /lock-?\s?up|market\s+stand-?off/i;
const ANCHOR = String.raw`after\s+the\s+date\s+of\s+(?:this|the(?:\s+final)?)\s+prospectus`;
const TIER = new RegExp(String.raw`\b(\d{2,3})(?:th|st|nd|rd)?(?:\s*-\s*|\s+)(?:calendar\s+)?days?\s+(?:${ANCHOR}|following\s+the\s+date\s+of\s+(?:this|the(?:\s+final)?)\s+prospectus)`, "gi");
const RELEASE = new RegExp(String.raw`(?:dates?|days?)\s+that\s+(?:is|are)\s+((?:\d{1,3}\s*,\s*)*\d{1,3}(?:\s*,?\s*and\s+\d{1,3})?)\s+days?\s*,?\s*(?:respectively\s*,?\s*)?${ANCHOR}`, "gi");
/** A hedging allowance ("may be subject to such a hedging transaction"), not a release of shares for sale. */
const HEDGE = /hedging\s+transaction|subject\s+to\s+(?:such\s+)?a\s+hedg/i;
const SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };

/** The sentence around [start, end) of `flat` (split at ". " and ";"), at most 500 characters. */
function sentenceAt(flat: string, start: number, end: number): string {
  const a = Math.max(flat.lastIndexOf(". ", start), flat.lastIndexOf("; ", start), start - 400);
  const stops = [flat.indexOf(". ", end), flat.indexOf("; ", end)].filter((i) => i >= 0);
  const b = stops.length ? Math.min(...stops, end + 300) : Math.min(flat.length, end + 300);
  return flat.slice(Math.max(0, a + 1), b + 1).trim().slice(0, 500);
}

/** "approximately 15.5 billion shares" -> 15.5e9; "12,345,678 shares" -> 12345678. Pure. */
export function sharesNumber(s: string): number | null {
  const m = /(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion)?/i.exec(s);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, "")) * (m[2] ? SCALE[m[2].toLowerCase()]! : 1);
  return Number.isFinite(n) && n >= 1000 ? Math.round(n) : null;
}

/** When day N is not a session: the session before (the prospectus says so) or the next one. Pure. */
function tierDate(dayN: string, preceding: boolean): string {
  if (isNyseSession(dayN)) return dayN;
  return preceding ? prevSession(dayN) : sessionOnOrAfter(dayN);
}

/** The lock-up terms of a prospectus's text (htmlToText output). Pure. */
export function parseLockup(text: string, dateOverride?: string): LockupTerms {
  const flat = text.replace(/\s+/g, " ");
  const date = dateOverride ?? prospectusDate(text);
  const terms: LockupTerms = { prospectusDate: date, tiers: [], releases: [], conditions: [], sharesText: null, shares: null };
  if (!date) return terms;
  // Lock-up context: text within 1,500 characters after a lock-up or market standoff mention (and 300 before).
  const spans: Array<[number, number]> = [];
  for (const m of flat.matchAll(new RegExp(LOCK.source, "gi"))) {
    const s = Math.max(0, m.index! - 300);
    const e = Math.min(flat.length, m.index! + 1500);
    const last = spans[spans.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else spans.push([s, e]);
  }
  const inContext = (i: number) => spans.some(([s, e]) => i >= s && i < e);
  const preceding = /if\s+the\s+\d{2,3}(?:th)?\s+day[^.]{0,120}?not\s+a\s+trading\s+day[^.]{0,160}?(?:last\s+trading\s+day\s+immediately\s+preceding|preceding\s+trading\s+day)/i.test(flat);

  // Staggered releases first: their day counts are not tiers. Hedging allowances ("may be subject to such a hedging transaction") are not sales.
  const releaseAt = new Set<number>();
  const releases = new Map<number, LockupRelease>();
  for (const m of flat.matchAll(RELEASE)) {
    if (!inContext(m.index!)) continue;
    const clause = flat.slice(m.index!, Math.min(flat.length, m.index! + m[0].length + 400));
    const hedge = HEDGE.test(clause.slice(0, m[0].length + 300));
    const pct = /up\s+to\s+(?:an\s+additional\s+)?(\d{1,2}(?:\.\d+)?)\s*%/i.exec(clause.slice(0, m[0].length + 250));
    // "the date that is 180 days after the date of this prospectus" with no share of the lock-up named is the end of a tier.
    if (!hedge && !pct) continue;
    for (let i = m.index!; i < m.index! + m[0].length; i++) releaseAt.add(i);
    if (hedge) continue;
    const days = m[1]!.split(/\s*(?:,|\band\b)\s*/).map(Number).filter((n) => n > 0 && n < 800);
    const lead = flat.slice(Math.max(0, m.index! - 150), m.index!).search(/(?:on\s+or\s+after|beginning|commencing)[^;]*$/i);
    const qs = lead >= 0 ? Math.max(0, m.index! - 150) + lead : m.index!;
    const stop = clause.search(/;|\.\s/);
    const quote = flat.slice(qs, stop >= 0 ? m.index! + stop + 1 : m.index! + clause.length).trim().slice(0, 400);
    for (const d of days) {
      const dayN = addDays(date, d);
      const had = releases.get(d) ?? { days: d, dayN, date: sessionOnOrAfter(dayN), pcts: [], quote };
      if (pct && !had.pcts.includes(Number(pct[1]))) had.pcts.push(Number(pct[1]));
      releases.set(d, had);
    }
  }
  terms.releases = [...releases.values()].sort((a, b) => a.days - b.days);

  const tiers = new Map<number, LockupTier>();
  for (const m of flat.matchAll(TIER)) {
    const days = Number(m[1]);
    if (days < 30 || days > 800 || releaseAt.has(m.index!) || !inContext(m.index!)) continue;
    const quote = sentenceAt(flat, m.index!, m.index! + m[0].length);
    // Rule 701 holding periods and registration-rights windows are not lock-ups.
    if (/Rule\s+701|registration\s+rights|Restricted\s+Period\s+Demand|demand\s+registration|registration\s+statement\s+on\s+Form\s+S-8/i.test(quote) && !LOCK.test(quote)) continue;
    if (/\bRule\s+701\b/i.test(quote) || HEDGE.test(quote)) continue;
    const had = tiers.get(days);
    if (had) {
      // Keep the quote that talks about the lock-up itself.
      if (!LOCK.test(had.quote) && LOCK.test(quote)) tiers.set(days, { ...had, quote });
      continue;
    }
    const dayN = addDays(date, days);
    const end = tierDate(dayN, preceding);
    tiers.set(days, { days, dayN, date: end, firstSale: nextSession(end), quote });
  }
  // A "180-day lock-up period" with no anchor sentence still names the tier.
  if (!tiers.size) {
    const bare = /\b(\d{2,3})-day\s+(?:lock-?\s?up|restricted|market\s+stand-?off)\s+period/i.exec(flat);
    if (bare) {
      const days = Number(bare[1]);
      const dayN = addDays(date, days);
      const end = tierDate(dayN, preceding);
      tiers.set(days, { days, dayN, date: end, firstSale: nextSession(end), quote: sentenceAt(flat, bare.index, bare.index + bare[0].length) });
    }
  }
  // "180 days after" and "the 181st day" are one tier (the first day of sale); a day a partial release names is not a full expiry.
  for (const d of [...tiers.keys()]) if (tiers.has(d - 1) || releases.has(d)) tiers.delete(d);
  terms.tiers = [...tiers.values()].sort((a, b) => a.days - b.days);

  const lockText = spans.map(([s, e]) => flat.slice(s, e)).join(" ");
  if (/(?:earnings\s+release|public\s+release\s+of\s+(?:our\s+)?(?:quarterly|annual)\s+(?:financial\s+)?results|release\s+of\s+(?:our\s+)?earnings)/i.test(lockText)) {
    terms.conditions.push("Can end earlier: some or all shares are released after a set earnings release (date not fixed by the prospectus)");
  }
  const price = /closing\s+price[^.]{0,220}?at\s+least\s+(\d{1,3})%\s+(?:greater\s+than|above|higher\s+than)/i.exec(lockText);
  if (price) terms.conditions.push(`Can end earlier: an early release if the stock closes at least ${price[1]}% above the IPO price for a set number of trading days`);
  if (/may,?\s+in\s+(?:their|its)\s+(?:sole|joint)\s+discretion,?\s+release|may\s+release\s+(?:the\s+)?(?:lock-?up|stockholders|securities)/i.test(lockText) || /in\s+their\s+joint\s+discretion,\s+may\s+release/i.test(lockText)) {
    terms.conditions.push("The underwriters can release shares from the lock-up at any time");
  }

  // The shares covered: "X shares ... upon (the) expiration of the lock-up", else "approximately X shares" in a lock-up sentence.
  const eligible = /(\d[\d,.]*\s*(?:million|billion)?)\s+shares[^.]{0,200}?(?:upon|after|following)\s+(?:the\s+)?expiration\s+of\s+(?:the\s+)?(?:lock-?\s?up|market\s+stand-?off)/i.exec(flat);
  const aggregate = /(?:aggregate\s+of\s+)?(approximately\s+\d[\d,.]*\s*(?:million|billion)?)\s+shares[^.]{0,400}?(?:lock-?\s?up|market\s+stand-?off)/i.exec(lockText);
  const sharesHit = eligible?.[1] ?? aggregate?.[1] ?? null;
  if (sharesHit) {
    terms.sharesText = `${sharesHit.trim()} shares`;
    terms.shares = sharesNumber(sharesHit);
  }
  return terms;
}

export type LockupFiling = { ticker: string; company: string; cik: string; form: string; filed: string; accession: string; url: string };

const pctText = (p: readonly number[]) => (p.length === 1 ? `, up to ${p[0]}%` : "");

/** The calendar events of a prospectus's lock-up terms. Pure. */
export function lockupEvents(t: LockupTerms, f: LockupFiling): MarketEvent[] {
  if (!t.prospectusDate) return [];
  const common = {
    prospectusDate: t.prospectusDate,
    company: f.company,
    ...(t.sharesText ? { sharesText: t.sharesText, shares: t.shares } : {}),
    conditions: t.conditions,
    filing: { form: f.form, filed: f.filed, accession: f.accession, url: f.url },
    sourceKey: f.accession,
  };
  const source = `SEC EDGAR, ${f.form} filed ${f.filed} (final prospectus)`;
  const out: MarketEvent[] = [];
  for (const x of t.tiers) {
    out.push(
      allDayEvent({
        id: `lockup:${f.ticker}:${x.date}:d${x.days}`,
        type: "lockup",
        ticker: f.ticker,
        title: `${f.ticker} lock-up expires (${x.days} days)`,
        date: x.date,
        timeLabel: null,
        details: { kind: "expiry", days: x.days, dayN: x.dayN, firstSale: x.firstSale, quote: x.quote, ...common },
        source,
        sourceUrl: f.url,
        status: "confirmed",
      }),
    );
  }
  for (const r of t.releases) {
    out.push(
      allDayEvent({
        id: `lockup:${f.ticker}:${r.date}:r${r.days}`,
        type: "lockup",
        ticker: f.ticker,
        title: `${f.ticker} lock-up early release (day ${r.days}${pctText(r.pcts)})`,
        date: r.date,
        timeLabel: null,
        details: { kind: "early_release", days: r.days, dayN: r.dayN, pcts: r.pcts, firstSale: r.date, quote: r.quote, ...common },
        source,
        sourceUrl: f.url,
        status: "confirmed",
      }),
    );
  }
  return out;
}

/**
 * S&P 500, MidCap 400 and SmallCap 600 additions and deletions, read from
 * news headlines and summaries (the caller's, for example the news
 * collector's articles). S&P
 * Dow Jones Indices' own announcement pages and PDFs refuse automated
 * clients (HTTP 403), so the announcement is taken as the newswires and
 * the company quote it; a PDF link to spglobal.com in a summary is kept as
 * the source link.
 *
 *   "Centuri Holdings Inc. (NYSE: CTRI) will replace DoubleVerify Holdings
 *    Inc. (NYSE: DV) in the S&P SmallCap 600 effective prior to the opening
 *    of trading on Tuesday, December 1."
 *   "SharkNinja is set to join the S&P 500 before the open on Dec. 2."
 *
 * An addition needs a ticker (an exchange-tagged symbol, a "(CTRI)" in the
 * headline, or the article's single tagged symbol) and an effective date; a
 * deletion only comes from an exchange-tagged "will replace X (NYSE: AES)".
 * Nothing without a stated date is placed on the calendar.
 *
 * Pure: no fs, no network, no clock.
 */

import { addDays } from "../../shared/abnormal.ts";
import { allDayEvent, slug, type MarketEvent } from "./events.ts";

export type SpIndex = "S&P 500" | "S&P MidCap 400" | "S&P SmallCap 600";
export type IndexNews = { id: string | number; headline: string; summary: string; publishedAt: string; symbols: readonly string[]; url: string };
export type IndexChange = { index: SpIndex; ticker: string; action: "add" | "remove"; date: string; other: string | null; quote: string; newsId: string; publishedAt: string; url: string; spUrl: string | null };

const INDEX = /S&(?:amp;)?P\s*(500|MidCap\s*400|SmallCap\s*600)(?:®|\(R\))?/i;
const indexName = (m: string): SpIndex => (/^500/.test(m) ? "S&P 500" : /midcap/i.test(m) ? "S&P MidCap 400" : "S&P SmallCap 600");
const TAGGED = /\((?:NYSE(?:\s+American|\s+Arca)?|NASDAQ|Nasdaq|Cboe(?:\s+BZX)?|BATS)\s*:\s*([A-Z][A-Z.]{0,6}?)\.?\)/g;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const EFFECTIVE =
  /(?:effective\s+(?:prior\s+to\s+the\s+open(?:ing)?(?:\s+of\s+trading)?|before\s+(?:the\s+)?(?:open(?:ing)?|trading\s+opens)(?:\s+of\s+trading)?|as\s+of\s+the\s+open(?:ing)?(?:\s+of\s+trading)?)|(?:prior\s+to|before)\s+(?:the\s+)?(?:open(?:ing)?(?:\s+(?:of\s+trading|bell))?|trading\s+opens|market\s+open))\s+on\s+(?:[A-Z][a-z]+day,?\s+)?([A-Z][a-z]{2,8})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?/i;

/**
 * The effective date stated in a text, with the year the announcement's
 * publication implies when the text gives none. Null when no date is stated. Pure.
 */
export function effectiveDate(text: string, publishedYmd: string): string | null {
  const m = EFFECTIVE.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!.toLowerCase().slice(0, 3)) + 1;
  const day = Number(m[2]);
  if (month < 1 || day < 1 || day > 31) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (m[3]) return `${m[3]}-${pad(month)}-${pad(day)}`;
  let y = Number(publishedYmd.slice(0, 4));
  let d = `${y}-${pad(month)}-${pad(day)}`;
  // An announcement in late December for "January 4" means next year.
  if (d < addDays(publishedYmd, -7)) d = `${++y}-${pad(month)}-${pad(day)}`;
  return d;
}

/** The changes one news item states (often none). Pure. */
export function parseIndexNews(item: IndexNews): IndexChange[] {
  const text = `${item.headline}. ${item.summary}`.replace(/\s+/g, " ");
  if (!INDEX.test(text) || !/\b(join|joins|joining|replace|replaces|replacing|added\s+to|to\s+be\s+added)\b/i.test(text)) return [];
  const published = item.publishedAt.slice(0, 10);
  const spUrl = /https?:\/\/www\.spglobal\.com\/spdji\/\S+?\.pdf/i.exec(text)?.[0] ?? null;
  const base = { newsId: String(item.id), publishedAt: item.publishedAt, url: item.url, spUrl };
  const out: IndexChange[] = [];

  // "A (NYSE: X) will replace B (NYSE: Y) in the S&P SmallCap 600 effective prior to the opening of trading on ..."
  for (const sentence of text.split(/(?<=\.)\s+(?=[A-Z])/)) {
    const tags = [...sentence.matchAll(TAGGED)];
    const idx = INDEX.exec(sentence);
    const date = effectiveDate(sentence, published) ?? effectiveDate(text, published);
    if (!idx || !date) continue;
    const index = indexName(idx[1]!);
    if (tags.length >= 2 && /\b(?:will|to)\s+replace\b/i.test(sentence.slice(tags[0]!.index!, tags[1]!.index!))) {
      const add = tags[0]![1]!.replace(/\./g, "-");
      const rem = tags[1]![1]!.replace(/\./g, "-");
      out.push({ ...base, index, ticker: add, action: "add", date, other: rem, quote: sentence.slice(0, 400) });
      out.push({ ...base, index, ticker: rem, action: "remove", date, other: add, quote: sentence.slice(0, 400) });
    } else if (tags.length >= 1 && /\b(?:set\s+to\s+join|will\s+join|to\s+join|joins|joining|will\s+be\s+added\s+to|to\s+be\s+added\s+to)\b/i.test(sentence)) {
      out.push({ ...base, index, ticker: tags[0]![1]!.replace(/\./g, "-"), action: "add", date, other: null, quote: sentence.slice(0, 400) });
    }
  }
  if (out.length) return out;

  // A headline about one company joining, with the date in the summary: "SharkNinja Set to Join the S&P 500 Index".
  const join = /\b(?:set\s+to\s+join|to\s+join|joins|joining|will\s+join|added\s+to)\s+(?:the\s+)?S&(?:amp;)?P\s*(500|MidCap\s*400|SmallCap\s*600)/i.exec(text);
  const date = effectiveDate(text, published);
  if (!join || !date) return out;
  const paren = /\(([A-Z]{1,5})\)/.exec(item.headline)?.[1];
  const tagged = item.symbols.filter((s) => s !== "SPGI");
  const ticker = paren && (tagged.includes(paren) || !tagged.length) ? paren : tagged.length === 1 ? tagged[0]! : null;
  if (!ticker || /\breplace\b/i.test(item.headline)) return out;
  out.push({ ...base, index: indexName(join[1]!), ticker: ticker.replace(/\./g, "-"), action: "add", date, other: null, quote: (join.index > 200 ? text.slice(join.index - 200, join.index + 200) : text.slice(0, 400)).trim() });
  return out;
}

/**
 * One change per (index, ticker, action) across many news items: the date of
 * the latest item that states one (a later announcement can move it), the
 * spglobal.com link when any item has one. Pure.
 */
export function mergeIndexChanges(changes: readonly IndexChange[]): IndexChange[] {
  const by = new Map<string, IndexChange>();
  for (const c of [...changes].sort((a, b) => (a.publishedAt < b.publishedAt ? -1 : 1))) {
    const k = `${c.index}|${c.ticker}|${c.action}`;
    const had = by.get(k);
    by.set(k, { ...c, other: c.other ?? had?.other ?? null, spUrl: c.spUrl ?? had?.spUrl ?? null });
  }
  return [...by.values()];
}

/** The calendar event of a change. Pure. */
export function indexEvent(c: IndexChange): MarketEvent {
  const verb = c.action === "add" ? "joins" : "leaves";
  return allDayEvent({
    id: `index:${c.ticker}:${c.date}:${c.action}:${slug(c.index)}`,
    type: "index",
    ticker: c.ticker,
    title: `${c.ticker} ${verb} ${c.index}`,
    date: c.date,
    timeLabel: "Before the open",
    details: {
      index: c.index,
      action: c.action,
      ...(c.other ? { [c.action === "add" ? "replaces" : "replacedBy"]: c.other } : {}),
      effective: "prior to the open",
      quote: c.quote,
      announcedAt: c.publishedAt,
      sourceKey: `news:${c.newsId}`,
    },
    source: c.spUrl ? "S&P Dow Jones Indices announcement" : "S&P Dow Jones Indices announcement, as reported in the news",
    sourceUrl: c.spUrl ?? c.url,
    status: "confirmed",
  });
}

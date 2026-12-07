/**
 * News processing: the company's own press release when the article cannot
 * be read (a paywall, a 403) and no SEC filing carries the event.
 *
 * The 8-K EX-99.1 comes first and is handled by the sources step (run.ts
 * gatherSources reads the company's same-day 8-Ks with their EX-99
 * exhibits). When there is none, this module looks for the release:
 *
 *   1. the company's newsroom and investor relations pages, from its web
 *      domain (Yahoo's company profile): newsroom.<domain>, <www>/newsroom,
 *      investors.<domain>/news-releases, ir.<domain>/news-releases, ...
 *   2. the wire services' search pages for the company's name: GlobeNewswire,
 *      PR Newswire, Business Wire.
 *
 * On each listing page the link to the release is picked by pickReleaseLink:
 * the headline's words, the company's name and the date (in the link's text
 * or its URL, the item's day or the two days before). The release is read
 * through the Desk's safe article reader (lib/desk/tools/news.ts
 * fetchArticleHtml: public addresses only, every redirect hop checked,
 * ports 80/443, timeout and size cap; the big-header fetch of
 * lib/news/http.ts underneath). Every page tried is reported, so the card
 * can say which source was used or why none was.
 *
 * Server only for the I/O; pickReleaseLink, releaseDates, newsroomPages and
 * wirePages are pure.
 */

import { extractArticleText, fetchArticleHtml, capText } from "../../desk/tools/news.ts";
import { yahooSummary } from "../../desk/tools/yahoo.ts";
import { addDays } from "../../../../../packages/engine/src/study/abnormal.ts";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const STOP = new Set("a an and are as at be by for from has have in into is it its of on or that the this to was were will with after amid says said stock shares why what how new inc corp co ltd company announces announced reports reported".split(" "));

/** The ways a release page writes the dates from `day` back to two days before. Pure. */
export function releaseDates(day: string): string[] {
  const out: string[] = [];
  for (let i = 0; i <= 2; i++) {
    const d = addDays(day, -i);
    const [y, m, dd] = d.split("-").map(Number) as [number, number, number];
    const month = MONTHS[m - 1]!;
    out.push(d, d.replace(/-/g, ""), `${month} ${dd}, ${y}`, `${month.slice(0, 3)} ${dd}, ${y}`, `${month.slice(0, 3)}. ${dd}, ${y}`, `${m}/${dd}/${y}`, `${String(m).padStart(2, "0")}/${String(dd).padStart(2, "0")}/${y}`);
  }
  return out;
}

const contentWords = (s: string) => [...new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)))];

export type PickedLink = { url: string; title: string; score: number };

/**
 * The listing page's link most likely to be the release: at least two of
 * the headline's words, or one with the date, in the link's text or URL,
 * plus the company's name unless the page is the company's own. Pure.
 */
export function pickReleaseLink(html: string, pageUrl: string, want: { headline: string; company: string; day: string; ownSite: boolean }): PickedLink | null {
  const keys = contentWords(want.headline).filter((w) => !contentWords(want.company).includes(w));
  const name = contentWords(want.company)[0] ?? "";
  const dates = releaseDates(want.day);
  let best: PickedLink | null = null;
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,600}?)<\/a>/gi)) {
    let url: URL;
    try {
      url = new URL(m[1]!.trim(), pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const text = m[2]!.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    if (text.length < 12) continue;
    const hay = `${text} ${decodeURIComponent(url.pathname).replace(/[-_/]+/g, " ")}`.toLowerCase();
    const hits = keys.filter((k) => hay.includes(k)).length;
    const dated = dates.some((d) => hay.includes(d.toLowerCase()) || url.pathname.includes(d));
    const named = want.ownSite || (name !== "" && hay.includes(name));
    if (!named || (hits < 2 && !(hits >= 1 && dated))) continue;
    const score = hits + (dated ? 2 : 0);
    if (!best || score > best.score) best = { url: url.toString(), title: text.slice(0, 200), score };
  }
  return best;
}

/** Newsroom and investor relations listing pages for a company web site. Pure. */
export function newsroomPages(website: string): string[] {
  let host: string;
  try {
    host = new URL(/^https?:\/\//.test(website) ? website : `https://${website}`).hostname.toLowerCase();
  } catch {
    return [];
  }
  const base = host.replace(/^www\./, "");
  return [`https://newsroom.${base}/`, `https://www.${base}/newsroom`, `https://www.${base}/news`, `https://investors.${base}/news-releases`, `https://investor.${base}/news-releases`, `https://ir.${base}/news-releases`, `https://ir.${base}/press-releases`, `https://investors.${base}/news-events/press-releases`];
}

/** The wire services' search pages for a company name. Pure. */
export function wirePages(company: string): { wire: string; url: string }[] {
  const q = encodeURIComponent(company);
  return [
    { wire: "GlobeNewswire", url: `https://www.globenewswire.com/search/keyword/${q}` },
    { wire: "PR Newswire", url: `https://www.prnewswire.com/search/news/?keyword=${q}` },
    { wire: "Business Wire", url: `https://www.businesswire.com/newsroom?language=en&keywords=${q}` },
  ];
}

/** "CARDINAL HEALTH INC" -> "Cardinal Health": the name as releases write it. Pure. */
export function plainCompany(name: string): string {
  const cut = name
    .replace(/\/[A-Z]{2}\/?$/i, "")
    .replace(/[,.]/g, " ")
    .replace(/\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|sa|nv|ag|lp|llc)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const base = cut || name.trim();
  return base === base.toUpperCase() ? base.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : base;
}

export type ReleaseFound = { url: string; title: string; via: string; text: string; chars: number; truncated: boolean };
export type ReleaseSearch = { found: ReleaseFound | null; tried: string[] };

const PAGE_MS = 9_000;
const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 120);

/** Looks for the release; never throws. `deps.fetchHtml` replaces the safe reader in tests. */
export async function findPressRelease(
  input: { ticker: string; company: string; headline: string; day: string; maxChars: number },
  deps: { fetchHtml?: (url: string, signal: AbortSignal) => Promise<{ html: string; finalUrl: string }>; website?: string | null } = {},
): Promise<ReleaseSearch> {
  input = { ...input, company: plainCompany(input.company) };
  const fetchHtml = deps.fetchHtml ?? ((u: string, s: AbortSignal) => fetchArticleHtml(u, s));
  const tried: string[] = [];
  let website = deps.website ?? null;
  if (website === undefined || website === null) {
    try {
      const p = (await yahooSummary(input.ticker.replace(/\./g, "-"), "assetProfile", AbortSignal.timeout(PAGE_MS))) as { assetProfile?: { website?: string } } | null;
      website = p?.assetProfile?.website ?? null;
    } catch (err) {
      tried.push(`company profile (${why(err)})`);
    }
  }
  const pages = [...(website ? newsroomPages(website).map((url) => ({ via: "the company's newsroom", url, own: true })) : []), ...wirePages(input.company).map((w) => ({ via: w.wire, url: w.url, own: false }))];
  const picks = await Promise.all(
    pages.map(async (p) => {
      try {
        const { html, finalUrl } = await fetchHtml(p.url, AbortSignal.timeout(PAGE_MS));
        const link = pickReleaseLink(html, finalUrl, { headline: input.headline, company: input.company, day: input.day, ownSite: p.own });
        tried.push(`${p.url} (${link ? "release link found" : "no matching link"})`);
        return link ? { ...p, link } : null;
      } catch (err) {
        tried.push(`${p.url} (${why(err)})`);
        return null;
      }
    }),
  );
  const ranked = picks.filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.link.score - a.link.score);
  for (const c of ranked.slice(0, 3)) {
    try {
      const { html, finalUrl } = await fetchHtml(c.link.url, AbortSignal.timeout(PAGE_MS * 2));
      const { text } = extractArticleText(html);
      if (text.length < 400) {
        tried.push(`${c.link.url} (too little text)`);
        continue;
      }
      const capped = capText(text, input.maxChars);
      return { found: { url: finalUrl, title: c.link.title, via: c.via, text: capped.text, chars: text.length, truncated: capped.truncated }, tried };
    } catch (err) {
      tried.push(`${c.link.url} (${why(err)})`);
    }
  }
  return { found: null, tried };
}

/**
 * News classification v1, step 1 (no model): source rows from the news store
 * (public.news_items, public.news_filings) become stories.
 *
 *   - Dedupe. Rows are taken oldest first. An article whose normalized
 *     headline (relevance.ts headlineKey) matches an article story sharing a
 *     ticker, or whose URL matches one, within EXACT_WINDOW_H joins it
 *     ("exact"). An article whose headline words overlap an earlier
 *     article's by at least NEAR_JACCARD (word sets without stopwords, both
 *     with NEAR_MIN_WORDS or more), with the same numbers, within
 *     NEAR_WINDOW_H, sharing a ticker, joins it too ("near"). The bar is
 *     high on purpose: "TD Cowen Maintains Buy on Agilent" and "Stifel
 *     Maintains Buy on Agilent" are two events. Filings are
 *     merged only by accession (unique already): two filings are two events.
 *     Articles and filings never merge.
 *   - Pre-filter. A story whose first headline is clickbait
 *     (relevance.ts clickbaitRule) is kept, labeled impact "none" by rule
 *     and never sent to the model.
 *   - Timestamps. event_at: a filing's EDGAR acceptance (news_filings
 *     .published_at once the header was read, "sec_acceptance"; the feed's
 *     time before that, "sec_feed"); an article's publisher time
 *     ("published_at": v1 has no better estimate). published_at: the
 *     earliest source's publisher time. Measurement uses the earlier of the
 *     two (measureAt).
 *
 * Pure: no fs, no network, no clock.
 */

import crypto from "node:crypto";
import { clickbaitRule, headlineKey, mentionAt, nameAliases, firstSentence, type ClickbaitRule } from "../../../../apps/web/lib/news/relevance.ts";

export type SourceTable = "news_items" | "news_filings";
export type StoryKind = "news" | "filing";

/** One row of the news store, as the classifier reads it. */
export type SourceRow = {
  table: SourceTable;
  id: number;
  symbols: string[];
  headline: string;
  summary: string;
  /** Publisher ("Yahoo"), or "SEC EDGAR" for a filing. */
  source: string;
  url: string;
  /** ISO time: Finnhub's datetime, or the filing's acceptance (feed time until enriched). */
  publishedAt: string;
  /** Filings only. */
  form?: string;
  items?: string[];
  /** Filings: the header (with the acceptance time) has been read. */
  enriched?: boolean;
};

export type EventAtBasis = "sec_acceptance" | "sec_feed" | "published_at";
export type PrefilterRule = ClickbaitRule;
export type MatchKind = "first" | "exact" | "near";

export type StorySource = { table: SourceTable; id: number; match: MatchKind; similarity: number | null; headline: string; publisher: string; publishedAt: string };

export type Story = {
  /** "news:<first article id>" or "filing:<filing id>". */
  id: string;
  kind: StoryKind;
  headline: string;
  body: string;
  source: string;
  url: string;
  form: string;
  items: string[];
  /** Every source's tickers. */
  symbols: string[];
  eventAt: string;
  eventAtBasis: EventAtBasis;
  publishedAt: string;
  prefilter: PrefilterRule | null;
  sources: StorySource[];
  /** The ticker chosen in code as the story's subject (primaryTicker), set before classification. */
  primary?: string | null;
};

export const EXACT_WINDOW_H = 72;
export const NEAR_WINDOW_H = 36;
export const NEAR_JACCARD = 0.85;
export const NEAR_MIN_WORDS = 5;

const STOP = new Set(
  "a an the and or of to in on for at by with from as is are was were be been it its this that these those after before over under into amid about than vs vs. says said say new up down".split(" "),
);

/** Headline words for the near-duplicate test: lowercase, no punctuation, no stopwords. Pure. */
export function headlineWords(headline: string): Set<string> {
  const words = headlineKey(headline)
    .replace(/&amp;/g, "&")
    .replace(/[^a-z0-9$%.&' ]+/g, " ")
    .split(" ")
    .map((w) => w.replace(/^[.']+|[.']+$/g, ""))
    .filter((w) => w && !STOP.has(w));
  return new Set(words);
}

/** The numbers in a headline ("$38", "5.9%", "Q3", "2026"), which near duplicates must share. Pure. */
export function headlineNumbers(headline: string): string {
  return [...new Set(headline.toLowerCase().match(/\d[\d,.]*/g) ?? [])].map((n) => n.replace(/[,.]+$/, "").replace(/,/g, "")).sort().join("|");
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * A URL without scheme, "www.", fragment and trailing slash, for spotting the
 * same article twice. The query stays: Finnhub's links differ only there
 * (finnhub.io/api/news?id=...). Pure.
 */
export function urlKey(url: string): string {
  return url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/#.*$/, "").replace(/\/+(\?|$)/, "$1");
}

/** The pre-filter rule a source row falls under, or null. Filings are never clickbait. Pure. */
export function prefilterRule(row: Pick<SourceRow, "table" | "headline">): PrefilterRule | null {
  return row.table === "news_items" ? clickbaitRule(row.headline) : null;
}

/** Event time of a source row and how it was set. Pure. */
export function eventTime(row: Pick<SourceRow, "table" | "publishedAt" | "enriched">): { eventAt: string; basis: EventAtBasis } {
  if (row.table === "news_filings") return { eventAt: row.publishedAt, basis: row.enriched === false ? "sec_feed" : "sec_acceptance" };
  return { eventAt: row.publishedAt, basis: "published_at" };
}

/** The instant measurement starts from: the earlier of event_at and published_at. Pure. */
export function measureAt(story: Pick<Story, "eventAt" | "publishedAt">): string {
  return Date.parse(story.eventAt) <= Date.parse(story.publishedAt) ? story.eventAt : story.publishedAt;
}

const NY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/** The America/New_York calendar day ("2026-12-02") of an instant. Pure. */
export function nyDay(iso: string | number): string {
  return NY_DAY.format(new Date(iso));
}

/** [start, end) of a New York calendar day as ISO instants (midnight to midnight, either offset). Pure. */
export function nyDayBounds(day: string): { start: string; end: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`not a day: ${day} (want YYYY-MM-DD)`);
  const midnight = (d: string, y: number, mo: number, da: number) => {
    // New York midnight is 04:00 or 05:00 UTC; the right one is the first instant of that day there.
    for (const h of [4, 5]) {
      const t = Date.UTC(y, mo - 1, da, h);
      if (nyDay(t) === d && nyDay(t - 1) !== d) return new Date(t).toISOString();
    }
    throw new Error(`no New York midnight for ${d}`);
  };
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const next = new Date(Date.UTC(y, mo - 1, da + 1)).toISOString().slice(0, 10);
  const [ny, nmo, nda] = next.split("-").map(Number) as [number, number, number];
  return { start: midnight(day, y, mo, da), end: midnight(next, ny, nmo, nda) };
}

/**
 * The stories of one New York day: those whose earliest timestamp
 * (measureAt: the earlier of event_at and published_at) falls on it. Pure.
 */
export function storiesOnDay<S extends Pick<Story, "eventAt" | "publishedAt">>(stories: readonly S[], day: string): S[] {
  return stories.filter((s) => nyDay(measureAt(s)) === day);
}

/** Pre-filter counts for a subset of stories (one day's), as buildStories reports them for all. Pure. */
export function storyCounts(stories: readonly Story[]): PrefilterCounts {
  const byRule: PrefilterCounts["byRule"] = {};
  for (const s of stories) if (s.prefilter) byRule[s.prefilter] = (byRule[s.prefilter] ?? 0) + 1;
  const sources = stories.flatMap((s) => s.sources);
  return {
    rows: sources.length,
    stories: stories.length,
    exactDuplicates: sources.filter((x) => x.match === "exact").length,
    nearDuplicates: sources.filter((x) => x.match === "near").length,
    byRule,
    toModel: stories.filter((s) => !s.prefilter).length,
  };
}

const kindOf = (t: SourceTable): StoryKind => (t === "news_filings" ? "filing" : "news");

function newStory(row: SourceRow): Story {
  const kind = kindOf(row.table);
  const { eventAt, basis } = eventTime(row);
  return {
    id: `${kind}:${row.id}`,
    kind,
    headline: row.headline.trim(),
    body: row.summary.trim(),
    source: row.source,
    url: row.url,
    form: row.form ?? "",
    items: row.items ?? [],
    symbols: [...new Set(row.symbols)].sort(),
    eventAt,
    eventAtBasis: basis,
    publishedAt: row.publishedAt,
    prefilter: prefilterRule(row),
    sources: [{ table: row.table, id: row.id, match: "first", similarity: null, headline: row.headline, publisher: row.source, publishedAt: row.publishedAt }],
  };
}

/** Counts of what dedupe and the pre-filter did, for the run log. */
export type PrefilterCounts = {
  rows: number;
  stories: number;
  exactDuplicates: number;
  nearDuplicates: number;
  /** Stories labeled by each clickbait rule (no model call). */
  byRule: Partial<Record<PrefilterRule, number>>;
  /** Stories left for the model. */
  toModel: number;
};

/** An earlier story a new row may join (from the store, for incremental runs). */
export type KnownStory = Pick<Story, "id" | "kind" | "headline" | "url" | "symbols" | "publishedAt">;

/**
 * Groups source rows into stories. `known` are stories already stored (the
 * live job passes the last few days'), which new rows may join; joins to
 * them come back in `links`. Pure.
 */
export function buildStories(rows: readonly SourceRow[], known: readonly KnownStory[] = []): { stories: Story[]; links: Array<{ storyId: string; source: StorySource }>; counts: PrefilterCounts } {
  const sorted = [...rows].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt) || a.id - b.id);
  type Slot = { story: Story | null; known: KnownStory | null; id: string; kind: StoryKind; at: number; key: string; url: string; words: Set<string>; numbers: string; symbols: Set<string> };
  const slots: Slot[] = [];
  const byKey = new Map<string, Slot[]>();
  const byUrl = new Map<string, Slot>();
  const add = (s: Slot) => {
    slots.push(s);
    const list = byKey.get(s.key);
    if (list) list.push(s);
    else byKey.set(s.key, [s]);
    if (s.url) byUrl.set(`${s.kind}|${s.url}`, s);
  };
  for (const k of known) {
    add({ story: null, known: k, id: k.id, kind: k.kind, at: Date.parse(k.publishedAt), key: `${k.kind}|${headlineKey(k.headline)}`, url: urlKey(k.url), words: headlineWords(k.headline), numbers: headlineNumbers(k.headline), symbols: new Set(k.symbols) });
  }
  const stories: Story[] = [];
  const links: Array<{ storyId: string; source: StorySource }> = [];
  let exact = 0;
  let near = 0;
  for (const row of sorted) {
    const kind = kindOf(row.table);
    const at = Date.parse(row.publishedAt);
    const key = `${kind}|${headlineKey(row.headline)}`;
    const url = urlKey(row.url);
    const within = (s: Slot, hours: number) => Math.abs(at - s.at) <= hours * 3_600_000;
    let hit: Slot | null = null;
    let match: MatchKind = "exact";
    let similarity: number | null = 1;
    // Tickers in common (or none on either side): the same headline under unrelated tickers stays apart.
    const overlaps = (s: Slot) => (!row.symbols.length && !s.symbols.size) || row.symbols.some((t) => s.symbols.has(t));
    if (kind === "news") {
      hit = (byKey.get(key) ?? []).find((s) => within(s, EXACT_WINDOW_H) && overlaps(s)) ?? null;
      const u = url ? byUrl.get(`${kind}|${url}`) : undefined;
      if (!hit && u && within(u, EXACT_WINDOW_H)) hit = u;
      if (!hit) {
        const words = headlineWords(row.headline);
        const numbers = headlineNumbers(row.headline);
        if (words.size >= NEAR_MIN_WORDS) {
          let best = 0;
          for (let i = slots.length - 1; i >= 0; i--) {
            const s = slots[i]!;
            if (s.kind !== "news" || !within(s, NEAR_WINDOW_H) || s.words.size < NEAR_MIN_WORDS) continue;
            if (!row.symbols.length || !overlaps(s) || s.numbers !== numbers) continue;
            const j = jaccard(words, s.words);
            if (j >= NEAR_JACCARD && j > best) {
              best = j;
              hit = s;
            }
          }
          if (hit) {
            match = "near";
            similarity = Math.round(best * 1000) / 1000;
          }
        }
      }
    }
    const source: StorySource = { table: row.table, id: row.id, match, similarity, headline: row.headline, publisher: row.source, publishedAt: row.publishedAt };
    if (hit) {
      if (match === "exact") exact++;
      else near++;
      if (hit.story) {
        hit.story.sources.push(source);
        hit.story.symbols = [...new Set([...hit.story.symbols, ...row.symbols])].sort();
      } else links.push({ storyId: hit.id, source });
      for (const t of row.symbols) hit.symbols.add(t);
      continue;
    }
    const story = newStory(row);
    stories.push(story);
    add({ story, known: null, id: story.id, kind, at, key, url, words: headlineWords(row.headline), numbers: headlineNumbers(row.headline), symbols: new Set(row.symbols) });
  }
  const byRule: PrefilterCounts["byRule"] = {};
  for (const s of stories) if (s.prefilter) byRule[s.prefilter] = (byRule[s.prefilter] ?? 0) + 1;
  return {
    stories,
    links,
    counts: { rows: rows.length, stories: stories.length, exactDuplicates: exact, nearDuplicates: near, byRule, toModel: stories.filter((s) => !s.prefilter).length },
  };
}

/** sha256 of the text a story is classified on (headline and body), stored with it for audits. Pure. */
export function storyTextHash(story: Pick<Story, "headline" | "body">): string {
  return crypto.createHash("sha256").update(`${story.headline}\n${story.body}`).digest("hex");
}

/**
 * The ticker a story is mainly about, chosen in code (its graph links go to
 * the model as context): a filing's filer (its headline starts with the
 * ticker), else the tagged ticker named earliest in the headline, then in
 * the body's first sentence, else the first tagged ticker. Pure.
 */
export function primaryTicker(story: Pick<Story, "kind" | "headline" | "body" | "symbols">, names: ReadonlyMap<string, string>): string | null {
  if (!story.symbols.length) return null;
  if (story.kind === "filing") {
    const lead = /^([A-Z][A-Z0-9.-]{0,9})\s/.exec(story.headline)?.[1];
    if (lead && story.symbols.includes(lead)) return lead;
  }
  const at = (text: string) =>
    story.symbols
      .map((s) => ({ s, i: mentionAt(text, s, nameAliases(names.get(s) ?? "")) }))
      .filter((h) => h.i >= 0)
      .sort((a, b) => a.i - b.i)[0]?.s ?? null;
  return at(story.headline) ?? at(firstSentence(story.body)) ?? story.symbols[0] ?? null;
}

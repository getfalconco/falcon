/**
 * What's moving with real data: stored headlines (GET /api/news, Supabase
 * news_items and news_filings) instead of Falcon's AI brief, in the spec's
 * order: stories on the member's holdings first ("In your portfolio"), then
 * the market's high-impact news. Each line is the news classifier's one-line
 * summary when the story has one, else its headline, with its source.
 *
 * Pure: the rows are parameters.
 */

/** The fields of /api/news's NewsItem this reads. */
export type HeadlineRow = {
  id: number;
  kind: "news" | "filing";
  label: string;
  headline: string;
  url: string;
  related: string[];
  datetime: string;
  classification: { impact: string; summary: string } | null;
};

export type Headline = {
  key: string;
  text: string;
  /** The source label ("Yahoo, Dec 18, 2026", "SEC EDGAR, 8-K, Dec 18, 2026") and its link. */
  source: { label: string; url: string };
  /** The held ticker it is about, for the "In your portfolio" tag; null for general news. */
  yours: string | null;
  tickers: string[];
  at: number;
};

/** Stories older than this are not "what's moving" any more (3 days: Friday's news still shows on a Sunday). */
export const HEADLINE_MAX_AGE_MS = 72 * 3_600_000;

function toHeadline(r: HeadlineRow, held: ReadonlySet<string>): Headline {
  const summary = r.classification?.summary?.trim();
  return {
    key: `${r.kind}:${r.id}`,
    text: summary && summary.length >= 20 ? summary : r.headline.trim(),
    source: { label: r.label, url: r.url },
    yours: r.related.find((t) => held.has(t)) ?? null,
    tickers: r.related,
    at: Date.parse(r.datetime),
  };
}

/**
 * Up to `max` lines: the holdings' stories (newest first, one per ticker so a
 * single name cannot fill the card), then general stories not already shown.
 * Rows older than HEADLINE_MAX_AGE_MS or with no text are left out.
 */
export function orderHeadlines(personal: readonly HeadlineRow[], general: readonly HeadlineRow[], held: ReadonlySet<string>, nowMs: number, max = 5): Headline[] {
  const fresh = (r: HeadlineRow) => r.headline.trim() && nowMs - Date.parse(r.datetime) <= HEADLINE_MAX_AGE_MS;
  const out: Headline[] = [];
  const seen = new Set<string>();
  const usedTickers = new Set<string>();
  const byNewest = (rows: readonly HeadlineRow[]) => [...rows].filter(fresh).sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime));
  for (const r of byNewest(personal)) {
    const h = toHeadline(r, held);
    if (!h.yours || seen.has(h.key) || usedTickers.has(h.yours)) continue;
    seen.add(h.key);
    usedTickers.add(h.yours);
    out.push(h);
    if (out.length >= Math.min(3, max)) break;
  }
  for (const r of byNewest(general)) {
    if (out.length >= max) break;
    const h = toHeadline(r, held);
    if (seen.has(h.key)) continue;
    seen.add(h.key);
    out.push(h);
  }
  return out;
}

/** "12m ago", "3h ago", "yesterday". */
export function agoText(at: number, nowMs: number): string {
  const min = Math.max(1, Math.round((nowMs - at) / 60_000));
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h}h ago` : "yesterday";
}

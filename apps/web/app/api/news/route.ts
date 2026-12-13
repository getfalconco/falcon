import { NextResponse } from "next/server";
import type pg from "pg";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";
import { shortForm } from "@/lib/news/filings";
import { newsSourceLabel } from "@/lib/news/label";
import { parseLabelFilter, type NewsLabel } from "@/lib/news/labels";
import { countNews, createNewsPool, parseNewsCursor, readNewsPage, type NewsKind } from "@/lib/news/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Temporary: company news and SEC filings for every US-listed company, to
 * test pulling news into Falcon.
 *
 *   GET /api/news[?symbol=AAPL | ?symbols=AAPL,NVDA][&kind=news|filing][&impact=high,mid][&event_type=m_and_a,...][&limit=200][&order=desc|asc][&before=C | &after=C][&count=1]
 *     ->  200 { items: NewsItem[], nextBefore, nextAfter, total?, fetchedAt }
 *     ->  400 { error } on a bad symbol, kind, impact, event_type, order or cursor
 *     ->  503 { error } when DATABASE_URL is not set or the tables cannot be read
 *
 * Reads public.news_items (publishers' articles, collected from Finnhub by
 * netlify/functions/news-sweep.mts) merged with public.news_filings (SEC
 * EDGAR filings, also netlify/functions/news-sweep.mts) through
 * lib/news/store.ts. `order=desc` (the default) is newest first and pages
 * back with `before` = the previous page's nextBefore; `order=asc` starts at
 * the oldest stored row and pages forward with `after` = nextAfter. Cursors
 * are a row's time and id ("ISO_id"), so rows published in the same second
 * are never skipped or repeated; a plain ISO time still works for `before`.
 * `count=1` adds `total`, the rows stored for the filter (before the
 * read-time clickbait and repeat checks).
 *
 * `symbols` (up to 50) keeps rows tagged with any of them: the Today page
 * reads its holdings' stories this way, so only those rows leave the
 * database. Not with `symbol` or `count`.
 *
 * `impact` (high, mid, low, none, unclassified) and `event_type` (the
 * classifier's types) keep rows whose newest classification matches, in the
 * database query itself (lib/news/labels.ts labelFilterSql): pages stay
 * full, the cursors walk every stored row under the filter, and `total`
 * counts the matches.
 *
 * Each item carries its news classification (lib/news/labels.ts: impact,
 * event type, affected tickers, summary), read in one batched query for the
 * page's rows, or null when the row has none yet or the classification
 * tables are not there.
 */

export type NewsItem = {
  id: number;
  /** "news" for a publisher's article, "filing" for an SEC EDGAR filing. */
  kind: "news" | "filing";
  /** The source label Falcon AI uses too: "Yahoo, Nov 20, 2026" or "SEC EDGAR, 8-K, Nov 9, 2026". */
  label: string;
  /** Filings: the form ("8-K", "6-K", "13D"...). Empty for articles. */
  form: string;
  category: string;
  headline: string;
  summary: string;
  source: string;
  url: string;
  image: string;
  /** Tickers the article was listed under. */
  related: string[];
  /** ISO time the story was published. */
  datetime: string;
  /** The news classification of the row's story, or null when it has none. */
  classification: NewsLabel | null;
};

const DEFAULT_LIMIT = 200;
const MAX_SYMBOLS = 50;
const SYMBOL = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/;
const MAX_LIMIT = 500;

let pool: pg.Pool | null = null;

export async function GET(request: Request) {
  const limited = rateLimit(`news:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limited.ok) return tooManyRequests(limited.retryAfter);

  const noStore = { "Cache-Control": "no-store" };
  const url = process.env.DATABASE_URL;
  if (!url) return NextResponse.json({ error: "DATABASE_URL is not set" }, { status: 503, headers: noStore });

  const params = new URL(request.url).searchParams;
  const symbol = (params.get("symbol") ?? "").trim().toUpperCase();
  if (symbol && !SYMBOL.test(symbol)) return NextResponse.json({ error: "Bad symbol" }, { status: 400, headers: noStore });
  const symbolsParam = (params.get("symbols") ?? "").trim().toUpperCase();
  const symbols = symbolsParam ? [...new Set(symbolsParam.split(",").map((s) => s.trim()))] : [];
  if (symbols.length > MAX_SYMBOLS || symbols.some((s) => !SYMBOL.test(s)) || (symbol && symbols.length)) {
    return NextResponse.json({ error: "Bad symbols" }, { status: 400, headers: noStore });
  }
  const orderParam = params.get("order") ?? "";
  if (orderParam && orderParam !== "asc" && orderParam !== "desc") return NextResponse.json({ error: "Bad order" }, { status: 400, headers: noStore });
  const order = orderParam === "asc" ? "asc" : "desc";
  // The cursor matches the order: before for newest first, after for oldest first.
  const cursorParam = params.get(order === "asc" ? "after" : "before") ?? "";
  const cursor = cursorParam ? parseNewsCursor(cursorParam) : null;
  if (cursorParam && !cursor) return NextResponse.json({ error: `Bad ${order === "asc" ? "after" : "before"} cursor` }, { status: 400, headers: noStore });
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(Number(params.get("limit")) || DEFAULT_LIMIT)));
  const kindParam = params.get("kind") ?? "";
  const kind: NewsKind | "" = kindParam === "news" || kindParam === "filing" ? kindParam : "";
  if (kindParam && !kind) return NextResponse.json({ error: "Bad kind" }, { status: 400, headers: noStore });
  const labelFilter = parseLabelFilter(params.get("impact"), params.get("event_type"));
  if (!labelFilter.ok) return NextResponse.json({ error: labelFilter.error }, { status: 400, headers: noStore });

  pool ??= createNewsPool(url, 2);
  let rows;
  let next: string | null;
  let total: number | undefined;
  try {
    const filter = { symbol: symbol || undefined, kind: kind === "" ? undefined : kind, labelFilter: labelFilter.filter };
    const [page, count] = await Promise.all([
      readNewsPage(pool, { ...filter, symbols: symbols.length ? symbols : undefined, limit, order, cursor: cursor ?? undefined, labels: true }),
      params.get("count") === "1" && !symbols.length ? countNews(pool, filter) : Promise.resolve(undefined),
    ]);
    rows = page.rows;
    next = page.next;
    total = count;
  } catch (err) {
    await logSystemError("api/news", err, { route: "/api/news" });
    return NextResponse.json({ error: "Could not read news" }, { status: 503, headers: noStore });
  }

  const items: NewsItem[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: newsSourceLabel(r),
    form: r.kind === "filing" ? shortForm(r.form) : "",
    category: r.category,
    headline: r.headline,
    summary: r.summary,
    source: r.source,
    url: r.url,
    image: r.image,
    related: r.symbols,
    datetime: r.publishedAt,
    classification: r.classification ?? null,
  }));

  return NextResponse.json(
    {
      items,
      nextBefore: order === "desc" ? next : null,
      nextAfter: order === "asc" ? next : null,
      ...(total !== undefined ? { total } : {}),
      fetchedAt: new Date().toISOString(),
    },
    // Netlify's CDN keys cached responses without the query string unless told,
    // so every ?symbol= would get whichever feed was cached first.
    { headers: { "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=120", "Netlify-Vary": "query=symbol|symbols|kind|impact|event_type|limit|order|before|after|count" } },
  );
}

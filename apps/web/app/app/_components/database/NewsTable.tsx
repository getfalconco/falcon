"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef, FilterFn, SortingState } from "@tanstack/react-table";
import { ExternalLink, Link2, RotateCw } from "lucide-react";
import type { NewsItem } from "@/app/api/news/route";
import { SortHeader, Table20, type Table20Action, type Table20ColumnMeta } from "@/components/ui/table-20";
import { Badge } from "@/components/ui/table-20-utils/badge";
import { Button } from "@/components/ui/table-20-utils/button";
import { useWorkspace } from "../context";
import { MONO } from "../parts";
import { CardHeader } from "../shell/ui";

/**
 * The Database workspace's News table: the company news stored in
 * news_items from Finnhub (GET /api/news?kind=news, so SEC filings stay out),
 * 25 to 500 rows a page (kept per workspace in this browser). The Time
 * column sorts on the server across everything stored: newest first pages
 * back with the API's `before` cursor, oldest first starts at the oldest
 * stored row and pages forward with `after`. Pages already seen are kept.
 * Only Time sorts; the other columns keep the server's order. The filter box
 * sends a ticker-shaped word to the server as ?symbol= (falling back to all
 * news when that ticker has none) and filters the page's headlines and
 * tickers in the browser.
 */

const PAGE_SIZES = [25, 50, 100, 200, 500];
const DEFAULT_PAGE_SIZE = 50;
const SETTINGS_KEY = "falcon.database.news.v1";
const TICKER = /^[A-Za-z]{1,5}([.-][A-Za-z]{1,2})?$/;

type Order = "desc" | "asc";
type Page = { items: NewsItem[]; next: string | null; total?: number };

function readPageSize(key: string): number {
  try {
    const saved = Number(JSON.parse(localStorage.getItem(key) ?? "{}")?.pageSize);
    return PAGE_SIZES.includes(saved) ? saved : DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
  }
}

function writePageSize(key: string, pageSize: number) {
  try {
    localStorage.setItem(key, JSON.stringify({ pageSize }));
  } catch {
    // Storage blocked: the size lasts for this visit.
  }
}

const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const ET_FULL = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "medium" });

/** "Nov 28 16:05" in New York time. */
function etShort(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const p = Object.fromEntries(ET_PARTS.formatToParts(t).map((x) => [x.type, x.value]));
  return `${p.month} ${p.day} ${p.hour}:${p.minute}`;
}

function etFull(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${ET_FULL.format(t)} ET` : "";
}

async function fetchPage(q: { symbol: string; order: Order; limit: number; cursor: string | null }): Promise<Page> {
  const params = new URLSearchParams({ kind: "news", limit: String(q.limit), order: q.order });
  if (q.symbol) params.set("symbol", q.symbol);
  if (q.cursor) params.set(q.order === "asc" ? "after" : "before", q.cursor);
  else params.set("count", "1");
  const res = await fetch(`/api/news?${params}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as {
    items?: NewsItem[];
    nextBefore?: string | null;
    nextAfter?: string | null;
    total?: number;
    error?: string;
  } | null;
  if (!res.ok || !body?.items) throw new Error(body?.error ?? `Could not load news (HTTP ${res.status})`);
  return { items: body.items, next: (q.order === "asc" ? body.nextAfter : body.nextBefore) ?? null, total: body.total };
}

/** "Nov 27 09:00 to Nov 27 14:12 ET": the times the page covers, oldest first. */
function rangeLabel(items: NewsItem[]): string {
  const times = items.map((n) => Date.parse(n.datetime)).filter(Number.isFinite);
  if (!times.length) return "";
  const lo = new Date(Math.min(...times)).toISOString();
  const hi = new Date(Math.max(...times)).toISOString();
  return `${etShort(lo)} to ${etShort(hi)} ET`;
}

/** Headline text, or a ticker the row is listed under. */
const matchNews: FilterFn<NewsItem> = (row, _columnId, value) => {
  const q = String(value ?? "").trim().toLowerCase();
  if (!q) return true;
  const n = row.original;
  return n.headline.toLowerCase().includes(q) || n.related.some((t) => t.toLowerCase().startsWith(q));
};

function copy(text: string) {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

const ACTIONS: Table20Action<NewsItem>[] = [
  { label: "Open article", icon: ExternalLink, onSelect: (n) => window.open(n.url, "_blank", "noopener,noreferrer") },
  { label: "Copy link", icon: Link2, onSelect: (n) => copy(n.url) },
];

const meta = (m: Table20ColumnMeta) => m;

export function NewsTable() {
  const settingsKey = `${SETTINGS_KEY}:${useWorkspace().userId}`;
  const [pageSize, setPageSize] = useState(() => readPageSize(settingsKey));
  const [order, setOrder] = useState<Order>("desc");
  const [query, setQuery] = useState("");
  const [candidate, setCandidate] = useState("");
  /** The ticker sent to the server, when the filter is one with news. */
  const [serverSymbol, setServerSymbol] = useState("");
  const [pages, setPages] = useState<Page[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => {
      const q = query.trim();
      setCandidate(TICKER.test(q) ? q.toUpperCase() : "");
    }, 350);
    return () => clearTimeout(id);
  }, [query]);

  /** First page for the current filter; drops the pages kept so far. */
  const reload = useCallback(async () => {
    const req = ++request.current;
    setBusy(true);
    setError(null);
    try {
      let symbol = candidate;
      let page = await fetchPage({ symbol, order, limit: pageSize, cursor: null });
      // A word that is not a ticker with news ("apple"): all news, filtered by headline in the browser.
      if (symbol && page.items.length === 0) {
        symbol = "";
        page = await fetchPage({ symbol, order, limit: pageSize, cursor: null });
      }
      if (req !== request.current) return;
      setServerSymbol(symbol);
      setPages([page]);
      setPageIndex(0);
    } catch (e) {
      if (req !== request.current) return;
      setPages([]);
      setError(e instanceof Error ? e.message : "Could not load news");
    } finally {
      if (req === request.current) setBusy(false);
    }
  }, [candidate, order, pageSize]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const next = useCallback(async () => {
    if (pages[pageIndex + 1]) return setPageIndex(pageIndex + 1);
    const cursor = pages[pageIndex]?.next;
    if (!cursor || busy) return;
    const req = request.current;
    setBusy(true);
    setError(null);
    try {
      const page = await fetchPage({ symbol: serverSymbol, order, limit: pageSize, cursor });
      if (req !== request.current) return;
      // Rows sharing the boundary time can come twice.
      const have = new Set(pages[pageIndex].items.map((n) => n.id));
      setPages((prev) => [...prev, { ...page, items: page.items.filter((n) => !have.has(n.id)) }]);
      setPageIndex(pageIndex + 1);
    } catch (e) {
      if (req === request.current) setError(e instanceof Error ? e.message : "Could not load the next page");
    } finally {
      if (req === request.current) setBusy(false);
    }
  }, [busy, order, pageIndex, pageSize, pages, serverSymbol]);

  const columns = useMemo<ColumnDef<NewsItem>[]>(
    () => [
      {
        id: "time",
        accessorFn: (n) => Date.parse(n.datetime),
        header: ({ column }) => <SortHeader column={column}>Time (ET)</SortHeader>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground" style={{ fontFamily: MONO }} title={etFull(row.original.datetime)}>
            {etShort(row.original.datetime)}
          </span>
        ),
        meta: meta({ label: "Time (ET)", className: "w-[132px]" }),
      },
      {
        id: "tickers",
        accessorFn: (n) => n.related.join(" "),
        header: "Tickers",
        enableSorting: false,
        cell: ({ row }) => {
          const related = row.original.related;
          return (
            <span className="flex flex-wrap gap-1" title={related.length > 3 ? related.join(" ") : undefined}>
              {related.slice(0, 3).map((t) => (
                <button key={t} type="button" onClick={() => setQuery(t)} title={`Filter to ${t}`} className="rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring">
                  <Badge variant="outline" className="font-normal hover:bg-accent" style={{ fontFamily: MONO }}>
                    {t}
                  </Badge>
                </button>
              ))}
              {related.length > 3 ? <span className="self-center text-xs text-muted-foreground">+{related.length - 3}</span> : null}
            </span>
          );
        },
        meta: meta({ label: "Tickers", className: "w-[168px]" }),
      },
      {
        id: "headline",
        accessorKey: "headline",
        header: "Headline",
        enableHiding: false,
        enableSorting: false,
        cell: ({ row }) => (
          <a
            href={row.original.url}
            target="_blank"
            rel="noopener noreferrer"
            title={row.original.headline}
            className="line-clamp-2 font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline"
          >
            {row.original.headline}
          </a>
        ),
        meta: meta({ label: "Headline", className: "min-w-[280px]" }),
      },
      {
        id: "summary",
        accessorKey: "summary",
        header: "Summary",
        enableSorting: false,
        cell: ({ row }) => (
          <span className="line-clamp-2 text-muted-foreground" title={row.original.summary || undefined}>
            {row.original.summary}
          </span>
        ),
        meta: meta({ label: "Summary", className: "w-[34%]" }),
      },
      {
        id: "source",
        accessorKey: "source",
        header: "Source",
        enableSorting: false,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{row.original.source}</span>,
        meta: meta({ label: "Source", className: "w-[124px]" }),
      },
      {
        id: "category",
        accessorKey: "category",
        header: "Category",
        enableSorting: false,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{row.original.category}</span>,
        meta: meta({ label: "Category", className: "w-[116px]" }),
      },
    ],
    [],
  );

  const page = pages[pageIndex];
  const data = useMemo(() => page?.items ?? [], [page]);
  const total = pages[0]?.total;
  const sorting = useMemo<SortingState>(() => [{ id: "time", desc: order === "desc" }], [order]);
  const pageCount = total ? Math.max(1, Math.ceil(total / pageSize)) : null;

  return (
    <>
      <CardHeader title="News" rule={false} />
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
        <Table20
          className="flex-1"
          columns={columns}
          data={data}
          getRowId={(n) => String(n.id)}
          rowActions={ACTIONS}
          selectionActions={(rows) => (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => copy(rows.map((n) => n.url).join("\n"))}>
              <Link2 aria-hidden />
              Copy {rows.length === 1 ? "link" : `${rows.length} links`}
            </Button>
          )}
          filterPlaceholder="Filter by ticker or headline"
          filter={{ value: query, onChange: setQuery }}
          globalFilterFn={matchNews}
          initialColumnVisibility={{ summary: false }}
          serverSorting={{ sorting, onSortingChange: (next) => setOrder(next[0]?.desc === false ? "asc" : "desc") }}
          pageSize={pageSize}
          pageSizeOptions={PAGE_SIZES}
          onPageSizeChange={(size) => {
            setPageSize(size);
            writePageSize(settingsKey, size);
          }}
          serverPaging={{
            pageIndex,
            // Stored rows are counted before the read-time clickbait and repeat checks, so the page total is an estimate.
            label: (
              <>
                Page {pageIndex + 1}
                {pageCount ? ` of about ${pageCount.toLocaleString("en-US")}` : ""}
                {data.length ? <span className="ml-2 text-muted-foreground/80">{rangeLabel(data)}</span> : null}
              </>
            ),
            canPrevious: pageIndex > 0,
            canNext: Boolean(pages[pageIndex + 1] || page?.next),
            onPrevious: () => setPageIndex((i) => Math.max(0, i - 1)),
            onNext: () => void next(),
          }}
          loading={busy}
          empty={error ?? (query.trim() ? `No news matches ${query.trim()}` : "No news stored yet")}
          toolbar={
            <>
              <span className="text-fs-12.5 tabular-nums text-muted-foreground">
                {error && data.length
                  ? error
                  : `${serverSymbol ? `Ticker ${serverSymbol}` : "All tickers"}${total !== undefined ? `, ${total.toLocaleString("en-US")} stored` : ""}`}
              </span>
              <Button variant="ghost" size="sm" className="h-8" onClick={() => void reload()} disabled={busy}>
                <RotateCw aria-hidden />
                Refresh
              </Button>
            </>
          }
        />
      </div>
    </>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef, FilterFn, SortingState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronDown, ExternalLink, FileSearch, Link2, RotateCw, ScanSearch } from "lucide-react";
import type { NewsItem } from "@/app/api/news/route";
import type { NewsAffected, NewsImpact } from "@/lib/news/labels";
import type { ProcessStatus, ProcessView } from "@/lib/news/process/types";
import { authHeaders } from "@/lib/workspace/api-auth";
import { cn } from "@/lib/utils";
import { SortHeader, Table20, type Table20Action, type Table20ColumnMeta } from "@/components/ui/table-20";
import { Badge } from "@/components/ui/table-20-utils/badge";
import { Button } from "@/components/ui/table-20-utils/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/table-20-utils/dropdown-menu";
import { useWorkspace } from "../context";
import { MONO } from "../parts";
import { CardHeader } from "../shell/ui";
import { NewsProcessCard, type ProcessTarget } from "./NewsProcessCard";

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
 *
 * Impact, Event and Affected show each row's news classification (the API
 * attaches it, lib/news/labels.ts); rows without one say "Not classified"
 * under Impact and leave Event and Affected empty. The Impact and Event
 * filters apply in the browser to the page loaded, so a filtered page can
 * be short; paging still walks every stored row.
 *
 * Each row's "..." menu has "Process" (a deep analysis of the story, run
 * once and kept for everyone: NewsProcessCard.tsx, /api/news/process), or
 * "View processed information" once it is done ("View progress" while it
 * runs); the headline cell shows a small badge for processed rows.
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

const rowKey = (n: Pick<NewsItem, "kind" | "id">) => `${n.kind}:${n.id}`;

/** Processing status of a page's rows (GET /api/news/process?rows=...); rows never processed are absent. */
async function fetchStatuses(items: NewsItem[]): Promise<Record<string, ProcessStatus>> {
  if (!items.length) return {};
  const res = await fetch(`/api/news/process?rows=${encodeURIComponent(items.map(rowKey).join(","))}`, { headers: await authHeaders(), cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { statuses?: Record<string, ProcessStatus> } | null;
  return res.ok && body?.statuses ? body.statuses : {};
}

const meta = (m: Table20ColumnMeta) => m;

// ---------------------------------------------------------------- classification

type ImpactFilter = NewsImpact | "unclassified";

const IMPACT_ORDER: ImpactFilter[] = ["high", "mid", "low", "none", "unclassified"];
const IMPACT_NAME: Record<ImpactFilter, string> = { high: "High", mid: "Mid", low: "Low", none: "None", unclassified: "Not classified" };

/** One hue (warn) stepping down in strength, then neutral: High stands out, None recedes. */
const IMPACT_CLASS: Record<NewsImpact, string> = {
  high: "border-warn/30 bg-warn/25 font-semibold text-warn",
  mid: "border-transparent bg-warn/10 text-warn",
  low: "border-transparent bg-line/[0.06] font-normal text-muted-foreground",
  none: "font-normal text-faint",
};

const EVENT_NAME: Record<string, string> = {
  earnings_result: "Earnings result",
  guidance_change: "Guidance change",
  m_and_a: "M&A",
  equity_offering_dilution: "Equity offering",
  debt_financing: "Debt financing",
  buyback_dividend: "Buyback or dividend",
  executive_change: "Executive change",
  activist_or_13d: "Activist stake",
  insider_trade: "Insider trade",
  regulatory_or_legal: "Regulatory or legal",
  fda_or_clinical: "FDA or clinical",
  product_launch: "Product launch",
  contract_win_loss: "Contract win or loss",
  supply_chain_disruption: "Supply chain disruption",
  analyst_rating: "Analyst rating",
  macro_policy: "Macro policy",
  geopolitical: "Geopolitical",
  index_change: "Index change",
  bankruptcy_or_going_concern: "Bankruptcy risk",
  other: "Other",
};

/** "earnings_result" -> "Earnings result"; unknown types read as words. */
function eventName(type: string): string {
  if (EVENT_NAME[type]) return EVENT_NAME[type];
  const words = type.replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Other";
}

const ROLE_NAME: Record<string, string> = {
  primary: "primary company",
  supplier: "supplier",
  customer: "customer",
  competitor: "competitor",
  peer: "peer",
  other: "other company",
};
const DIRECTION_NAME: Record<string, string> = { positive: "expected up", negative: "expected down", mixed: "mixed effect", unclear: "effect unclear" };

/** "MRVL: primary company, expected down, through sentiment". */
function affectedTitle(a: NewsAffected): string {
  return `${a.ticker}: ${ROLE_NAME[a.role] ?? a.role}, ${DIRECTION_NAME[a.direction] ?? a.direction}, through ${a.channel}`;
}

function DirectionMark({ direction }: { direction: string }) {
  if (direction === "positive") return <ArrowUp className="size-3 text-up" strokeWidth={2.5} aria-hidden />;
  if (direction === "negative") return <ArrowDown className="size-3 text-down" strokeWidth={2.5} aria-hidden />;
  return <span className="mx-[3px] inline-block size-[5px] rounded-full bg-flat" aria-hidden />;
}

const impactOf = (n: NewsItem): ImpactFilter => n.classification?.impact ?? "unclassified";

/** The filter button's text: the name when everything shows, else what is kept. */
function filterLabel(name: string, picked: string[], word: (v: string) => string): string {
  if (!picked.length) return name;
  return picked.length <= 2 ? `${name}: ${picked.map(word).join(", ")}` : `${name}: ${picked.length} picked`;
}

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? (list.includes(value) ? list : [...list, value]) : list.filter((v) => v !== value);
}

export function NewsTable() {
  const { userId, openTicker } = useWorkspace();
  const settingsKey = `${SETTINGS_KEY}:${userId}`;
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
  /** Impact and event filters on the loaded page; empty keeps every row. */
  const [impacts, setImpacts] = useState<ImpactFilter[]>([]);
  const [events, setEvents] = useState<string[]>([]);
  const request = useRef(0);
  /** Processing status per row key ("news:123"). */
  const [statuses, setStatuses] = useState<Record<string, ProcessStatus>>({});
  /** The row whose processing card is open, and whether opening it starts the run. */
  const [card, setCard] = useState<{ target: ProcessTarget; start: boolean } | null>(null);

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
        cell: ({ row }) => {
          const status = statuses[rowKey(row.original)];
          return (
            <span className="flex items-start gap-1.5">
              {status === "done" || status === "pending" || status === "running" ? (
                <button
                  type="button"
                  onClick={() => setCard({ target: { kind: row.original.kind, id: row.original.id, headline: row.original.headline }, start: false })}
                  className="mt-px shrink-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  title={status === "done" ? "View processed information" : "Processing"}
                >
                  <Badge variant="outline" className={cn("whitespace-nowrap px-1.5 py-0 text-[11px] font-normal", status === "done" ? "border-up/30 text-up" : "text-muted-foreground")}>
                    {status === "done" ? "Processed" : "Processing"}
                  </Badge>
                </button>
              ) : null}
              <a
                href={row.original.url}
                target="_blank"
                rel="noopener noreferrer"
                title={row.original.headline}
                className="line-clamp-2 font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline"
              >
                {row.original.headline}
              </a>
            </span>
          );
        },
        meta: meta({ label: "Headline", className: "min-w-[280px]" }),
      },
      {
        id: "impact",
        accessorFn: (n) => IMPACT_ORDER.indexOf(impactOf(n)),
        header: "Impact",
        enableSorting: false,
        cell: ({ row }) => {
          const c = row.original.classification;
          if (!c) return <span className="whitespace-nowrap text-xs text-faint">Not classified</span>;
          return (
            <Badge variant="outline" className={cn("whitespace-nowrap", IMPACT_CLASS[c.impact])} title={c.summary || undefined}>
              {IMPACT_NAME[c.impact]}
            </Badge>
          );
        },
        meta: meta({ label: "Impact", className: "w-[104px]" }),
      },
      {
        id: "event",
        accessorFn: (n) => (n.classification ? eventName(n.classification.eventType) : ""),
        header: "Event",
        enableSorting: false,
        cell: ({ row }) => {
          const c = row.original.classification;
          if (!c) return null;
          return (
            <span className="line-clamp-2 text-muted-foreground" title={c.summary || undefined}>
              {eventName(c.eventType)}
            </span>
          );
        },
        meta: meta({ label: "Event", className: "w-[136px]" }),
      },
      {
        id: "affected",
        accessorFn: (n) => (n.classification?.affected ?? []).map((a) => a.ticker).join(" "),
        header: "Affected",
        enableSorting: false,
        cell: ({ row }) => {
          const affected = row.original.classification?.affected ?? [];
          if (!affected.length) return null;
          const rest = affected.slice(3);
          return (
            <span className="flex flex-wrap gap-1">
              {affected.slice(0, 3).map((a) => (
                <button
                  key={a.ticker}
                  type="button"
                  onClick={() => openTicker(a.ticker)}
                  title={`${affectedTitle(a)}. Open ${a.ticker}`}
                  className="rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <Badge variant="outline" className="gap-0.5 pr-1 font-normal hover:bg-accent" style={{ fontFamily: MONO }}>
                    {a.ticker}
                    <DirectionMark direction={a.direction} />
                  </Badge>
                </button>
              ))}
              {rest.length ? (
                <span className="self-center text-xs text-muted-foreground" title={rest.map(affectedTitle).join("\n")}>
                  +{rest.length}
                </span>
              ) : null}
            </span>
          );
        },
        meta: meta({ label: "Affected", className: "w-[176px]" }),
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
    [openTicker, statuses],
  );

  const actions = useMemo<Table20Action<NewsItem>[]>(() => {
    const target = (n: NewsItem): ProcessTarget => ({ kind: n.kind, id: n.id, headline: n.headline });
    const status = (n: NewsItem) => statuses[rowKey(n)];
    return [
      { label: "Open article", icon: ExternalLink, onSelect: (n) => window.open(n.url, "_blank", "noopener,noreferrer") },
      { label: "Copy link", icon: Link2, onSelect: (n) => copy(n.url) },
      { label: "Process", icon: ScanSearch, onSelect: (n) => setCard({ target: target(n), start: true }), hidden: (n) => ["done", "pending", "running"].includes(status(n) ?? "") },
      { label: "View progress", icon: ScanSearch, onSelect: (n) => setCard({ target: target(n), start: false }), hidden: (n) => status(n) !== "pending" && status(n) !== "running" },
      { label: "View processed information", icon: FileSearch, onSelect: (n) => setCard({ target: target(n), start: false }), hidden: (n) => status(n) !== "done" },
    ];
  }, [statuses]);

  const onStatus = useCallback((key: string, view: ProcessView) => {
    setStatuses((prev) => {
      const next = { ...prev };
      if (view.status === "none") delete next[key];
      else next[key] = view.status;
      return next;
    });
  }, []);

  const page = pages[pageIndex];
  const pageItems = useMemo(() => page?.items ?? [], [page]);

  useEffect(() => {
    let live = true;
    fetchStatuses(pageItems)
      .then((s) => {
        if (live) setStatuses((prev) => ({ ...prev, ...s }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pageItems]);
  const data = useMemo(
    () =>
      pageItems.filter(
        (n) => (!impacts.length || impacts.includes(impactOf(n))) && (!events.length || (n.classification ? events.includes(n.classification.eventType) : false)),
      ),
    [events, impacts, pageItems],
  );
  const filtering = impacts.length > 0 || events.length > 0;
  /** Event types on this page with their counts, plus any picked that this page lacks. */
  const eventOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of pageItems) if (n.classification) counts.set(n.classification.eventType, (counts.get(n.classification.eventType) ?? 0) + 1);
    for (const e of events) if (!counts.has(e)) counts.set(e, 0);
    return [...counts].sort((a, b) => b[1] - a[1] || eventName(a[0]).localeCompare(eventName(b[0])));
  }, [events, pageItems]);
  const impactCounts = useMemo(() => {
    const counts = new Map<ImpactFilter, number>();
    for (const n of pageItems) counts.set(impactOf(n), (counts.get(impactOf(n)) ?? 0) + 1);
    return counts;
  }, [pageItems]);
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
          rowActions={actions}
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
                {pageItems.length ? <span className="ml-2 text-muted-foreground/80">{rangeLabel(pageItems)}</span> : null}
              </>
            ),
            canPrevious: pageIndex > 0,
            canNext: Boolean(pages[pageIndex + 1] || page?.next),
            onPrevious: () => setPageIndex((i) => Math.max(0, i - 1)),
            onNext: () => void next(),
          }}
          loading={busy}
          empty={
            error ??
            (filtering && pageItems.length
              ? "No rows on this page match the Impact and Event filters"
              : query.trim()
                ? `No news matches ${query.trim()}`
                : "No news stored yet")
          }
          toolbar={
            <>
              <span className="text-fs-12.5 tabular-nums text-muted-foreground">
                {error && data.length
                  ? error
                  : filtering
                    ? `${data.length} of ${pageItems.length} on this page`
                    : `${serverSymbol ? `Ticker ${serverSymbol}` : "All tickers"}${total !== undefined ? `, ${total.toLocaleString("en-US")} stored` : ""}`}
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant={impacts.length ? "secondary" : "outline"} size="sm" className="h-8">
                    {filterLabel("Impact", impacts, (v) => IMPACT_NAME[v as ImpactFilter])}
                    <ChevronDown aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuLabel>Impact, this page</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {IMPACT_ORDER.map((v) => (
                    <DropdownMenuCheckboxItem
                      key={v}
                      checked={impacts.includes(v)}
                      onCheckedChange={(on) => setImpacts((list) => toggle(list, v, on === true))}
                      onSelect={(e) => e.preventDefault()}
                    >
                      <span className="flex-1">{IMPACT_NAME[v]}</span>
                      <span className="tabular-nums text-muted-foreground">{impactCounts.get(v) ?? 0}</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setImpacts(["high", "mid"])}>High and Mid only</DropdownMenuItem>
                  <DropdownMenuItem disabled={!impacts.length} onSelect={() => setImpacts([])}>
                    Show all
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant={events.length ? "secondary" : "outline"} size="sm" className="h-8">
                    {filterLabel("Event", events, eventName)}
                    <ChevronDown aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto">
                  <DropdownMenuLabel>Event, this page</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {eventOptions.length ? (
                    eventOptions.map(([type, count]) => (
                      <DropdownMenuCheckboxItem
                        key={type}
                        checked={events.includes(type)}
                        onCheckedChange={(on) => setEvents((list) => toggle(list, type, on === true))}
                        onSelect={(e) => e.preventDefault()}
                      >
                        <span className="flex-1">{eventName(type)}</span>
                        <span className="tabular-nums text-muted-foreground">{count}</span>
                      </DropdownMenuCheckboxItem>
                    ))
                  ) : (
                    <DropdownMenuItem disabled>No classified rows on this page</DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!events.length} onSelect={() => setEvents([])}>
                    Show all
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="ghost" size="sm" className="h-8" onClick={() => void reload()} disabled={busy}>
                <RotateCw aria-hidden />
                Refresh
              </Button>
            </>
          }
        />
      </div>
      <NewsProcessCard target={card?.target ?? null} start={card?.start ?? false} onClose={() => setCard(null)} onStatus={onStatus} openTicker={openTicker} />
    </>
  );
}

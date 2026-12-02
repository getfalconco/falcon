"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef, FilterFn, SortingState } from "@tanstack/react-table";
import { Copy, LineChart, RotateCw } from "lucide-react";
import { SortHeader, Table20, type Table20Action, type Table20ColumnMeta } from "@/components/ui/table-20";
import { Button } from "@/components/ui/table-20-utils/button";
import type { ShortOrder, ShortResponse, ShortRow, ShortSort, ShortUniverse } from "@/lib/short-interest/types";
import { useWorkspace } from "../context";
import { MONO } from "../parts";
import { CardHeader } from "../shell/ui";

/**
 * The Database workspace's Short Interest table: FINRA consolidated short
 * interest for the latest settlement date (GET /api/short-interest), ranked
 * on the server by days to cover (default), shares short, percent of shares
 * outstanding or change against the prior cycle. 25 to 500 rows a page (kept
 * per workspace in this browser); the filter box goes to the server as ?q=
 * (a ticker prefix or company name). The API's floors keep illiquid
 * micro-caps out: price at least $1, average volume at least 200,000 shares.
 */

const PAGE_SIZES = [25, 50, 100, 200, 500];
const DEFAULT_PAGE_SIZE = 50;
const SETTINGS_KEY = "falcon.database.short-interest.v1";
const SORT_IDS: readonly string[] = ["si", "dtc", "pct", "change"];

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

const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const FULL = new Intl.NumberFormat("en-US");
const DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

const compact = (n: number | null) => (n === null ? "" : COMPACT.format(n));
const day = (iso: string | null) => (iso ? DAY.format(Date.parse(`${iso}T00:00:00Z`)) : "");
const signed = (n: number, text: string) => (n > 0 ? `+${text}` : n < 0 ? `-${text.replace(/^-/, "")}` : text);

async function fetchPage(q: { sort: ShortSort; order: ShortOrder; universe: ShortUniverse; limit: number; offset: number; q: string }, fresh = false): Promise<ShortResponse> {
  const params = new URLSearchParams({ sort: q.sort, order: q.order, universe: q.universe, limit: String(q.limit), offset: String(q.offset) });
  if (q.q) params.set("q", q.q);
  // Refresh skips the browser's copy (kept ten minutes); the CDN still answers.
  const res = await fetch(`/api/short-interest?${params}`, fresh ? { cache: "reload" } : undefined);
  const body = (await res.json().catch(() => null)) as (ShortResponse & { error?: string }) | null;
  if (!res.ok || !body?.rows) throw new Error(body?.error ?? `Could not load short interest (HTTP ${res.status})`);
  return body;
}

/** Ticker prefix or company name words (the server already filtered; this keeps a typed-ahead page consistent). */
const matchRow: FilterFn<ShortRow> = (row, _columnId, value) => {
  const q = String(value ?? "").trim().toLowerCase();
  if (!q) return true;
  const r = row.original;
  return r.ticker.toLowerCase().startsWith(q.replace(/\./g, "-")) || r.name.toLowerCase().includes(q);
};

const meta = (m: Table20ColumnMeta) => m;
const NUM = "whitespace-nowrap text-right tabular-nums";

/**
 * Issue names carry the share class ("Apple Inc. Common Stock"), and FINRA's
 * are cut at 30 characters ("Century Therapeutics, Inc. Com"); the table
 * shows the company.
 */
function companyName(name: string): string {
  const out = name
    .replace(/\s+(Class [A-Z]\s+)?((Common|Ordinary|Capital Stock|Sponsored|Subordinate|New York Reg)\b|American Dep).*$/i, "")
    .replace(/\s+Class( [A-Z]( \w{0,8})?)?$/i, "")
    .replace(/\s+(Com\w*|Ord\w*|Amer\w*|Dep\w*|Sub\w*|[A-Z])$/, "")
    .trim();
  return out || name;
}

export function ShortInterestTable() {
  const { userId, openTicker } = useWorkspace();
  const settingsKey = `${SETTINGS_KEY}:${userId}`;
  const [pageSize, setPageSize] = useState(() => readPageSize(settingsKey));
  const [sort, setSort] = useState<ShortSort>("dtc");
  const [order, setOrder] = useState<ShortOrder>("desc");
  const [universe, setUniverse] = useState<ShortUniverse>("all");
  const [query, setQuery] = useState("");
  const [serverQuery, setServerQuery] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [page, setPage] = useState<ShortResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setServerQuery(query.trim()), 300);
    return () => clearTimeout(id);
  }, [query]);

  // A new sort, filter, universe or page size starts at the first page.
  useEffect(() => setPageIndex(0), [sort, order, universe, serverQuery, pageSize]);

  const load = useCallback(async (fresh = false) => {
    const req = ++request.current;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchPage({ sort, order, universe, limit: pageSize, offset: pageIndex * pageSize, q: serverQuery }, fresh);
      if (req !== request.current) return;
      setPage(res);
    } catch (e) {
      if (req !== request.current) return;
      setError(e instanceof Error ? e.message : "Could not load short interest");
    } finally {
      if (req === request.current) setBusy(false);
    }
  }, [order, pageIndex, pageSize, serverQuery, sort, universe]);

  useEffect(() => {
    void load();
  }, [load]);

  const actions = useMemo<Table20Action<ShortRow>[]>(
    () => [
      { label: "Open ticker", icon: LineChart, onSelect: (r) => openTicker(r.ticker) },
      { label: "Copy ticker", icon: Copy, onSelect: (r) => void navigator.clipboard?.writeText(r.ticker).catch(() => undefined) },
    ],
    [openTicker],
  );

  const columns = useMemo<ColumnDef<ShortRow>[]>(
    () => [
      {
        id: "ticker",
        accessorKey: "ticker",
        header: "Ticker",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => openTicker(row.original.ticker)}
            title={`Open ${row.original.ticker}`}
            className="rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline"
            style={{ fontFamily: MONO }}
          >
            {row.original.ticker}
          </button>
        ),
        meta: meta({ label: "Ticker", className: "w-[92px]" }),
      },
      {
        id: "company",
        accessorKey: "name",
        header: "Company",
        enableSorting: false,
        cell: ({ row }) => (
          <span className="line-clamp-1 text-muted-foreground" title={row.original.name}>
            {companyName(row.original.name)}
          </span>
        ),
        meta: meta({ label: "Company", className: "min-w-[180px]" }),
      },
      {
        id: "si",
        accessorKey: "sharesShort",
        header: ({ column }) => (
          <SortHeader column={column} className="ml-auto mr-[-8px]">
            Short interest
          </SortHeader>
        ),
        cell: ({ row }) => (
          <span className={`block ${NUM}`} title={`${FULL.format(row.original.sharesShort)} shares`}>
            {compact(row.original.sharesShort)}
          </span>
        ),
        meta: meta({ label: "Short interest", className: "w-[124px] text-right" }),
      },
      {
        id: "change",
        accessorFn: (r) => r.changePct,
        header: ({ column }) => (
          <SortHeader column={column} className="ml-auto mr-[-8px]">
            Change vs prior
          </SortHeader>
        ),
        cell: ({ row }) => {
          const r = row.original;
          if (r.change === null) return null;
          return (
            <span className={`block ${NUM}`} title={r.prev !== null ? `Prior cycle ${FULL.format(r.prev)} shares${r.revised ? " (revised)" : ""}` : undefined}>
              <span className="text-foreground">{r.changePct === null ? "new" : signed(r.changePct, `${Math.abs(r.changePct).toFixed(1)}%`)}</span>
              <span className="ml-1.5 text-muted-foreground">{signed(r.change, compact(Math.abs(r.change)))}</span>
            </span>
          );
        },
        meta: meta({ label: "Change vs prior", className: "w-[156px] text-right" }),
      },
      {
        id: "pct",
        accessorFn: (r) => r.pct,
        header: ({ column }) => (
          <SortHeader column={column} className="ml-auto mr-[-8px]">
            <span title="Short interest as a percent of shares outstanding from SEC filings (float is not available freely)">% of shares out</span>
          </SortHeader>
        ),
        cell: ({ row }) => {
          const r = row.original;
          if (r.pct === null) return <span className={`block ${NUM} text-muted-foreground/60`}>n/a</span>;
          return (
            <span className={`block ${NUM}`} title={r.sharesOutstanding ? `${FULL.format(r.sharesOutstanding)} shares outstanding on ${day(r.sharesAsOf)} (SEC)` : undefined}>
              {r.pct.toFixed(2)}%
            </span>
          );
        },
        meta: meta({ label: "% of shares out", className: "w-[136px] text-right" }),
      },
      {
        id: "dtc",
        accessorFn: (r) => r.dtc,
        header: ({ column }) => (
          <SortHeader column={column} className="ml-auto mr-[-8px]">
            Days to cover
          </SortHeader>
        ),
        cell: ({ row }) => {
          const r = row.original;
          return (
            <span className={`block ${NUM}`} title={r.advSource === "prices_daily_20d" ? "Short interest over our 20-session average volume" : "FINRA: short interest over the cycle's average daily volume"}>
              {r.dtc === null ? "" : r.dtc.toFixed(2)}
            </span>
          );
        },
        meta: meta({ label: "Days to cover", className: "w-[124px] text-right" }),
      },
      {
        id: "adv",
        accessorFn: (r) => r.adv,
        header: () => <span className="block text-right">Avg volume</span>,
        enableSorting: false,
        cell: ({ row }) => (
          <span className={`block ${NUM} text-muted-foreground`} title={row.original.adv ? `${FULL.format(row.original.adv)} shares a day` : undefined}>
            {compact(row.original.adv)}
          </span>
        ),
        meta: meta({ label: "Avg volume", className: "w-[108px] text-right" }),
      },
      {
        id: "settlement",
        accessorFn: () => page?.settlementDate ?? "",
        header: "Settlement date",
        enableSorting: false,
        cell: () => <span className="whitespace-nowrap tabular-nums text-muted-foreground">{day(page?.settlementDate ?? null)}</span>,
        meta: meta({ label: "Settlement date", className: "w-[128px]" }),
      },
    ],
    [openTicker, page?.settlementDate],
  );

  const data = useMemo(() => page?.rows ?? [], [page]);
  const sorting = useMemo<SortingState>(() => [{ id: sort, desc: order === "desc" }], [order, sort]);
  const total = page?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const onSortingChange = (next: SortingState) => {
    const s = next[0];
    if (!s || !SORT_IDS.includes(s.id)) {
      // Clearing the sort goes back to high to low on the same column.
      setOrder(order === "desc" ? "asc" : "desc");
      return;
    }
    // A new column ranks high to low first.
    if (s.id !== sort) {
      setSort(s.id as ShortSort);
      setOrder("desc");
    } else setOrder(s.desc ? "desc" : "asc");
  };

  const sourceLine = page?.settlementDate
    ? `FINRA consolidated short interest, settlement ${day(page.settlementDate)}. Shares outstanding from SEC filings. Price at least $${page.minPrice}, average volume at least ${COMPACT.format(page.minVolume)} shares.`
    : "";

  return (
    <>
      <CardHeader title="Short Interest" rule={false} />
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-3">
        <Table20
          className="flex-1"
          columns={columns}
          data={data}
          getRowId={(r) => r.ticker}
          selectable={false}
          rowActions={actions}
          filterPlaceholder="Filter by ticker or company"
          filter={{ value: query, onChange: setQuery }}
          globalFilterFn={matchRow}
          serverSorting={{ sorting, onSortingChange }}
          pageSize={pageSize}
          pageSizeOptions={PAGE_SIZES}
          onPageSizeChange={(size) => {
            setPageSize(size);
            writePageSize(settingsKey, size);
          }}
          serverPaging={{
            pageIndex,
            label: (
              <>
                Page {pageIndex + 1} of {pageCount.toLocaleString("en-US")}
              </>
            ),
            canPrevious: pageIndex > 0,
            canNext: (pageIndex + 1) * pageSize < total,
            onPrevious: () => setPageIndex((i) => Math.max(0, i - 1)),
            onNext: () => setPageIndex((i) => i + 1),
          }}
          loading={busy}
          empty={error ?? (query.trim() ? `No short interest matches ${query.trim()}` : "No short interest loaded")}
          toolbar={
            <>
              <span className="text-fs-12.5 tabular-nums text-muted-foreground">{error && data.length ? error : page ? `${total.toLocaleString("en-US")} stocks` : ""}</span>
              <div className="inline-flex h-8 items-center rounded-md border border-border p-0.5" role="group" aria-label="Universe">
                {(
                  [
                    ["all", "All stocks"],
                    ["sp500", "S&P 500"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={universe === id}
                    onClick={() => setUniverse(id)}
                    className={`h-full rounded-[5px] px-2.5 text-xs outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring ${
                      universe === id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Button variant="ghost" size="sm" className="h-8" onClick={() => void load(true)} disabled={busy}>
                <RotateCw aria-hidden />
                Refresh
              </Button>
            </>
          }
        />
        {sourceLine ? <p className="mt-2 px-1 text-[11px] leading-4 text-muted-foreground/70">{sourceLine}</p> : null}
      </div>
    </>
  );
}

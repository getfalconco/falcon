"use client";

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type Column,
  type ColumnDef,
  type FilterFn,
  type Row,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDownIcon, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontalIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/table-20-utils/button";
import { Checkbox } from "@/components/ui/table-20-utils/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/table-20-utils/dropdown-menu";
import { Input } from "@/components/ui/table-20-utils/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table-20-utils/table";

/**
 * Table20: a data table on @tanstack/react-table with a filter box, a
 * Columns menu (show or hide columns), a select column with select-all,
 * sortable headers, a per-row actions menu and a footer with the selection
 * count and previous/next paging.
 *
 * Data-driven: pass `columns` and `data`. Paging is in the browser by
 * default (`pageSize`); pass `serverPaging` when the rows come a page at a
 * time from the server, and `serverSorting` when the server orders them
 * (only columns that allow sorting get a sort button). The filter is in the browser by default (every
 * column, or `globalFilterFn`); pass `filter` to own its value (to send part
 * of it to the server, say). Colors come from the `table-20` token scope in
 * app/globals.css.
 */

export type Table20Action<TData> = {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onSelect: (row: TData) => void;
  /** Leaves the item out of this row's menu (an action that does not apply to it). */
  hidden?: (row: TData) => boolean;
};

export type Table20ServerPaging = {
  /** Zero-based page shown. */
  pageIndex: number;
  /** Replaces "Page N" in the footer (a date range, an estimate of the pages). */
  label?: React.ReactNode;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
};

/** Column meta read by Table20. */
export type Table20ColumnMeta = {
  /** Name in the Columns menu (defaults to the header text or the id). */
  label?: string;
  /** Classes for this column's header and cells (widths, alignment). */
  className?: string;
};

export type Table20Props<TData> = {
  /** Value types differ per column, as in TanStack's own examples. */
  columns: ColumnDef<TData, any>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  /** Adds the checkbox column and the "N of M row(s) selected" count. Default true. */
  selectable?: boolean;
  /** Shown in the footer while rows are selected (for example "Copy links"). */
  selectionActions?: (rows: TData[]) => React.ReactNode;
  /** The row "..." menu; no menu column when absent. */
  rowActions?: Table20Action<TData>[];
  filterPlaceholder?: string;
  /** Own the filter text; the browser filter still applies to the rows given. */
  filter?: { value: string; onChange: (value: string) => void };
  globalFilterFn?: FilterFn<TData>;
  initialSorting?: SortingState;
  initialColumnVisibility?: VisibilityState;
  /** Rows per page. Default 10. With serverPaging, the caller fetches this many. */
  pageSize?: number;
  /** Adds a rows-per-page menu to the footer. */
  pageSizeOptions?: number[];
  onPageSizeChange?: (size: number) => void;
  /** The server orders the rows: sorting is controlled and not applied in the browser. */
  serverSorting?: { sorting: SortingState; onSortingChange: (next: SortingState) => void };
  serverPaging?: Table20ServerPaging;
  /** Between the filter and the Columns menu (a row count, a Refresh button). */
  toolbar?: React.ReactNode;
  loading?: boolean;
  /** Shown in place of the rows when there are none. */
  empty?: React.ReactNode;
  className?: string;
};

/** A sortable header: the column name and an up/down arrow that shows the order. */
export function SortHeader<TData, TValue>({ column, children, className }: { column: Column<TData, TValue>; children: React.ReactNode; className?: string }) {
  const sorted = column.getIsSorted();
  const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDownIcon;
  return (
    <Button variant="ghost" size="sm" className={cn("-ml-2 h-7 gap-1 px-2 text-xs font-medium", className)} onClick={() => column.toggleSorting(sorted === "asc")}>
      {children}
      <Icon className={cn(sorted ? "text-foreground" : "text-muted-foreground/70")} aria-hidden />
    </Button>
  );
}

function columnLabel<TData>(column: Column<TData, unknown>): string {
  const meta = column.columnDef.meta as Table20ColumnMeta | undefined;
  if (meta?.label) return meta.label;
  const header = column.columnDef.header;
  return typeof header === "string" ? header : column.id;
}

export function Table20<TData>({
  columns,
  data,
  getRowId,
  selectable = true,
  selectionActions,
  rowActions,
  filterPlaceholder = "Filter...",
  filter,
  globalFilterFn,
  initialSorting = [],
  initialColumnVisibility = {},
  pageSize = 10,
  pageSizeOptions,
  onPageSizeChange,
  serverSorting,
  serverPaging,
  toolbar,
  loading = false,
  empty = "No results.",
  className,
}: Table20Props<TData>) {
  const [ownSorting, setOwnSorting] = React.useState<SortingState>(initialSorting);
  const sorting = serverSorting ? serverSorting.sorting : ownSorting;
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>(initialColumnVisibility);
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  const [ownFilter, setOwnFilter] = React.useState("");
  const filterValue = filter ? filter.value : ownFilter;
  const setFilterValue = filter ? filter.onChange : setOwnFilter;

  const scrollRef = React.useRef<HTMLDivElement>(null);
  // New rows (another server page, a new filter) start at the top with nothing selected.
  React.useEffect(() => {
    setRowSelection({});
    scrollRef.current?.scrollTo({ top: 0 });
  }, [data]);

  const allColumns = React.useMemo(() => {
    const out: ColumnDef<TData, unknown>[] = [];
    if (selectable) {
      out.push({
        id: "select",
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? "indeterminate" : false}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(value === true)}
            aria-label="Select all rows"
          />
        ),
        cell: ({ row }) => <Checkbox checked={row.getIsSelected()} onCheckedChange={(value) => row.toggleSelected(value === true)} aria-label="Select row" />,
        enableSorting: false,
        enableHiding: false,
        meta: { className: "w-9" } satisfies Table20ColumnMeta,
      });
    }
    out.push(...columns);
    if (rowActions?.length) {
      out.push({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => <RowMenu row={row} actions={rowActions} />,
        enableSorting: false,
        enableHiding: false,
        meta: { className: "w-10 text-right" } satisfies Table20ColumnMeta,
      });
    }
    return out;
  }, [columns, rowActions, selectable]);

  const table = useReactTable({
    data,
    columns: allColumns,
    getRowId,
    state: {
      sorting,
      columnVisibility,
      rowSelection,
      globalFilter: filterValue,
    },
    initialState: { pagination: { pageIndex: 0, pageSize } },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      if (serverSorting) serverSorting.onSortingChange(next);
      else setOwnSorting(next);
    },
    manualSorting: Boolean(serverSorting),
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    onGlobalFilterChange: (v: unknown) => setFilterValue(typeof v === "string" ? v : ""),
    globalFilterFn: globalFilterFn ?? "includesString",
    enableRowSelection: selectable,
    manualPagination: Boolean(serverPaging),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: serverPaging ? undefined : getPaginationRowModel(),
  });

  const rows = table.getRowModel().rows;
  const selected = table.getFilteredSelectedRowModel().rows;
  const total = table.getFilteredRowModel().rows.length;
  const hideable = table.getAllColumns().filter((c) => c.getCanHide());
  const canPrevious = serverPaging ? serverPaging.canPrevious : table.getCanPreviousPage();
  const canNext = serverPaging ? serverPaging.canNext : table.getCanNextPage();
  const pageNumber = (serverPaging ? serverPaging.pageIndex : table.getState().pagination.pageIndex) + 1;
  const pageCount = serverPaging ? null : Math.max(1, table.getPageCount());
  const currentSize = serverPaging ? pageSize : table.getState().pagination.pageSize;

  return (
    <div className={cn("table-20 flex min-h-0 w-full flex-col gap-3 text-foreground", className)}>
      <div className="flex shrink-0 items-center gap-2">
        <Input
          type="search"
          placeholder={filterPlaceholder}
          aria-label={filterPlaceholder}
          value={filterValue}
          onChange={(e) => table.setGlobalFilter(e.target.value)}
          className="h-8 max-w-xs text-fs-13 [&::-webkit-search-cancel-button]:hidden"
        />
        <div className="ml-auto flex items-center gap-2">
          {toolbar}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8">
                Columns
                <ChevronDown aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuLabel>Show columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {hideable.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  checked={column.getIsVisible()}
                  onCheckedChange={(value) => column.toggleVisibility(value)}
                  // Keep the menu open to toggle several columns.
                  onSelect={(e) => e.preventDefault()}
                >
                  {columnLabel(column)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto rounded-lg border">
        <Table className="text-fs-13">
          <TableHeader className="sticky top-0 z-10 bg-background shadow-[inset_0_-1px_0_hsl(var(--border))] [&_tr]:border-b-0">
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => (
                  <TableHead key={header.id} className={cn("h-9 whitespace-nowrap px-3 text-xs", (header.column.columnDef.meta as Table20ColumnMeta | undefined)?.className)}>
                    {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.length ? (
              rows.map((row) => (
                <TableRow key={row.id} data-state={row.getIsSelected() ? "selected" : undefined}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className={cn("px-3 py-2 align-top", (cell.column.columnDef.meta as Table20ColumnMeta | undefined)?.className)}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={table.getVisibleLeafColumns().length} className="h-24 text-center text-muted-foreground">
                  {loading ? "Loading" : empty}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-3 text-fs-12.5 tabular-nums text-muted-foreground">
          {selectable ? (
            <span>
              {selected.length} of {total} row(s) selected
            </span>
          ) : null}
          {selected.length && selectionActions ? selectionActions(selected.map((r) => r.original)) : null}
        </div>
        {pageSizeOptions?.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 text-fs-12.5 font-normal text-muted-foreground" aria-label={`Rows per page: ${currentSize}`}>
                Rows per page <span className="tabular-nums text-foreground">{currentSize}</span>
                <ChevronDown aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuLabel>Rows per page</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup
                value={String(currentSize)}
                onValueChange={(v) => {
                  const size = Number(v);
                  if (!serverPaging) table.setPageSize(size);
                  onPageSizeChange?.(size);
                }}
              >
                {pageSizeOptions.map((n) => (
                  <DropdownMenuRadioItem key={n} value={String(n)} className="tabular-nums">
                    {n}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <span className="text-fs-12.5 tabular-nums text-muted-foreground">
          {serverPaging?.label ?? (pageCount ? `Page ${pageNumber} of ${pageCount}` : `Page ${pageNumber}`)}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => (serverPaging ? serverPaging.onPrevious() : table.previousPage())}
          disabled={!canPrevious || loading}
          aria-label="Previous page"
        >
          <ChevronLeft aria-hidden />
        </Button>
        <Button variant="outline" size="icon-sm" onClick={() => (serverPaging ? serverPaging.onNext() : table.nextPage())} disabled={!canNext || loading} aria-label="Next page">
          <ChevronRight aria-hidden />
        </Button>
      </div>
    </div>
  );
}

function RowMenu<TData>({ row, actions }: { row: Row<TData>; actions: Table20Action<TData>[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="-my-1 h-7 w-7" aria-label="Row actions">
          <MoreHorizontalIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {actions.filter((a) => !a.hidden?.(row.original)).map((a) => (
          <DropdownMenuItem key={a.label} onSelect={() => a.onSelect(row.original)}>
            {a.icon ? <a.icon className="text-muted-foreground" /> : null}
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

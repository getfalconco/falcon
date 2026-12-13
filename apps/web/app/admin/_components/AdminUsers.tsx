"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import { RotateCw, Trash2, X } from "lucide-react";
import { SortHeader, Table20, type Table20ColumnMeta } from "@/components/ui/table-20";
import { Badge } from "@/components/ui/table-20-utils/badge";
import { Button } from "@/components/ui/table-20-utils/button";
import { cn } from "@/lib/utils";
import {
  AUDIT_ACTION_LABEL,
  AUDIT_MISSING,
  AUDIT_MISSING_TEXT,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  type AdminUserRow,
  type AuditResponse,
  type AuditRow,
  type HoldingRow,
  type HoldingsResponse,
  type UsersOrder,
  type UsersResponse,
} from "@/lib/admin/users/shape";
import { BlurOverlay } from "../../app/_components/shell/BlurOverlay";
import { CardHeader } from "../../app/_components/shell/ui";
import { MONO } from "../../app/_components/parts";

/**
 * Database > Users: every account with its name, email, email status, sign-up
 * date and stored portfolio (GET /api/admin/users, searched, sorted and paged
 * on the server). "View portfolio" opens the user's holdings at live prices
 * (POST /api/admin/users/portfolio), which the server logs first; the log is
 * listed under the table, newest first (GET /api/admin/users/audit). "Delete"
 * opens a confirmation that needs the user's email typed in, then calls
 * DELETE /api/admin/users/[id], which logs the deletion before it deletes.
 * Admin accounts (ADMIN_EMAILS) have no Delete. While the audit table is
 * missing both the popup and the deletion show the refusal instead.
 *
 * Holdings stay in this component's state only: never stored in the browser,
 * never logged.
 */

const meta = (m: Table20ColumnMeta) => m;
const NUM = "whitespace-nowrap text-right tabular-nums";

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const TIME = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const SHARES = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

function money(n: number | null, currency: string): string {
  if (n === null) return "";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

const signedMoney = (n: number | null, currency: string) => (n === null ? "" : `${n > 0 ? "+" : n < 0 ? "-" : ""}${money(Math.abs(n), currency)}`);
const signedPct = (n: number | null) => (n === null ? "" : `${n > 0 ? "+" : n < 0 ? "-" : ""}${Math.abs(n).toFixed(2)}%`);
const tone = (n: number | null) => (n === null || n === 0 ? "text-muted-foreground" : n > 0 ? "text-up" : "text-down");

async function getJson<T>(url: string, init?: RequestInit): Promise<{ ok: true; body: T } | { ok: false; error: string; code?: string }> {
  try {
    const res = await fetch(url, { cache: "no-store", ...init });
    const body = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
    if (!res.ok || !body) return { ok: false, error: body?.error ?? `HTTP ${res.status}`, code: body?.code };
    return { ok: true, body };
  } catch {
    return { ok: false, error: "Could not reach the server" };
  }
}

export function AdminUsers() {
  const [query, setQuery] = useState("");
  const [serverQuery, setServerQuery] = useState("");
  const [order, setOrder] = useState<UsersOrder>("desc");
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [pageIndex, setPageIndex] = useState(0);
  const [page, setPage] = useState<UsersResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<AdminUserRow | null>(null);
  const [deleting, setDeleting] = useState<AdminUserRow | null>(null);
  const request = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setServerQuery(query.trim()), 300);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => setPageIndex(0), [serverQuery, order, pageSize]);

  const load = useCallback(async () => {
    const req = ++request.current;
    setBusy(true);
    setError(null);
    const params = new URLSearchParams({ order, limit: String(pageSize), offset: String(pageIndex * pageSize) });
    if (serverQuery) params.set("q", serverQuery);
    const res = await getJson<UsersResponse>(`/api/admin/users?${params}`);
    if (req !== request.current) return;
    if (res.ok) setPage(res.body);
    else setError(res.error);
    setBusy(false);
  }, [order, pageIndex, pageSize, serverQuery]);

  const loadAudit = useCallback(async () => {
    const res = await getJson<AuditResponse>("/api/admin/users/audit");
    if (res.ok) {
      setAudit(res.body);
      setAuditError(null);
    } else setAuditError(res.error);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const columns = useMemo<ColumnDef<AdminUserRow>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: "Name",
        enableSorting: false,
        cell: ({ row }) => <span className="line-clamp-1">{row.original.name || <span className="text-muted-foreground/60">None</span>}</span>,
        meta: meta({ label: "Name", className: "min-w-[120px]" }),
      },
      {
        id: "surname",
        accessorKey: "surname",
        header: "Surname",
        enableSorting: false,
        cell: ({ row }) => <span className="line-clamp-1">{row.original.surname}</span>,
        meta: meta({ label: "Surname", className: "min-w-[110px]" }),
      },
      {
        id: "email",
        accessorKey: "email",
        header: "Email",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <span className="line-clamp-1 text-muted-foreground" title={row.original.email}>
            {row.original.email}
          </span>
        ),
        meta: meta({ label: "Email", className: "min-w-[200px]" }),
      },
      {
        id: "verified",
        accessorKey: "verified",
        header: "Status",
        enableSorting: false,
        cell: ({ row }) => {
          const verified = row.original.verified;
          return (
            <Badge variant="outline" className={cn("whitespace-nowrap px-1.5 py-0 text-[11px] font-normal", verified ? "border-up/30 text-up" : "text-muted-foreground")}>
              {verified ? "Verified" : "Unverified"}
            </Badge>
          );
        },
        meta: meta({ label: "Status", className: "w-[112px]" }),
      },
      {
        id: "signedUp",
        accessorKey: "signedUpAt",
        header: ({ column }) => <SortHeader column={column}>Signed up</SortHeader>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground" title={TIME.format(Date.parse(row.original.signedUpAt))}>
            {DAY.format(Date.parse(row.original.signedUpAt))}
          </span>
        ),
        meta: meta({ label: "Signed up", className: "w-[124px]" }),
      },
      {
        id: "portfolio",
        accessorKey: "portfolio",
        header: "Portfolio",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.portfolio ? <span className="line-clamp-1">{row.original.portfolio}</span> : <span className="text-muted-foreground/60">None</span>,
        meta: meta({ label: "Portfolio", className: "min-w-[120px]" }),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1">
            {row.original.portfolio ? (
              <Button variant="outline" size="sm" className="h-7 whitespace-nowrap px-2 text-xs" onClick={() => setViewing(row.original)}>
                View portfolio
              </Button>
            ) : null}
            {row.original.protected ? (
              <span className="px-2 text-xs text-muted-foreground/60" title="On ADMIN_EMAILS: cannot be deleted here">
                Admin
              </span>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 whitespace-nowrap px-2 text-xs text-down hover:bg-down/10 hover:text-down"
                onClick={() => setDeleting(row.original)}
                aria-label={`Delete ${row.original.email}`}
              >
                <Trash2 aria-hidden />
                Delete
              </Button>
            )}
          </div>
        ),
        meta: meta({ className: "w-[210px] text-right" }),
      },
    ],
    [],
  );

  const data = useMemo(() => page?.rows ?? [], [page]);
  const total = page?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const sorting = useMemo<SortingState>(() => [{ id: "signedUp", desc: order === "desc" }], [order]);

  return (
    <>
      <CardHeader title="Users" rule={false} />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-3">
        <Table20
          className="min-h-[360px] flex-[3]"
          columns={columns}
          data={data}
          getRowId={(r) => r.id}
          selectable={false}
          filterPlaceholder="Search by name or email"
          filter={{ value: query, onChange: setQuery }}
          // The server already matched; keep every row it sent.
          globalFilterFn={() => true}
          serverSorting={{
            sorting,
            onSortingChange: (next) => {
              const s = next[0];
              setOrder(s && s.id === "signedUp" ? (s.desc ? "desc" : "asc") : order === "desc" ? "asc" : "desc");
            },
          }}
          pageSize={pageSize}
          pageSizeOptions={[...PAGE_SIZES]}
          onPageSizeChange={setPageSize}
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
          empty={error ?? (serverQuery ? `No users match ${serverQuery}` : "No users")}
          toolbar={
            <>
              <span className="text-fs-12.5 tabular-nums text-muted-foreground">
                {error && data.length ? error : page ? `${total.toLocaleString("en-US")} ${total === 1 ? "user" : "users"}` : ""}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-8"
                onClick={() => {
                  void load();
                  void loadAudit();
                }}
                disabled={busy}
              >
                <RotateCw aria-hidden />
                Refresh
              </Button>
            </>
          }
        />
        {page && !page.portfoliosAvailable ? <p className="px-1 text-[11px] leading-4 text-muted-foreground/70">The portfolio tables are not there yet, so no portfolios are listed.</p> : null}
        <AuditLog audit={audit} error={auditError} />
      </div>
      <PortfolioPopup
        user={viewing}
        onClose={() => setViewing(null)}
        onLogged={() => void loadAudit()}
      />
      <DeleteDialog
        user={deleting}
        auditMissing={audit !== null && !audit.available}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          void load();
          void loadAudit();
        }}
      />
    </>
  );
}

function AuditLog({ audit, error }: { audit: AuditResponse | null; error: string | null }) {
  const columns = useMemo<ColumnDef<AuditRow>[]>(
    () => [
      {
        id: "at",
        accessorKey: "at",
        header: "When",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{TIME.format(Date.parse(row.original.at))}</span>,
        meta: meta({ label: "When", className: "w-[200px]" }),
      },
      {
        id: "action",
        accessorFn: (r) => AUDIT_ACTION_LABEL[r.action] ?? r.action,
        header: "Action",
        enableSorting: false,
        cell: ({ row }) => {
          const a = row.original.action;
          return (
            <Badge variant="outline" className={cn("whitespace-nowrap px-1.5 py-0 text-[11px] font-normal", a === "view_portfolio" ? "text-muted-foreground" : "border-down/30 text-down")}>
              {AUDIT_ACTION_LABEL[a] ?? a}
            </Badge>
          );
        },
        meta: meta({ label: "Action", className: "w-[140px]" }),
      },
      {
        id: "admin",
        accessorKey: "adminEmail",
        header: "Admin",
        enableSorting: false,
        cell: ({ row }) => <span className="line-clamp-1">{row.original.adminEmail}</span>,
        meta: meta({ label: "Admin", className: "min-w-[180px]" }),
      },
      {
        id: "user",
        accessorFn: (r) => `${r.userName ?? ""} ${r.userEmail ?? ""} ${r.targetEmail ?? ""} ${r.userId}`,
        header: "User",
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          if (!r.userEmail && r.targetEmail) {
            return (
              <span className="line-clamp-1 text-muted-foreground" title={`Account deleted. Id ${r.userId}`}>
                {r.targetEmail} <span className="text-muted-foreground/60">(deleted)</span>
              </span>
            );
          }
          if (!r.userEmail) return <span className="text-muted-foreground" style={{ fontFamily: MONO }} title="This account no longer exists">{r.userId}</span>;
          return (
            <span className="line-clamp-1">
              {r.userName ? <span>{r.userName} </span> : null}
              <span className="text-muted-foreground">{r.userEmail}</span>
            </span>
          );
        },
        meta: meta({ label: "User", className: "min-w-[240px]" }),
      },
    ],
    [],
  );

  return (
    <section className="flex min-h-[260px] flex-[2] flex-col gap-2" aria-label="Audit log">
      <div className="flex items-baseline gap-3 px-1 pt-1">
        <h2 className="text-fs-13 font-semibold text-foreground">Audit log</h2>
        <span className="text-fs-12.5 text-muted-foreground">Every portfolio view and user deletion, newest first.</span>
      </div>
      {audit && !audit.available ? (
        <div className="rounded-lg border border-dashed px-4 py-6 text-center text-fs-13 text-muted-foreground">
          <p className="font-medium text-foreground">{AUDIT_MISSING_TEXT}</p>
          <p className="mt-1">Portfolios cannot be viewed and users cannot be deleted until it exists, because every action must be logged.</p>
        </div>
      ) : (
        <Table20
          className="flex-1"
          columns={columns}
          data={audit?.rows ?? []}
          getRowId={(r) => String(r.id)}
          selectable={false}
          filterPlaceholder="Filter by admin or user"
          pageSize={25}
          loading={!audit && !error}
          empty={error ?? "Nothing has been logged yet"}
        />
      )}
    </section>
  );
}

function DeleteDialog({ user, auditMissing, onClose, onDeleted }: { user: AdminUserRow | null; auditMissing: boolean; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTyped("");
    setBusy(false);
    setError(null);
  }, [user]);

  const fullName = user ? [user.name, user.surname].filter(Boolean).join(" ") : "";
  const matches = !!user && typed.trim().toLowerCase() === user.email.trim().toLowerCase() && user.email.trim() !== "";
  const canDelete = matches && !busy && !auditMissing;

  const submit = async () => {
    if (!user || !canDelete) return;
    setBusy(true);
    setError(null);
    const res = await getJson<{ ok: true }>(`/api/admin/users/${encodeURIComponent(user.id)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail: typed.trim() }),
    });
    setBusy(false);
    if (res.ok) onDeleted();
    else setError(res.code === AUDIT_MISSING ? `${AUDIT_MISSING_TEXT}. Nothing was deleted.` : res.error);
  };

  return (
    <BlurOverlay open={user !== null} onClose={busy ? () => {} : onClose} label="Delete user">
      <div className="w-[min(520px,calc(100vw-32px))] rounded-xl border border-line/10 bg-background text-sm shadow-xl">
        <div className="flex items-start gap-3 border-b border-line/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Delete user</div>
            <div className="mt-0.5 truncate font-semibold text-foreground">{fullName || "No name"}</div>
            <div className="truncate text-muted-foreground">{user?.email}</div>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close" disabled={busy} data-autofocus>
            <X aria-hidden />
          </Button>
        </div>
        <form
          className="space-y-3 px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="text-foreground">
            This permanently deletes the account and cannot be undone. Their sign-in, sessions, watchlist and answers, stored portfolio and history, Falcon AI chats and usage, and profile photo are removed.
          </p>
          <p className="text-xs text-muted-foreground">The audit log keeps a record of this deletion with the account&apos;s id and email.</p>
          {auditMissing ? (
            <div className="rounded-lg border border-dashed px-3 py-2 text-xs">
              <span className="font-medium text-foreground">{AUDIT_MISSING_TEXT}.</span> <span className="text-muted-foreground">Users cannot be deleted until every deletion can be logged.</span>
            </div>
          ) : null}
          <label className="block">
            <span className="text-xs text-muted-foreground">Type the user&apos;s email to confirm</span>
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder={user?.email}
              disabled={busy}
              className="mt-1 h-9 w-full rounded-md border border-border bg-transparent px-3 text-fs-13 outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </label>
          {error ? <p className="text-down">{error}</p> : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" size="sm" className="h-8" disabled={!canDelete}>
              <Trash2 aria-hidden />
              {busy ? "Deleting..." : "Delete user"}
            </Button>
          </div>
        </form>
      </div>
    </BlurOverlay>
  );
}

type PopupState = { status: "loading" } | { status: "error"; error: string; refused: boolean } | { status: "ready"; data: HoldingsResponse };

function PortfolioPopup({ user, onClose, onLogged }: { user: AdminUserRow | null; onClose: () => void; onLogged: () => void }) {
  const [state, setState] = useState<PopupState>({ status: "loading" });
  const onLoggedRef = useRef(onLogged);
  onLoggedRef.current = onLogged;

  useEffect(() => {
    if (!user) return;
    let live = true;
    setState({ status: "loading" });
    void getJson<HoldingsResponse>("/api/admin/users/portfolio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.id }),
    }).then((res) => {
      if (!live) return;
      if (res.ok) {
        setState({ status: "ready", data: res.body });
        onLoggedRef.current();
      } else setState({ status: "error", error: res.error, refused: res.code === AUDIT_MISSING });
    });
    return () => {
      live = false;
      // Holdings leave memory with the popup.
      setState({ status: "loading" });
    };
  }, [user]);

  const fullName = user ? [user.name, user.surname].filter(Boolean).join(" ") : "";

  return (
    <BlurOverlay open={user !== null} onClose={onClose} label="Portfolio">
      <div className="w-[min(880px,calc(100vw-32px))] rounded-xl border border-line/10 bg-background text-sm shadow-xl">
        <div className="flex items-start gap-3 border-b border-line/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Portfolio</div>
            <div className="mt-0.5 truncate font-semibold text-foreground">
              {fullName || user?.email}
              {fullName ? <span className="ml-2 font-normal text-muted-foreground">{user?.email}</span> : null}
            </div>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close" data-autofocus>
            <X aria-hidden />
          </Button>
        </div>
        <div className="max-h-[74vh] overflow-y-auto px-5 py-4">
          {state.status === "loading" ? <p className="text-muted-foreground">Loading...</p> : null}
          {state.status === "error" && state.refused ? (
            <div className="rounded-lg border border-dashed px-4 py-6 text-center">
              <p className="font-medium text-foreground">{AUDIT_MISSING_TEXT}</p>
              <p className="mt-1 text-muted-foreground">Holdings are not shown until every view can be logged.</p>
            </div>
          ) : null}
          {state.status === "error" && !state.refused ? <p className="text-down">{state.error}</p> : null}
          {state.status === "ready" ? <Holdings data={state.data} /> : null}
        </div>
      </div>
    </BlurOverlay>
  );
}

function Holdings({ data }: { data: HoldingsResponse }) {
  const main = data.totals[0] ?? null;
  return (
    <>
      {main ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Total value" value={money(main.total, main.currency)} />
          <Stat label="Holdings" value={money(main.holdings, main.currency)} />
          <Stat label="Cash" value={money(main.cash, main.currency)} />
          <Stat
            label="Today"
            value={main.dayChange === null ? "No change data" : signedMoney(main.dayChange, main.currency)}
            className={tone(main.dayChange)}
          />
        </div>
      ) : (
        <p className="text-muted-foreground">Nothing is stored for this user.</p>
      )}
      {data.totals.length > 1 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Also held:{" "}
          {data.totals
            .slice(1)
            .map((t) => `${money(t.total, t.currency)} in ${t.currency}`)
            .join(", ")}
        </p>
      ) : null}
      {data.accounts.length ? <p className="mt-3 text-xs text-muted-foreground">Accounts: {data.accounts.map((a) => a.label).join(", ")}</p> : null}

      <div className="mt-4 overflow-x-auto rounded-lg border">
        <table className="w-full text-fs-13">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="h-9 px-3 font-medium">Ticker</th>
              <th className="h-9 px-3 font-medium">Name</th>
              <th className="h-9 px-3 text-right font-medium">Shares</th>
              <th className="h-9 px-3 text-right font-medium">Price</th>
              <th className="h-9 px-3 text-right font-medium">Value</th>
              <th className="h-9 px-3 text-right font-medium">Today</th>
            </tr>
          </thead>
          <tbody>
            {data.positions.length ? (
              data.positions.map((p) => <HoldingLine key={p.key} p={p} />)
            ) : (
              <tr>
                <td colSpan={6} className="h-16 px-3 text-center text-muted-foreground">
                  No positions{main && main.cash ? ", cash only" : ""}
                </td>
              </tr>
            )}
          </tbody>
          {main && data.positions.length ? (
            <tfoot>
              <tr className="border-t font-medium">
                <td className="px-3 py-2" colSpan={4}>
                  Total ({main.currency})
                </td>
                <td className={`px-3 py-2 ${NUM}`}>{money(main.holdings, main.currency)}</td>
                <td className={`px-3 py-2 ${NUM} ${tone(main.dayChange)}`}>{signedMoney(main.dayChange, main.currency)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <p className="mt-3 text-[11px] leading-4 text-muted-foreground/70">
        Stored shares at live quotes where available, else the last close, else the price saved with the import. This view was logged for {TIME.format(Date.parse(data.viewedAt))}.
      </p>
    </>
  );
}

function HoldingLine({ p }: { p: HoldingRow }) {
  return (
    <tr className="border-b last:border-b-0">
      <td className="whitespace-nowrap px-3 py-2 font-medium" style={{ fontFamily: MONO }}>
        {p.ticker}
      </td>
      <td className="max-w-[240px] truncate px-3 py-2 text-muted-foreground" title={p.name}>
        {p.name}
      </td>
      <td className={`px-3 py-2 ${NUM}`}>{p.shares === null ? "" : SHARES.format(p.shares)}</td>
      <td className={`px-3 py-2 ${NUM}`} title={p.priceSource === "close" ? "Last close" : p.priceSource === "import" ? "Price saved with the import" : undefined}>
        {money(p.price, p.currency)}
        {p.priceSource && p.priceSource !== "live" ? <span className="ml-1 text-muted-foreground/60">{p.priceSource === "close" ? "close" : "import"}</span> : null}
      </td>
      <td className={`px-3 py-2 ${NUM}`}>{money(p.value, p.currency)}</td>
      <td className={`px-3 py-2 ${NUM} ${tone(p.dayChange)}`}>
        {signedMoney(p.dayChange, p.currency)}
        {p.dayChangePct !== null ? <span className="ml-1.5 text-xs">{signedPct(p.dayChangePct)}</span> : null}
      </td>
    </tr>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-base font-semibold tabular-nums text-foreground", className)}>{value}</div>
    </div>
  );
}

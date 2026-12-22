"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter, useSelectedLayoutSegment } from "next/navigation";
import { Activity, Bird, LayoutGrid, Users, Wallet, Waypoints } from "lucide-react";
import BrandMark from "../../components/BrandMark";
import { Sidebar, type RailItem } from "../../app/_components/Sidebar";
import { Dropdown, SelectorLabel, selectorClass } from "../../app/_components/shell/ui";
import { AccountMenu, CRUMB, Crumbs } from "../../app/_components/shell/topbar-parts";
import { DATABASE_TABLES, isDatabaseTable, type DatabaseTable } from "../../app/_components/database/tables";

type AdminView = "dashboard" | "health" | "spending" | "kestrel" | DatabasePage;
/** A page of the Database workspace: a stored table, Graph (app/admin/(panel)/graph) or Users (app/admin/(panel)/users). */
type DatabasePage = DatabaseTable | "graph" | "users";

const DATABASE_RAIL: readonly RailItem<DatabasePage>[] = [...DATABASE_TABLES, { id: "graph", label: "Graph", icon: Waypoints }, { id: "users", label: "Users", icon: Users }];
const isDatabasePage = (id: string | null | undefined): id is DatabasePage => id === "graph" || id === "users" || isDatabaseTable(id);
type WorkspaceId = "main" | "database";

/**
 * The admin's two workspaces, switched from the breadcrumb like the app's
 * workspaces: Main (Dashboard, System Health, Spending, Kestrel) and Database (News, Vessels,
 * Attention, Short Interest, Power and travel, Graph, Users). The rail shows only the open
 * workspace's pages. Switching to Main opens the Dashboard; switching to
 * Database opens the last table open there (News the first time).
 */
const WORKSPACES: { id: WorkspaceId; name: string; rail: readonly RailItem<AdminView>[] }[] = [
  {
    id: "main",
    name: "Main",
    rail: [
      { id: "dashboard", label: "Dashboard", icon: LayoutGrid },
      { id: "health", label: "System Health", icon: Activity },
      { id: "spending", label: "Spending", icon: Wallet },
      { id: "kestrel", label: "Kestrel", icon: Bird },
    ],
  },
  { id: "database", name: "Database", rail: DATABASE_RAIL },
];

/**
 * The admin's desktop shell, built from the Workspace's pieces: the top bar
 * (Falcon mark, "Admin / Database / News" with the workspace switcher in the
 * middle, the account menu with Sign out), the rail and one white card on the
 * gray page. The open page comes from the route segment under the panel (none
 * for the Dashboard, the table id otherwise), which holds on the admin host's
 * rewritten addresses too; the open workspace is the one that holds that page.
 */
export function AdminShell({ email, home, login, children }: { email: string; home: string; login: string; children: React.ReactNode }) {
  const router = useRouter();
  const segment = useSelectedLayoutSegment();
  const current: AdminView = segment === "health" || segment === "spending" || segment === "kestrel" ? segment : isDatabasePage(segment) ? segment : "dashboard";
  const workspace = WORKSPACES.find((w) => w.rail.some((r) => r.id === current)) ?? WORKSPACES[0];
  const label = workspace.rail.find((r) => r.id === current)?.label ?? "Dashboard";

  // The last table open, so switching back to Database returns to it.
  const lastTable = useRef<DatabasePage | null>(null);
  useEffect(() => {
    if (isDatabasePage(current)) lastTable.current = current;
  }, [current]);

  const signOut = useCallback(() => {
    void fetch("/api/admin/session", { method: "DELETE" }).finally(() => window.location.assign(login));
  }, [login]);
  const nav = useCallback(
    (id: AdminView) => {
      if (id === "dashboard") return router.push(home);
      router.push(home === "/" ? `/${id}` : `${home}/${id}`);
    },
    [home, router],
  );
  const switchTo = useCallback(
    (id: string) => {
      const w = WORKSPACES.find((x) => x.id === id);
      if (!w || w.id === workspace.id) return;
      // Main always opens on the Dashboard; Database returns to the last table open.
      nav(w.id === "database" ? (lastTable.current ?? w.rail[0].id) : w.rail[0].id);
    },
    [nav, workspace.id],
  );

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-page text-fore" style={{ fontFamily: "var(--f-font-sans)" }}>
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 px-4">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
          <BrandMark size={24} className="mr-1.5" />
          <span className={`${CRUMB} shrink-0 cursor-default px-2.5 text-fore`}>Admin</span>
          <span className="shrink-0 px-0.5 text-fs-15 text-faint-3" aria-hidden>
            /
          </span>
          <Dropdown
            label="Workspaces"
            width={280}
            className="shrink-0"
            searchPlaceholder="Select a workspace..."
            groups={[{ label: "Workspaces", items: WORKSPACES.map((w) => ({ id: w.id, label: w.name, selected: w.id === workspace.id })) }]}
            onSelect={switchTo}
            button={({ open, props }) => (
              <button {...props} aria-label={`Workspace: ${workspace.name}. Switch workspace`} className={selectorClass(open)}>
                <SelectorLabel>{workspace.name}</SelectorLabel>
              </button>
            )}
          />
          <Crumbs crumbs={[{ id: current, label, title: label }]} />
        </nav>
        <AccountMenu email={email} onSignOut={signOut} />
      </header>
      <div className="flex min-h-0 flex-1">
        <Sidebar heading={workspace.name} items={workspace.rail} current={current} onNav={nav} onSignOut={signOut} account={false} status={null} />
        <div className="mb-3 mr-3 flex min-w-0 flex-1">
          <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]">{children}</section>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useCallback } from "react";
import { useRouter, useSelectedLayoutSegment } from "next/navigation";
import { Activity, LayoutGrid } from "lucide-react";
import BrandMark from "../../components/BrandMark";
import { Sidebar, type RailItem } from "../../app/_components/Sidebar";
import { AccountMenu, CRUMB, Crumbs } from "../../app/_components/shell/topbar-parts";
import { DATABASE_TABLES, isDatabaseTable, type DatabaseTable } from "../../app/_components/database/tables";

type AdminView = "dashboard" | "health" | DatabaseTable;

/** The admin rail: the Dashboard, then the Database tables (News, Vessels, Attention, Short Interest, Power and travel). */
const RAIL: RailItem<AdminView>[] = [{ id: "dashboard", label: "Dashboard", icon: LayoutGrid }, { id: "health", label: "System Health", icon: Activity }, ...DATABASE_TABLES];

/** The breadcrumb's middle level: which section each admin page sits in ("Admin / Main / Dashboard", "Admin / Database / News"). */
const SECTIONS: { id: string; label: string; views: readonly AdminView[] }[] = [
  { id: "main", label: "Main", views: ["dashboard", "health"] },
  { id: "database", label: "Database", views: DATABASE_TABLES.map((t) => t.id) },
];

/**
 * The admin's desktop shell, built from the Workspace's pieces: the top bar
 * (Falcon mark, "Admin / Database / News", the account menu with Sign out), the rail
 * and one white card on the gray page. The open page comes from the route
 * segment under the panel (none for the Dashboard, the table id otherwise),
 * which holds on the admin host's rewritten addresses too.
 */
export function AdminShell({ email, home, login, children }: { email: string; home: string; login: string; children: React.ReactNode }) {
  const router = useRouter();
  const segment = useSelectedLayoutSegment();
  const current: AdminView = segment === "health" ? "health" : isDatabaseTable(segment) ? segment : "dashboard";
  const label = RAIL.find((r) => r.id === current)?.label ?? "Dashboard";
  const section = SECTIONS.find((s) => s.views.includes(current));
  const crumbs = [...(section ? [{ id: `section-${section.id}`, label: section.label, title: section.label }] : []), { id: current, label, title: label }];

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

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-page text-fore" style={{ fontFamily: "var(--f-font-sans)" }}>
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 px-4">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
          <BrandMark size={24} className="mr-1.5" />
          <span className={`${CRUMB} shrink-0 cursor-default px-2.5 text-fore`}>Admin</span>
          <Crumbs crumbs={crumbs} />
        </nav>
        <AccountMenu email={email} onSignOut={signOut} />
      </header>
      <div className="flex min-h-0 flex-1">
        <Sidebar heading="Admin" items={RAIL} current={current} onNav={nav} onSignOut={signOut} account={false} status={null} />
        <div className="mb-3 mr-3 flex min-w-0 flex-1">
          <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]">{children}</section>
        </div>
      </div>
    </div>
  );
}

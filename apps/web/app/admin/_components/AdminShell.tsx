"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { LayoutGrid } from "lucide-react";
import BrandMark from "../../components/BrandMark";
import { Sidebar, type RailItem } from "../../app/_components/Sidebar";
import { AccountMenu, CRUMB, Crumbs } from "../../app/_components/shell/topbar-parts";

type AdminView = "dashboard";

/** The admin rail: only the Dashboard for now. */
const RAIL: RailItem<AdminView>[] = [{ id: "dashboard", label: "Dashboard", icon: LayoutGrid }];

/**
 * The admin's desktop shell, built from the Workspace's pieces: the top bar
 * (Falcon mark, "Admin / Dashboard", the account menu with Sign out), the rail
 * and one white card on the gray page.
 */
export function AdminShell({ email, home, login, children }: { email: string; home: string; login: string; children: React.ReactNode }) {
  const router = useRouter();
  const signOut = useCallback(() => {
    void fetch("/api/admin/session", { method: "DELETE" }).finally(() => window.location.assign(login));
  }, [login]);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-page text-fore" style={{ fontFamily: "var(--f-font-sans)" }}>
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 px-4">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
          <BrandMark size={24} className="mr-1.5" />
          <span className={`${CRUMB} shrink-0 cursor-default px-2.5 text-fore`}>Admin</span>
          <Crumbs crumbs={[{ id: "dashboard", label: "Dashboard" }]} />
        </nav>
        <AccountMenu email={email} onSignOut={signOut} />
      </header>
      <div className="flex min-h-0 flex-1">
        <Sidebar heading="Admin" items={RAIL} current="dashboard" onNav={() => router.push(home)} onSignOut={signOut} account={false} status={null} />
        <div className="mb-3 mr-3 flex min-w-0 flex-1">
          <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]">{children}</section>
        </div>
      </div>
    </div>
  );
}

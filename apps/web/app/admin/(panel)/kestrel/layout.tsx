import { Suspense } from "react";
import { requireKestrelAdmin } from "@/lib/kestrel/access";
import { kestrelSource } from "@/lib/kestrel/source";
import { CardHeader } from "../../../app/_components/shell/ui";
import { KestrelTabs } from "./_components/KestrelTabs";
import { Notice } from "./_components/ui";
import { kestrelBase } from "./_components/base";

export const dynamic = "force-dynamic";
export const metadata = { title: "Kestrel | Admin | Falcon" };

/**
 * Kestrel operations panel (admin only): watches the experiment, cannot
 * change it. 404 for anyone but a signed-in admin on ADMIN_USER_IDS; each
 * page and action checks again.
 */
export default async function KestrelLayout({ children }: { children: React.ReactNode }) {
  await requireKestrelAdmin();
  const src = await kestrelSource();
  const base = kestrelBase();
  return (
    <div role="region" aria-label="Kestrel operations" className="falcon-shadcn flex min-h-0 flex-1 flex-col">
      <CardHeader title="Kestrel operations" rule={false} actions={<span className="text-fs-12 text-quiet">{src.mode === "db" ? "Database" : src.mode === "seed" ? "Seeded data" : "Not set up"}</span>} />
      <Suspense>
        <KestrelTabs base={base} />
      </Suspense>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-4">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-5">
          {src.mode === "seed" ? (
            <Notice>
              Seeded data. The Kestrel tables are not reachable from this environment (migration apps/web/supabase/migrations/20261231_kestrel_ops.sql), so this panel shows a generated example run. Nothing here is real and no alert is sent.
            </Notice>
          ) : src.mode === "absent" ? (
            <Notice>The Kestrel tables are not reachable from this environment (migration apps/web/supabase/migrations/20261231_kestrel_ops.sql).</Notice>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}

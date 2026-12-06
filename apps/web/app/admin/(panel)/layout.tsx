import { redirect } from "next/navigation";
import { getAdminSession, adminPaths } from "@/lib/admin/server";
import { THEME_BOOT_SCRIPT } from "@/lib/workspace/theme-boot";
import { ThemeBoot } from "../../app/_components/ThemeBoot";
import { AdminShell } from "../_components/AdminShell";

export const dynamic = "force-dynamic";

/**
 * The signed-in admin: the Workspace's shell (top bar, rail, theme) around one
 * white card. The session is checked here as well as in middleware.ts.
 */
export default async function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  const session = await getAdminSession();
  const paths = adminPaths();
  if (!session) redirect(paths.login);
  return (
    <div className="min-h-[100dvh] bg-canvas">
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      <ThemeBoot />
      <AdminShell email={session.email} home={paths.home} login={paths.login}>
        {children}
      </AdminShell>
    </div>
  );
}

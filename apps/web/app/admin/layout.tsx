import type { Metadata } from "next";
import { LIGHT_ONLY_SCRIPT } from "@/lib/workspace/theme-boot";
import { AdminLightTheme } from "./_components/AdminLightTheme";

export const metadata: Metadata = {
  title: "Admin · Falcon",
  robots: { index: false, follow: false },
};

/**
 * The admin (admin.getfalcon.co; localhost:3000/admin under `next dev`).
 * middleware.ts routes the admin host here and answers 404 for these paths
 * on every other host; the panel layout checks the session again. Always
 * light (LIGHT_ONLY_SCRIPT, AdminLightTheme): no theme setting applies here.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: LIGHT_ONLY_SCRIPT }} />
      <AdminLightTheme />
      {children}
    </>
  );
}

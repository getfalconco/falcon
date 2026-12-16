import { redirect } from "next/navigation";
import { adminPaths, getAdminSession } from "@/lib/admin/server";
import { AdminGraph } from "../../_components/AdminGraph";

export const dynamic = "force-dynamic";

export const metadata = { title: "Graph | Admin | Falcon" };

/**
 * Database > Graph: admin.getfalcon.co/graph (localhost:3000/admin/graph under
 * `next dev`). The admin session is checked here too, on every request, on
 * top of middleware.ts and the panel layout.
 */
export default async function AdminGraphPage() {
  if (!(await getAdminSession())) redirect(adminPaths().login);
  return <AdminGraph />;
}

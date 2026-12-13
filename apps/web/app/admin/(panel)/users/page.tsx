import { redirect } from "next/navigation";
import { adminPaths, getAdminSession } from "@/lib/admin/server";
import { AdminUsers } from "../../_components/AdminUsers";

export const dynamic = "force-dynamic";

export const metadata = { title: "Users | Admin | Falcon" };

/**
 * Database > Users: admin.getfalcon.co/users (localhost:3000/admin/users under
 * `next dev`). The admin session is checked here too, on every request, on
 * top of middleware.ts and the panel layout; the data routes check it again.
 */
export default async function AdminUsersPage() {
  if (!(await getAdminSession())) redirect(adminPaths().login);
  return <AdminUsers />;
}

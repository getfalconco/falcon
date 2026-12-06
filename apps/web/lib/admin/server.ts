import { cookies, headers } from "next/headers";
import { isAdminHost } from "@/lib/app-host";
import { ADMIN_COOKIE, adminBase, verifyAdminSession, type AdminSession } from "./session";

/** The admin session of this request (server components and route handlers), or null. */
export async function getAdminSession(): Promise<AdminSession | null> {
  return verifyAdminSession(cookies().get(ADMIN_COOKIE)?.value);
}

/** The admin's home and login paths for this request's host (lib/admin/session.ts adminBase). */
export function adminPaths(): { home: string; login: string } {
  const h = headers();
  return adminBase(isAdminHost(h.get("x-forwarded-host") ?? h.get("host")));
}

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { UsersDbError, listViews } from "@/lib/admin/users/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The admin audit log on the admin's Users page:
 *
 *   GET /api/admin/users/audit
 *   -> 200 AuditResponse (lib/admin/users/shape.ts): the latest 100 rows (portfolio
 *      views and deletions), newest first; { available: false } while public.admin_audit_log
 *      is missing
 *   -> 401 when not signed in as an admin, 502 when the database failed
 *
 * Admin only (middleware.ts, then requireAdmin here). Never cached.
 */
export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    return NextResponse.json(await listViews(), { headers: NO_STORE });
  } catch (err) {
    console.error("[api/admin/users/audit]", err instanceof UsersDbError ? err.code : "unknown");
    return NextResponse.json({ error: "Could not load the audit log" }, { status: 502, headers: NO_STORE });
  }
}

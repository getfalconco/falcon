import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { isAdminEmail } from "@/lib/admin/session";
import { adminDeleteUser } from "@/lib/admin/users/delete";
import { AuditMissing, UsersDbError, findUser, wasDeleted, writeAudit } from "@/lib/admin/users/server";
import { isUuid } from "@/lib/admin/users/shape";
import { deleteAccount, supabaseAccountStore } from "@/lib/account/delete-account";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Deleting a user from the admin's Database > Users page:
 *
 *   DELETE /api/admin/users/<uuid> { confirmEmail }
 *   -> 200 { ok, cleanup } deleted; 200 { ok, alreadyDeleted } when a logged
 *      deletion already removed it (idempotent)
 *   -> 400 bad id or the typed email does not match, 403 the signed-in admin
 *      or any ADMIN_EMAILS account, 404 no such user
 *   -> 503 { code: "audit_table_missing" } while public.admin_audit_log is
 *      missing: nothing is deleted without its audit row
 *   -> 401 not an admin, 502 / 503 the audit insert or the deletion failed
 *
 * The audit row (admin, user id, the email at deletion, now) is written
 * before anything is deleted (lib/admin/users/delete.ts); the deletion is the
 * member's own account deletion (lib/account/delete-account.ts). Admin only
 * (middleware.ts, then requireAdmin here). Never cached; errors are logged by
 * code only and nothing goes to Discord, Sentry or any other service.
 */
export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: "Send a user id." }, { status: 400, headers: NO_STORE });
  let confirmEmail: unknown = null;
  try {
    confirmEmail = ((await request.json()) as { confirmEmail?: unknown } | null)?.confirmEmail;
  } catch {
    // Handled by the confirmation guard.
  }
  const adminEmail = admin.session.email;
  try {
    const result = await adminDeleteUser(
      {
        findUser,
        wasDeleted,
        audit: (action, target) => writeAudit(adminEmail, action, target, true),
        deleteAccount: (id) => deleteAccount(supabaseAccountStore(getSupabaseAdmin()), id),
        isAdminEmail,
        isAuditMissing: (err) => err instanceof AuditMissing,
      },
      { adminEmail, userId: params.id, confirmEmail },
    );
    return NextResponse.json(result.body, { status: result.status, headers: NO_STORE });
  } catch (err) {
    console.error("[api/admin/users/delete]", err instanceof UsersDbError ? err.code : "unknown");
    return NextResponse.json({ error: "Could not delete this user" }, { status: 502, headers: NO_STORE });
  }
}

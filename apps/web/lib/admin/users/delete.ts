import type { DeleteOutcome } from "@/lib/account/delete-account";
import { AUDIT_MISSING, AUDIT_MISSING_TEXT } from "./shape";

/**
 * The admin deleting a user from Database > Users (DELETE
 * /api/admin/users/[id]). The order is the safety:
 *
 *   1. the user must exist; when it does not, a logged deletion of that id
 *      answers 200 `alreadyDeleted` (a second click, a retry), else 404;
 *   2. guards: never the signed-in admin, never an email on ADMIN_EMAILS, and
 *      the typed confirmation must equal the user's email;
 *   3. the audit row (admin, user id, the email at deletion, now) is written;
 *      when that fails, or the audit table is missing, nothing is deleted;
 *   4. the shared account deletion (lib/account/delete-account.ts). A user
 *      gone in the meantime counts as already deleted; a failure adds a
 *      'delete_user_failed' audit row (best effort).
 *
 * Every step goes through `deps`, so the guards are tested with mocks.
 */

export type DeleteTarget = { id: string; email: string | null };

export type AdminDeleteDeps = {
  findUser(id: string): Promise<DeleteTarget | null>;
  /** True when the audit log has a 'delete_user' row for this id; throws AuditMissing-like errors when it cannot tell. */
  wasDeleted(id: string): Promise<boolean>;
  /** Writes one audit row; throws when it could not (see isAuditMissing). */
  audit(action: "delete_user" | "delete_user_failed", target: DeleteTarget): Promise<void>;
  deleteAccount(id: string): Promise<DeleteOutcome>;
  isAdminEmail(email: string | null | undefined): boolean;
  isAuditMissing(err: unknown): boolean;
};

export type AdminDeleteResult = { status: number; body: Record<string, unknown> };

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export async function adminDeleteUser(deps: AdminDeleteDeps, input: { adminEmail: string; userId: string; confirmEmail: unknown }): Promise<AdminDeleteResult> {
  const target = await deps.findUser(input.userId);
  if (!target) {
    let gone = false;
    try {
      gone = await deps.wasDeleted(input.userId);
    } catch {
      gone = false;
    }
    return gone ? { status: 200, body: { ok: true, alreadyDeleted: true } } : { status: 404, body: { error: "No such user." } };
  }

  if (norm(target.email) && norm(target.email) === norm(input.adminEmail)) {
    return { status: 403, body: { error: "You cannot delete your own account here.", code: "self" } };
  }
  if (deps.isAdminEmail(target.email)) {
    return { status: 403, body: { error: "Admin accounts cannot be deleted here. Take the email off ADMIN_EMAILS first.", code: "admin" } };
  }
  if (typeof input.confirmEmail !== "string" || !norm(target.email) || norm(input.confirmEmail) !== norm(target.email)) {
    return { status: 400, body: { error: "Type the user's email to confirm.", code: "confirm" } };
  }

  try {
    await deps.audit("delete_user", target);
  } catch (err) {
    if (deps.isAuditMissing(err)) {
      return { status: 503, body: { error: `${AUDIT_MISSING_TEXT}. Users cannot be deleted until every deletion can be logged.`, code: AUDIT_MISSING } };
    }
    return { status: 502, body: { error: "Could not write the audit log. Nothing was deleted." } };
  }

  const outcome = await deps.deleteAccount(target.id);
  if (outcome.ok) return { status: 200, body: { ok: true, cleanup: outcome.cleanup } };
  if (outcome.notFound) return { status: 200, body: { ok: true, alreadyDeleted: true } };
  await deps.audit("delete_user_failed", target).catch(() => undefined);
  return {
    status: outcome.stage === "auth" ? 502 : 503,
    body: { error: outcome.stage === "auth" ? "Could not delete the account." : "Could not reach the account's data. Nothing was deleted.", stage: outcome.stage },
  };
}

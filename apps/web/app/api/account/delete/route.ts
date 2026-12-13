import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { deleteAccount, supabaseAccountStore } from "@/lib/account/delete-account";

export const revalidate = 0;

/**
 * Deletes the signed-in user. The JWT identifies who; the service role
 * performs the delete (client keys cannot call admin.deleteUser).
 *
 * The mobile app calls this route, and the desktop falls back to it when the
 * research-worker (which runs the same deletion inline, see
 * apps/research-worker/src/account-deletion.ts) cannot be reached. This
 * route holds no SnapTrade keys, so it does not remove the SnapTrade user
 * itself, nor the engine's risk data: it records both cleanups in
 * `account_deletion_tasks` BEFORE the auth user is deleted. The
 * research-worker that carried them out was removed on 2026-11-08, so the
 * rows now stay 'pending' as the record of what is owed. If the tasks cannot be
 * recorded, the account is not deleted, so nothing is left behind without a
 * record.
 *
 * Rows keyed to the user WITHOUT an ON DELETE CASCADE to auth.users are
 * removed here explicitly (checked against the live schema, 2026-12-12):
 *   - public.desk_usage (Falcon AI daily spend and request counts), after the
 *     auth user is gone, so a failed delete keeps the member's budget;
 *   - admin_invites.claimed_email for invites this user claimed (claimed_by
 *     is set null by its FK, the email would stay), before the auth user goes;
 *   - the profile photo in the private `avatars` bucket (storage objects never
 *     cascade), after the auth user is gone.
 * The invite step failing stops the deletion (nothing deleted yet). The
 * usage rows and the photo are best effort once the account is deleted: a
 * failure is logged with the user id for a manual cleanup, never reported as
 * a failed deletion. account_deletion_tasks keeps its rows on purpose (it is the record
 * of cleanups still owed). The steps live in lib/account/delete-account.ts,
 * shared with the admin's DELETE /api/admin/users/[id].
 */

export async function POST(request: Request) {
  try {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) {
      return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
    }

    const admin = getSupabaseAdmin();
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) {
      return NextResponse.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    }
    const userId = data.user.id;

    const outcome = await deleteAccount(supabaseAccountStore(admin), userId, { accessToken: token });
    if (outcome.ok) return NextResponse.json({ ok: true, userId, cleanup: outcome.cleanup });
    if (outcome.notFound) return NextResponse.json({ error: "Could not delete the account." }, { status: 500 });
    if (outcome.stage === "queue") {
      return NextResponse.json(
        { error: "Falcon could not schedule removal of your brokerage link and engine data. Your account was not deleted. Try again later." },
        { status: 503 },
      );
    }
    if (outcome.stage === "lookup" || outcome.stage === "invites") {
      return NextResponse.json({ error: "Could not reach your account's data. Nothing was deleted. Try again later." }, { status: 503 });
    }
    return NextResponse.json({ error: "Could not delete the account." }, { status: 500 });
  } catch (error) {
    console.error("[account/delete]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Could not delete the account." }, { status: 500 });
  }
}

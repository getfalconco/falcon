import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Deleting an account, shared by the member's own POST /api/account/delete
 * and the admin's DELETE /api/admin/users/[id]. Server only.
 *
 * Steps, in order (checked against the live schema, 2026-12-13):
 *   1. look up the account's legacy SnapTrade user id (snaptrade_secrets,
 *      broker_links), so its cleanup can be recorded; unknown = stop;
 *   2. record the cleanups owed outside Supabase in account_deletion_tasks
 *      (the SnapTrade user when there is one, the engine's risk data) BEFORE
 *      anything is deleted; failing = stop. No worker processes this queue
 *      since the research-worker was removed on 2026-11-08: the rows stay
 *      'pending' as the record of what is owed;
 *   3. clear admin_invites.claimed_email for invites this user claimed
 *      (claimed_by goes null by its FK, the email would stay); failing = stop;
 *   4. delete the auth user. Its sessions, identities and every row with an
 *      ON DELETE CASCADE go with it: onboarding_responses (watchlist and
 *      answers), portfolio_accounts, portfolio_positions,
 *      portfolio_holdings_history, desk_sessions, desk_memory,
 *      tracking_agents, paper_portfolios, portfolio_snapshots, research_jobs,
 *      broker_links, snaptrade_secrets. A failure cancels the pending tasks;
 *   5. what has no cascade: desk_usage rows and the profile photo in the
 *      private `avatars` bucket. Best effort once the account is gone; a
 *      failure is logged with the user id for a manual cleanup.
 *
 * Errors are logged by code only, never with names, emails or holdings.
 * The steps go through a small store (supabaseAccountStore) so tests can
 * replace it.
 */

export type CleanupStatus = "done" | "none" | "queued" | "unavailable";

export type DeleteStage = "lookup" | "queue" | "invites" | "auth";

export type DeleteOutcome =
  | { ok: true; cleanup: { snaptrade: CleanupStatus; engine: CleanupStatus } }
  /** The auth user was not there when it was deleted (already gone). */
  | { ok: false; notFound: true }
  | { ok: false; notFound: false; stage: DeleteStage; code: string };

type StoreError = { code?: string; message?: string } | null;

export type AccountStore = {
  /** The legacy SnapTrade user id, or null; throws when it cannot tell. */
  snaptradeUserId(userId: string): Promise<string | null>;
  queueTasks(rows: Record<string, unknown>[]): Promise<StoreError>;
  clearInviteEmails(userId: string): Promise<StoreError>;
  /** Ends the member's sessions with their own token (the member route only). */
  signOut?(accessToken: string): Promise<void>;
  deleteAuthUser(userId: string): Promise<{ error: StoreError; notFound: boolean }>;
  cancelTasks(userId: string): Promise<void>;
  deleteUsage(userId: string): Promise<StoreError>;
  removeAvatars(userId: string): Promise<StoreError>;
};

/** Profile photo paths a member can have (lib/account/avatar.ts, migrations/20261124_avatars_bucket.sql). */
export const AVATAR_PATHS = (userId: string) => ["png", "jpg", "webp"].map((ext) => `${userId}/avatar.${ext}`);

export function isMissingTable(error: StoreError): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || /schema cache|does not exist/i.test(error.message ?? "")));
}

const codeOf = (e: StoreError | unknown) => {
  const o = e as { code?: unknown; status?: unknown } | null;
  return typeof o?.code === "string" && o.code ? o.code : typeof o?.status === "number" ? String(o.status) : "unknown";
};

/** The store over Supabase with the service role. */
export function supabaseAccountStore(admin: SupabaseClient): AccountStore {
  return {
    async snaptradeUserId(userId) {
      for (const table of ["snaptrade_secrets", "broker_links"]) {
        const { data, error } = await admin.from(table).select("snaptrade_user_id").eq("user_id", userId).maybeSingle();
        if (error) {
          if (isMissingTable(error)) continue;
          throw new Error(`${table} lookup failed: ${error.code ?? "unknown"}`);
        }
        const id = (data as { snaptrade_user_id?: string | null } | null)?.snaptrade_user_id?.trim();
        if (id) return id;
      }
      return null;
    },
    async queueTasks(rows) {
      return (await admin.from("account_deletion_tasks").insert(rows)).error;
    },
    async clearInviteEmails(userId) {
      return (await admin.from("admin_invites").update({ claimed_email: null }).eq("claimed_by", userId)).error;
    },
    async signOut(accessToken) {
      await admin.auth.admin.signOut(accessToken, "global").catch(() => undefined);
    },
    async deleteAuthUser(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      const e = error as (StoreError & { status?: number }) | null;
      const notFound = Boolean(e && (e.status === 404 || e.code === "user_not_found"));
      return { error: e, notFound };
    },
    async cancelTasks(userId) {
      await admin
        .from("account_deletion_tasks")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("status", "pending")
        .then(undefined, () => undefined);
    },
    async deleteUsage(userId) {
      return (await admin.from("desk_usage").delete().eq("user_id", userId)).error;
    },
    async removeAvatars(userId) {
      return (await admin.storage.from("avatars").remove(AVATAR_PATHS(userId))).error;
    },
  };
}

/**
 * Deletes one account (the steps above). `accessToken` is the member's own
 * token when they delete themselves (their sessions are signed out first);
 * an admin deletion has none, and the sessions go with the auth user.
 */
export async function deleteAccount(store: AccountStore, userId: string, opts: { accessToken?: string; now?: () => string; log?: (...a: unknown[]) => void } = {}): Promise<DeleteOutcome> {
  const log = opts.log ?? ((...a: unknown[]) => console.error(...a));
  const now = opts.now ?? (() => new Date().toISOString());

  // 1. What has to be cleaned outside Supabase auth.
  let snaptradeUserId: string | null;
  try {
    snaptradeUserId = await store.snaptradeUserId(userId);
  } catch (err) {
    log("[account delete] lookup", err instanceof Error ? err.message : "unknown");
    return { ok: false, notFound: false, stage: "lookup", code: "lookup_failed" };
  }

  // 2. Record the cleanups before anything is deleted.
  const stamp = now();
  const base = { user_id: userId, status: "pending", attempts: 0, next_attempt_at: stamp };
  const tasks = [...(snaptradeUserId ? [{ ...base, task: "snaptrade_user", payload: { snaptrade_user_id: snaptradeUserId } }] : []), { ...base, task: "engine_risk", payload: {} }];
  const queueError = await store.queueTasks(tasks);
  if (queueError) {
    log("[account delete] queue", codeOf(queueError));
    return { ok: false, notFound: false, stage: "queue", code: codeOf(queueError) };
  }

  // 3. Invites this user claimed keep no email once the account is gone.
  const inviteError = await store.clearInviteEmails(userId);
  if (inviteError && !isMissingTable(inviteError)) {
    log("[account delete] admin_invites", codeOf(inviteError));
    await store.cancelTasks(userId);
    return { ok: false, notFound: false, stage: "invites", code: codeOf(inviteError) };
  }

  // 4. The auth user, last; everything with a cascade goes with it.
  if (opts.accessToken && store.signOut) await store.signOut(opts.accessToken);
  const deleted = await store.deleteAuthUser(userId);
  if (deleted.error) {
    // The account still exists (or never did): its cleanups must not run.
    await store.cancelTasks(userId);
    if (deleted.notFound) return { ok: false, notFound: true };
    log("[account delete] auth user", codeOf(deleted.error));
    return { ok: false, notFound: false, stage: "auth", code: codeOf(deleted.error) };
  }

  // 5. No cascade: Falcon AI usage rows and the profile photo. Best effort.
  const usageError = await store.deleteUsage(userId);
  if (usageError && !isMissingTable(usageError)) log("[account delete] desk_usage left for manual cleanup", userId, codeOf(usageError));
  const avatarError = await store.removeAvatars(userId);
  if (avatarError && !/not found|does not exist/i.test(avatarError.message ?? "")) log("[account delete] avatar left for manual cleanup", userId, codeOf(avatarError));

  return { ok: true, cleanup: { snaptrade: snaptradeUserId ? "queued" : "none", engine: "queued" } };
}

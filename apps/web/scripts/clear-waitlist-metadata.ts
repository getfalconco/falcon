/**
 * One-off: removes the retired waitlist keys from every auth user
 * (user_metadata.waitlist, user_metadata.approved, app_metadata.approved).
 * Nothing reads them since the waitlist was removed on 2026-12-13.
 *
 *   pnpm --filter web users:clear-waitlist-metadata            # dry run: counts only
 *   pnpm --filter web users:clear-waitlist-metadata -- --apply # writes
 *
 * The dry run only reads. Both modes print counts, never emails or ids.
 * Writes go through the Supabase admin API (PUT /auth/v1/admin/users/:id);
 * a key sent as null is deleted and every other metadata key is kept.
 * Running it again after --apply finds nothing to change.
 *
 * Needs Node 22.18 or newer (runs this TypeScript file directly) and
 * NEXT_PUBLIC_SUPABASE_URL plus SUPABASE_SERVICE_ROLE_KEY in apps/web/.env.local.
 */

type Meta = Record<string, unknown> | null | undefined;
type AuthUser = { id: string; user_metadata?: Meta; app_metadata?: Meta };

const USER_KEYS = ["waitlist", "approved"] as const;
const APP_KEYS = ["approved"] as const;
const PER_PAGE = 1000;

const has = (meta: Meta, key: string) => Boolean(meta && Object.prototype.hasOwnProperty.call(meta, key));

/** The update that strips the retired keys from one user, or null when it has none. */
function cleanupFor(user: AuthUser): { user_metadata?: Record<string, null>; app_metadata?: Record<string, null> } | null {
  const userKeys = USER_KEYS.filter((k) => has(user.user_metadata, k));
  const appKeys = APP_KEYS.filter((k) => has(user.app_metadata, k));
  if (!userKeys.length && !appKeys.length) return null;
  return {
    ...(userKeys.length ? { user_metadata: Object.fromEntries(userKeys.map((k) => [k, null])) } : {}),
    ...(appKeys.length ? { app_metadata: Object.fromEntries(appKeys.map((k) => [k, null])) } : {}),
  };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!base || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (apps/web/.env.local)");
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

  const users: AuthUser[] = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`${base}/auth/v1/admin/users?page=${page}&per_page=${PER_PAGE}`, { headers });
    if (!res.ok) throw new Error(`listing users failed: HTTP ${res.status}`);
    const batch = ((await res.json()) as { users?: AuthUser[] }).users ?? [];
    users.push(...batch);
    if (batch.length < PER_PAGE) break;
  }

  const counts = {
    users: users.length,
    "user_metadata.waitlist": users.filter((u) => has(u.user_metadata, "waitlist")).length,
    "user_metadata.approved": users.filter((u) => has(u.user_metadata, "approved")).length,
    "app_metadata.approved": users.filter((u) => has(u.app_metadata, "approved")).length,
    "users to update": 0,
  };
  const todo = users.map((u) => ({ id: u.id, update: cleanupFor(u) })).filter((t) => t.update !== null);
  counts["users to update"] = todo.length;
  console.log(apply ? "apply" : "dry run (nothing written; pass --apply to write)");
  for (const [label, n] of Object.entries(counts)) console.log(`  ${label}: ${n}`);
  if (!apply || !todo.length) return;

  let updated = 0;
  const failed: number[] = [];
  for (const t of todo) {
    const res = await fetch(`${base}/auth/v1/admin/users/${t.id}`, { method: "PUT", headers, body: JSON.stringify(t.update) });
    if (res.ok) updated++;
    else failed.push(res.status);
  }
  console.log(`  updated: ${updated}`);
  if (failed.length) {
    console.log(`  failed: ${failed.length} (HTTP ${[...new Set(failed)].join(", ")})`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "failed");
  process.exit(1);
});

/**
 * The website's door to the Analyst Office (README.md in this folder). The
 * library lives in packages/engine/src/office (shared with the engine
 * worker) and runs on one small pg pool from DATABASE_URL, as the service
 * role's owner, so it bypasses RLS: every call below that serves a member
 * takes the member's verified id from the route, never from the request
 * body. Server only.
 */

import pg from "pg";
import { isAdminEmail } from "../admin/session";
import { memberPlan, officeConfig, type Db, type MemberPlan, type OfficeConfig, type Viewer } from "../../../../packages/engine/src/office/index.ts";

export * from "../../../../packages/engine/src/office/index.ts";

let pool: pg.Pool | null = null;

/** The office's database, or null when DATABASE_URL is not set (the caller answers 503). */
export function officeDb(): Db | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 5_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

/** The switches, caps and limits from this server's environment. */
export function officeSettings(): OfficeConfig {
  return officeConfig(process.env);
}

/** A signed-in member's plan for the daily job limit: admins by ADMIN_EMAILS; no billing yet, so the rest are early access. */
export function planOf(user: { email?: string | null }): MemberPlan {
  return memberPlan({ admin: isAdminEmail(user.email) });
}

/** The viewer a member's request reads as (never `system`). */
export function memberViewer(userId: string): Viewer {
  return { userId };
}

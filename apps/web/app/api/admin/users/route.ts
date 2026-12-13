import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { UsersDbError, listUsers } from "@/lib/admin/users/server";
import { parseUsersQuery } from "@/lib/admin/users/shape";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The admin's Database > Users table (app/admin/(panel)/users):
 *
 *   GET /api/admin/users?q=&order=desc|asc&limit=25|50|100&offset=
 *   -> 200 UsersResponse (lib/admin/users/shape.ts): one page of users
 *      matching q in the email or full name, by sign-up date
 *   -> 401 when not signed in as an admin, 502 when the database failed
 *
 * Admin only: middleware.ts serves /api/admin/* to a signed-in admin on the
 * admin host (and localhost under `next dev`); the session is checked here
 * again. Never cached. Errors are logged by Postgres code only.
 */
export async function GET(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    return NextResponse.json(await listUsers(parseUsersQuery(new URL(request.url).searchParams)), { headers: NO_STORE });
  } catch (err) {
    console.error("[api/admin/users]", err instanceof UsersDbError ? err.code : "unknown");
    return NextResponse.json({ error: "Could not load users" }, { status: 502, headers: NO_STORE });
  }
}

import { NextResponse } from "next/server";
import { getAdminSession } from "./server";
import type { AdminSession } from "./session";

/**
 * For the admin-only data routes (the admin's Database tables): the signed-in
 * admin, or the 401 to send. middleware.ts already answers 404 for these on
 * every host but the admin's and 401 there without a session; this is the
 * same check again in the route.
 */
export async function requireAdmin(): Promise<{ ok: true; session: AdminSession } | { ok: false; response: NextResponse }> {
  const session = await getAdminSession();
  if (session) return { ok: true, session };
  return { ok: false, response: NextResponse.json({ error: "Not signed in." }, { status: 401, headers: { "Cache-Control": "no-store" } }) };
}

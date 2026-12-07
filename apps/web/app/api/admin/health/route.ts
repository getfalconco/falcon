import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { loadHealth } from "@/lib/admin/health/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The admin's System Health page (app/admin/(panel)/health):
 *
 *   GET /api/admin/health
 *   -> 200 HealthResponse (lib/admin/health/server.ts): the data sources with
 *      their latest data and level (thresholds in lib/admin/health/rules.ts),
 *      the scheduled jobs (last run, duration, result, next run), the errors
 *      of the last 24 hours, and the count of red items
 *   -> 401 when not signed in as an admin
 *
 * Admin only: middleware.ts serves /api/admin/* on the admin host to a
 * signed-in admin (404 elsewhere but localhost under `next dev`); the
 * session is checked here again. The answer is kept 60 seconds on the
 * server (GitHub's part 5 minutes), never in a browser or CDN cache.
 */
export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    return NextResponse.json(await loadHealth(), { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);
    console.error("[api/admin/health]", message);
    return NextResponse.json({ error: "Could not build the health report" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

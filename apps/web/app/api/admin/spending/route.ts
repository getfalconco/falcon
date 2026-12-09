import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { loadSpending } from "@/lib/admin/spending/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The admin's Spending page (app/admin/(panel)/spending):
 *
 *   GET /api/admin/spending
 *   -> 200 SpendingResponse (lib/admin/spending/aggregate.ts): recorded
 *      Anthropic and Databento dollars per cost line and New York day (last
 *      400 days), the last 24 hours and the 24 before them, read errors
 *   -> 401 when not signed in as an admin
 *
 * Admin only: middleware.ts serves /api/admin/* on the admin host to a
 * signed-in admin (404 elsewhere but localhost under `next dev`); the
 * session is checked here again. Kept 60 seconds on the server, never in a
 * browser or CDN cache.
 */
export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    return NextResponse.json(await loadSpending(), { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);
    console.error("[api/admin/spending]", message);
    return NextResponse.json({ error: "Could not build the spending report" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

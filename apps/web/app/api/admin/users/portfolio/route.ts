import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { AuditMissing, UsersDbError, viewPortfolio } from "@/lib/admin/users/server";
import { AUDIT_MISSING, AUDIT_MISSING_TEXT, isUuid } from "@/lib/admin/users/shape";
import { StoreError } from "@/lib/portfolio-store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * "View portfolio" on the admin's Users page:
 *
 *   POST /api/admin/users/portfolio { userId }
 *   -> 200 HoldingsResponse (lib/admin/users/shape.ts): the user's stored
 *      holdings at live prices (stored shares x the app's quote source; never
 *      SnapTrade), totals per currency
 *   -> 503 { code: "audit_table_missing" } while public.admin_portfolio_views
 *      is missing: logging every view is mandatory, so nothing is shown
 *   -> 400 bad id, 404 no such user, 401 not an admin, 502 database failed
 *
 * The audit row (this admin, this user, now) is written in this request
 * BEFORE the holdings are read; when that insert fails nothing is read or
 * returned (lib/admin/users/server.ts viewPortfolio). POST because every call
 * writes. Never cached. Holdings never reach a log line: errors are logged by
 * code only, and nothing here goes to Discord, Sentry or any other service.
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  let userId: unknown = null;
  try {
    userId = ((await request.json()) as { userId?: unknown } | null)?.userId;
  } catch {
    // Handled below.
  }
  if (!isUuid(userId)) return NextResponse.json({ error: "Send a user id." }, { status: 400, headers: NO_STORE });
  try {
    const holdings = await viewPortfolio(admin.session.email, userId);
    if (!holdings) return NextResponse.json({ error: "No such user." }, { status: 404, headers: NO_STORE });
    return NextResponse.json(holdings, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AuditMissing) {
      return NextResponse.json({ error: `${AUDIT_MISSING_TEXT}. Holdings are not shown until every view can be logged.`, code: AUDIT_MISSING }, { status: 503, headers: NO_STORE });
    }
    console.error("[api/admin/users/portfolio]", err instanceof UsersDbError || err instanceof StoreError ? err.code : "unknown");
    return NextResponse.json({ error: "Could not load this portfolio" }, { status: 502, headers: NO_STORE });
  }
}

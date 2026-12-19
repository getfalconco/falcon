import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { scrub } from "@/lib/admin/duo/server";
import { duoConfigHistory, saveDuoConfig } from "@/lib/admin/duo/shared";
import { officeDb } from "@/lib/office/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * POST /api/admin/duo/revert { version, baseVersion }: saves that history
 * entry's settings as a new version, note "Revert to vN".
 * -> 200 { version, config, problems } | 404 no such version | 409 { error, version } | 422 { problems }
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const db = officeDb();
  if (!db) return NextResponse.json({ error: "No database: DATABASE_URL is not set on this server." }, { status: 503, headers: NO_STORE });
  let body: { version?: unknown; baseVersion?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400, headers: NO_STORE });
  }
  if (!Number.isInteger(body.version) || !Number.isInteger(body.baseVersion)) return NextResponse.json({ error: "Send { version, baseVersion }." }, { status: 400, headers: NO_STORE });
  try {
    const entry = (await duoConfigHistory(db, 200)).find((h) => h.version === body.version);
    if (!entry) return NextResponse.json({ error: `Version ${body.version} is not in the history.` }, { status: 404, headers: NO_STORE });
    const r = await saveDuoConfig(db, entry.value, { baseVersion: body.baseVersion as number, by: admin.session.email, note: `Revert to v${entry.version}` });
    if (r.ok) return NextResponse.json({ version: r.version, config: r.config, problems: r.problems }, { headers: NO_STORE });
    if (r.conflict !== undefined) return NextResponse.json({ error: `Someone else saved version ${r.conflict} since you opened this page.`, version: r.conflict }, { status: 409, headers: NO_STORE });
    return NextResponse.json({ error: "That version no longer passes the checks.", problems: r.problems }, { status: 422, headers: NO_STORE });
  } catch (err) {
    console.error("[api/admin/duo/revert]", scrub(err instanceof Error ? err.message : String(err)));
    return NextResponse.json({ error: "Could not revert the settings" }, { status: 502, headers: NO_STORE });
  }
}

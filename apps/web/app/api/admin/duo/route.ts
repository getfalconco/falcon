import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { loadDuoStatus, scrub } from "@/lib/admin/duo/server";
import {
  DEFAULT_DUO_CONFIG,
  DUO_DOC_KINDS,
  DUO_EFFORTS,
  DUO_MODELS,
  DUO_PLACEHOLDERS,
  duoConfigHistory,
  duoMasterOn,
  loadDuoConfig,
  saveDuoConfig,
  type DuoAdminResponse,
  type DuoStatus,
} from "@/lib/admin/duo/shared";
import { officeDb, officeSettings } from "@/lib/office/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * The admin's Falcon Duo page (app/admin/(panel)/duo): the Twin's editable
 * settings (packages/engine/src/office/duo-config.ts, table office_config).
 *
 *   GET /api/admin/duo
 *   -> 200 DuoAdminResponse (lib/admin/duo/shared.ts): the stored settings
 *      merged over the defaults, the version and who saved it, the last 50
 *      versions, the env switches, and live numbers (books, jobs, rounds,
 *      spend, trades; no member ids)
 *   -> 503 without DATABASE_URL (under `next dev` the body still carries the
 *      defaults as `preview`, so the page renders read only)
 *
 *   PUT /api/admin/duo { config, baseVersion, note }
 *   -> 200 { version, config, problems } | 409 { error, version } when
 *      someone saved since baseVersion | 422 { problems } when a field is
 *      out of bounds
 *
 * Admin only (middleware.ts, and requireAdmin here again).
 */
export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const env = officeSettings();
  const base = {
    defaults: DEFAULT_DUO_CONFIG,
    envTwinOn: env.twinOn,
    envSchedulesOn: env.schedulesOn,
    placeholders: DUO_PLACEHOLDERS,
    models: DUO_MODELS,
    efforts: DUO_EFFORTS,
    docKinds: DUO_DOC_KINDS,
  };
  const db = officeDb();
  if (!db) {
    const preview: DuoAdminResponse | undefined =
      process.env.NODE_ENV === "development"
        ? {
            ...base,
            config: DEFAULT_DUO_CONFIG,
            version: 0,
            updatedAt: null,
            updatedBy: null,
            problems: [],
            history: [],
            effectiveOn: duoMasterOn(DEFAULT_DUO_CONFIG, env.twinOn),
            status: { books: null, jobs7d: null, jobsLive: null, spend: null, runs: null, trades: null, errors: [{ section: "database", message: "DATABASE_URL is not set" }] },
            preview: true,
          }
        : undefined;
    return NextResponse.json({ error: "No database: DATABASE_URL is not set on this server.", preview }, { status: 503, headers: NO_STORE });
  }
  try {
    const [stored, history, status] = await Promise.all([
      loadDuoConfig(db, { fresh: true }),
      duoConfigHistory(db, 50).catch(() => []),
      loadDuoStatus(db).catch((err): DuoStatus => ({ books: null, jobs7d: null, jobsLive: null, spend: null, runs: null, trades: null, errors: [{ section: "status", message: scrub(String(err)) }] })),
    ]);
    const body: DuoAdminResponse = {
      ...base,
      config: stored.config,
      version: stored.version,
      updatedAt: stored.updatedAt,
      updatedBy: stored.updatedBy,
      problems: stored.problems,
      history,
      effectiveOn: duoMasterOn(stored.config, env.twinOn),
      status,
    };
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    console.error("[api/admin/duo]", scrub(err instanceof Error ? err.message : String(err)));
    return NextResponse.json({ error: "Could not read the Falcon Duo settings" }, { status: 502, headers: NO_STORE });
  }
}

export async function PUT(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const db = officeDb();
  if (!db) return NextResponse.json({ error: "No database: DATABASE_URL is not set on this server." }, { status: 503, headers: NO_STORE });
  let body: { config?: unknown; baseVersion?: unknown; note?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400, headers: NO_STORE });
  }
  if (!body.config || typeof body.config !== "object" || !Number.isInteger(body.baseVersion)) {
    return NextResponse.json({ error: "Send { config, baseVersion, note }." }, { status: 400, headers: NO_STORE });
  }
  try {
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;
    const r = await saveDuoConfig(db, body.config, { baseVersion: body.baseVersion as number, by: admin.session.email, note });
    if (r.ok) return NextResponse.json({ version: r.version, config: r.config, problems: r.problems }, { headers: NO_STORE });
    if (r.conflict !== undefined) {
      return NextResponse.json({ error: `Someone else saved version ${r.conflict} since you opened this page.`, version: r.conflict }, { status: 409, headers: NO_STORE });
    }
    return NextResponse.json({ error: "Some fields are not valid.", problems: r.problems }, { status: 422, headers: NO_STORE });
  } catch (err) {
    const message = scrub(err instanceof Error ? err.message : String(err));
    console.error("[api/admin/duo] save", message);
    const missing = (err as { code?: string }).code === "42P01";
    return NextResponse.json({ error: missing ? "The office_config table is missing: apply migration 20261230_office_config.sql." : "Could not save the settings" }, { status: 502, headers: NO_STORE });
  }
}

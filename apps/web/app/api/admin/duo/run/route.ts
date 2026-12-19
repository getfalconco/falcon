import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { scrub } from "@/lib/admin/duo/server";
import { duoMasterOn, loadDuoConfig } from "@/lib/admin/duo/shared";
import { enqueueJob, estimateTwinBuildUsd, nyDay, officeDb, officeSettings } from "@/lib/office/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/duo/run { userId, mode: "build" | "review" | "event" }:
 * queues one `twin` job for that member now (source "user", priority 1,
 * layer "user", its own dedupe key so it never folds into the day's
 * scheduled job). The book must be on (started, not paused, not archived).
 * The handler decides build or decision from the book itself: a book not
 * built gets the build whatever the mode, and a book that already had its
 * round today ends without a model call. The job runs when a runner picks
 * it up (the worker, the scheduled drain, or the admin CLI).
 * -> 200 { outcome, jobId, reason } | 404 no live book | 409 Duo is off
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const db = officeDb();
  if (!db) return NextResponse.json({ error: "No database: DATABASE_URL is not set on this server." }, { status: 503, headers: NO_STORE });
  let body: { userId?: unknown; mode?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400, headers: NO_STORE });
  }
  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  const mode = body.mode === "build" || body.mode === "review" || body.mode === "event" ? body.mode : null;
  if (!UUID.test(userId) || !mode) return NextResponse.json({ error: "Send { userId: a member's uuid, mode: build, review or event }." }, { status: 400, headers: NO_STORE });
  try {
    const env = officeSettings();
    const { config: duo } = await loadDuoConfig(db, { fresh: true });
    const on = duoMasterOn(duo, env.twinOn);
    if (!on) return NextResponse.json({ error: "Falcon Duo is off (master switch or OFFICE_TWIN), so the queue would refuse the job." }, { status: 409, headers: NO_STORE });
    const book = await db.query<{ status: string; enabled: boolean; built: boolean }>(
      `select status, enabled_at is not null as enabled, built_at is not null as built from public.twin_books where user_id = $1 and status <> 'archived' limit 1`,
      [userId],
    );
    const b = book.rows[0];
    if (!b) return NextResponse.json({ error: "That member has no Falcon Duo book." }, { status: 404, headers: NO_STORE });
    if (!b.enabled || b.status !== "active") return NextResponse.json({ error: `That member's Duo is ${b.enabled ? b.status : "not started"}; no round would run.` }, { status: 409, headers: NO_STORE });
    const nowMs = Date.now();
    const day = nyDay(nowMs);
    const build = mode === "build" || !b.built;
    const e = await enqueueJob(
      db,
      {
        queue: "twin",
        source: "user",
        layer: "user",
        userId,
        tickers: [],
        eventRef: build ? "twin:build" : mode === "review" ? "twin:weekly" : "twin:admin",
        day,
        dedupeKey: `twin:admin:${userId}:${nowMs}`,
        payload: { mode: build ? "build" : mode, admin: true },
      },
      { config: { ...env, twinOn: on }, nowMs, ...(build ? { estimateUsd: estimateTwinBuildUsd() } : {}) },
    );
    return NextResponse.json(
      { outcome: e.outcome, jobId: e.job?.id ?? null, reason: e.outcome === "refused" ? e.reason : null, built: b.built, ranAs: build ? "build" : mode },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = scrub(err instanceof Error ? err.message : String(err));
    console.error("[api/admin/duo/run]", message);
    return NextResponse.json({ error: `Could not queue the round: ${message}` }, { status: 502, headers: NO_STORE });
  }
}

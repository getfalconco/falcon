import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/api";
import { officeDb, officeSettings, readDoc } from "@/lib/office/server";
import { drainQueues, driveJob, installMorningSource } from "@/lib/office/notes-server";
import { enqueueStoryAlert } from "../../../../../../../packages/engine/src/office/handlers/alert.ts";
import { enqueueMorningNote } from "../../../../../../../packages/engine/src/office/handlers/morning.ts";
import { enqueueThesisChecks } from "../../../../../../../packages/engine/src/office/handlers/thesis.ts";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The admin's triggers for the member-facing office work while
 * OFFICE_SCHEDULES is off and no worker runs (apps/web/lib/office/README.md):
 *
 *   POST /api/admin/office/notes { action: "morning", userId, now? }  one member's morning note (now: post at once)
 *        { action: "alert", storyId }                                 one high impact story's alert, its members' matches
 *        { action: "thesis", docId }                                  thesis checks for a cleared shared document
 *        { action: "drain" }                                          runs queued thesis, alert and morning jobs
 *   -> 200 { job state, steps, cost } ; 400 ; 401 not an admin ; 503
 *
 * Each runs inside this request (about 50 s at most); the same work from a
 * terminal: apps/web/scripts/office-notes.ts. Admin only (middleware.ts and
 * the session check here). The answer carries no member data.
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const db = officeDb();
  if (!db) return NextResponse.json({ error: "DATABASE_URL is not set." }, { status: 503, headers: NO_STORE });
  installMorningSource(db);
  const config = officeSettings();
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    if (body.action === "morning") {
      const userId = typeof body.userId === "string" && /^[0-9a-f-]{36}$/i.test(body.userId) ? body.userId : null;
      if (!userId) return NextResponse.json({ error: "Send userId." }, { status: 400, headers: NO_STORE });
      const e = await enqueueMorningNote(db, userId, config, { source: "user", deliverNow: body.now === true });
      if (e.outcome === "refused") return NextResponse.json({ outcome: "refused", reason: e.reason }, { headers: NO_STORE });
      const r = await driveJob(db, e.job.id, 50_000);
      return NextResponse.json({ outcome: e.outcome, state: r.job?.state, error: r.job?.error ?? null, steps: r.outcomes, costUsd: r.job?.costUsd ?? 0, docId: r.job?.resultDocId ?? null }, { headers: NO_STORE });
    }
    if (body.action === "alert") {
      const storyId = typeof body.storyId === "string" ? body.storyId.slice(0, 80) : "";
      if (!storyId) return NextResponse.json({ error: "Send storyId." }, { status: 400, headers: NO_STORE });
      const e = await enqueueStoryAlert(db, storyId, config);
      if (e.outcome === "skipped" || e.outcome === "refused") return NextResponse.json({ outcome: e.outcome, reason: e.reason }, { headers: NO_STORE });
      const r = await driveJob(db, e.job.id, 50_000);
      return NextResponse.json({ outcome: e.outcome, state: r.job?.state, error: r.job?.error ?? null, members: r.children.length, delivered: r.children.filter((c) => c.resultDocId).length, costUsd: [r.job, ...r.children].reduce((s, j) => s + (j?.costUsd ?? 0), 0) }, { headers: NO_STORE });
    }
    if (body.action === "thesis") {
      const docId = typeof body.docId === "string" ? body.docId.slice(0, 80) : "";
      const d = docId ? await readDoc(db, docId, { userId: null, system: true }, 0) : null;
      if (!d) return NextResponse.json({ error: "No such document." }, { status: 400, headers: NO_STORE });
      const q = await enqueueThesisChecks(db, d.doc, config);
      return NextResponse.json({ ...q, ...(await drainQueues(db, ["thesis", "alert"], 45_000)) }, { headers: NO_STORE });
    }
    if (body.action === "drain") return NextResponse.json(await drainQueues(db, ["thesis", "alert", "morning"], 50_000), { headers: NO_STORE });
    return NextResponse.json({ error: "Unknown action." }, { status: 400, headers: NO_STORE });
  } catch (err) {
    console.error("[api/admin/office/notes]", err instanceof Error ? err.message.slice(0, 200) : "failed");
    return NextResponse.json({ error: "The office could not run that." }, { status: 503, headers: NO_STORE });
  }
}

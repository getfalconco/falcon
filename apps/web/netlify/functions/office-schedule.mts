/**
 * Netlify scheduled function, every 10 minutes: the Analyst Office's
 * scheduled work (apps/web/lib/office/README.md, "Triggers").
 *
 * While OFFICE_SCHEDULES is off (the default) it returns at once, before
 * loading anything: no database connection, no model call. When it is on:
 *
 *   1. queues today's morning note for every member whose chosen time is
 *      within the next 30 minutes (or passed less than 3 hours ago), once a
 *      member a day (the queue dedupes);
 *   2. with Falcon Duo on (OFFICE_TWIN, or the master switch in Duo's
 *      settings, office_config), queues the Twin's scheduled rounds: a build
 *      for every book Falcon has not built yet (session days from 10:00 New
 *      York) and the weekly review (Wednesday from 11:00), once a member a
 *      day (handlers/triggers.ts enqueueTwinSchedule; times and switches
 *      from Duo's settings);
 *   3. drains the member-facing queues (thesis, alert, morning, and twin
 *      while Duo is on) for about 22 seconds, one step at a time,
 *      most urgent first: alert jobs the news classifier queued
 *      (news-classify.yml), thesis checks, the notes from step 1. A build
 *      round's Opus call can outlast a scheduled run; such a step is retried
 *      by the queue, and the Railway worker (once deployed) or the admin
 *      CLI runs it whole.
 *
 * Netlify bills wall time and a scheduled run stops at 30 seconds, so the
 * drain only runs steps back to back and never sleeps; whatever is left
 * waits for the next run (or the Railway worker, once it exists). Every step
 * goes through the same caps as the rest of the office (office_job_enqueue).
 * Scheduled functions run only on the published production deploy.
 */

const DRAIN_MS = 22_000;

const on = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";

export default async function handler(): Promise<Response> {
  if (!on(process.env.OFFICE_SCHEDULES)) return Response.json({ skipped: "OFFICE_SCHEDULES is off" });
  if (!process.env.DATABASE_URL) return Response.json({ skipped: "missing DATABASE_URL" });
  const started = Date.now();
  const [{ officeDb, officeSettings }, { drainQueues, installMorningSource }, { enqueueDueMorningNotes, enqueueTwinSchedule }, { duoMasterOn, loadDuoConfig }, { logSystemError }] = await Promise.all([
    import("../../lib/office/server.ts"),
    import("../../lib/office/notes-server.ts"),
    import("../../../../packages/engine/src/office/handlers/triggers.ts"),
    import("../../../../packages/engine/src/office/duo-config.ts"),
    import("../../lib/system-errors.ts"),
  ]);
  const db = officeDb();
  if (!db) return Response.json({ skipped: "missing DATABASE_URL" });
  const config = officeSettings();
  try {
    installMorningSource(db);
    const morning = await enqueueDueMorningNotes(db, config, started);
    const duo = (await loadDuoConfig(db)).config;
    const twinOn = duoMasterOn(duo, config.twinOn);
    const twin = twinOn ? await enqueueTwinSchedule(db, config, started, duo) : null;
    const queues = twinOn ? (["alert", "thesis", "morning", "twin"] as const) : (["alert", "thesis", "morning"] as const);
    const drained = await drainQueues(db, [...queues], Math.max(5_000, DRAIN_MS - (Date.now() - started)));
    const out = { morning, twin, steps: drained.steps, outcomes: drained.outcomes, ms: Date.now() - started };
    console.log(`[office-schedule] ${JSON.stringify(out)}`);
    return Response.json(out);
  } catch (err) {
    console.error(`[office-schedule] failed: ${err instanceof Error ? err.message.slice(0, 200) : "unknown"}`);
    await logSystemError("office-schedule", err, { route: "netlify:office-schedule" });
    return Response.json({ error: "office schedule failed" });
  }
}

export const config = {
  schedule: "*/10 * * * *",
};

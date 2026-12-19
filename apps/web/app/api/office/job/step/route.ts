import { guard, json, preflight } from "@/lib/strategy/guard";
import { getJob, officeDb } from "@/lib/office/server";
import { accessTo, driveOneStep, followUpsOf, isAdminMember, runnerView } from "@/lib/office/runner";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
/** Netlify's synchronous function limit (60 s, fixed); a step gets 45 s of it (lib/office/runner.ts STEP_MS). */
export const maxDuration = 60;

/**
 * The interim runner (lib/office/runner.ts): runs the next step of an
 * Analyst Office job, or of the follow-up it set off once it is finished.
 * The chat's job card posts this while `pending` is true and shows `job`
 * (and `followUps`).
 *
 *   POST /api/office/job/step { jobId }
 *     -> 200 { job: JobView, followUps: JobView[], pending, retryInMs, outcome: "stepped" | "busy" | "waiting" | "idle" }
 *     -> 400 bad id, 401 not signed in, 404 missing or not the member's, 429, 503
 *
 * Idempotent and safe under concurrent calls: the step is claimed with a
 * lease in the database, so a second request while one runs answers "busy".
 */
export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "office-job-step",
    [
      ["min", 40, 60_000, true],
      ["hour", 600, 3_600_000, true],
    ],
    2_000,
  );
  if (!g.ok) return g.response;
  if (!g.userId) return json({ error: "Sign in to use this." }, 401, g.origin);
  const id = typeof g.body.jobId === "string" ? g.body.jobId : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Bad job id." }, 400, g.origin);
  const db = officeDb();
  if (!db) return json({ error: "The office is not configured on this server." }, 503, g.origin);
  try {
    const job = await getJob(db, id);
    if (!job) return json({ error: "This job was not found." }, 404, g.origin);
    const access = accessTo(job, g.userId, await isAdminMember(db, g.userId));
    if (!access.read) return json({ error: "This job was not found." }, 404, g.origin);
    if (!access.drive) {
      // A shared job someone else is driving: the card reads it instead.
      return json(runnerView(job, await followUpsOf(db, job.id), "busy"), 200, g.origin);
    }
    return json(await driveOneStep(db, job), 200, g.origin);
  } catch (err) {
    console.error("[api/office/job/step]", err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200) : "failed");
    return json({ error: "The office is unavailable right now." }, 503, g.origin);
  }
}

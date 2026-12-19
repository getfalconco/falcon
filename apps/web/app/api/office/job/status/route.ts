import { json, originAllowed, requireMember } from "@/lib/strategy/guard";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { getJob, officeDb } from "@/lib/office/server";
import { accessTo, followUpsOf, isAdminMember, runnerView } from "@/lib/office/runner";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * An Analyst Office job as the chat's card shows it, with its follow-ups.
 *
 *   GET /api/office/job/status?id=<uuid>
 *     -> 200 { job: JobView, followUps: JobView[], pending, retryInMs, outcome: "idle" }
 *     -> 400 bad id, 401 not signed in, 404 missing or not visible, 429, 503
 *
 * The member's own jobs, and any shared job's card (no owner, question or
 * cost in it); admins every job. Reading never runs a step.
 */
export async function GET(request: Request) {
  const o = originAllowed(request);
  if (!o.ok) return json({ error: "This origin is not allowed." }, 403);
  const limit = rateLimit(`office-job-status:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return json({ error: "Too many requests in a short time. Try again in a minute." }, 429, o.origin, { "Retry-After": String(limit.retryAfter) });
  const member = await requireMember(request);
  if (!member.ok) return json({ error: member.error }, member.status, o.origin);
  if (!member.userId) return json({ error: "Sign in to use this." }, 401, o.origin);
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Bad job id." }, 400, o.origin);
  const db = officeDb();
  if (!db) return json({ error: "The office is not configured on this server." }, 503, o.origin);
  try {
    const job = await getJob(db, id);
    if (!job || !accessTo(job, member.userId, await isAdminMember(db, member.userId)).read) return json({ error: "This job was not found." }, 404, o.origin);
    return json(runnerView(job, await followUpsOf(db, job.id), "idle"), 200, o.origin);
  } catch (err) {
    console.error("[api/office/job/status]", err instanceof Error ? err.message.slice(0, 200) : "failed");
    return json({ error: "The office is unavailable right now." }, 503, o.origin);
  }
}

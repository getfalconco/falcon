"use client";

import { authHeaders } from "@/lib/workspace/api-auth";
import { OFFICE_JOB_STEP_URL, cleanJobView, officeDocUrl, officeJobStatusUrl } from "@/lib/office/job-card";
import type { JobView } from "../../../../../../packages/engine/src/office/types.ts";

/**
 * The chat's calls to the Analyst Office (lib/office/job-card.ts names the
 * routes): read a job, run its next step (the interim runner: the card the
 * member is looking at drives the job one step per request), and read a
 * document with its chain. The job routes (app/api/office/job/step and
 * status, lib/office/runner.ts) answer { job, followUps, pending, retryInMs,
 * outcome }. A job read is null when the request failed (try again later)
 * and { missing } when it cannot be read here (no such job, not signed in,
 * no route), so the card stops asking.
 */

export type JobRead =
  | { job: JobView; followUps: JobView[]; pending: boolean; retryInMs: number | null; outcome: "stepped" | "busy" | "waiting" | "idle" }
  | { missing: true }
  | null;

async function getJson(url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown } | null> {
  try {
    const res = await fetch(url, { ...init, headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(await authHeaders()), ...(init.headers ?? {}) } });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return null;
  }
}

function jobOf(r: { status: number; body: unknown } | null): JobRead {
  if (!r) return null;
  if ([400, 401, 403, 404, 405].includes(r.status)) return { missing: true };
  if (r.status !== 200) return null;
  const b = r.body as { job?: unknown; followUps?: unknown; pending?: unknown; retryInMs?: unknown; outcome?: unknown } | null;
  const view = cleanJobView(b?.job);
  if (!view) return null;
  const followUps = Array.isArray(b?.followUps) ? b.followUps.map(cleanJobView).filter((j): j is JobView => !!j).slice(0, 6) : [];
  const retry = Number(b?.retryInMs);
  const outcome = b?.outcome === "stepped" || b?.outcome === "busy" || b?.outcome === "waiting" ? b.outcome : "idle";
  return { job: view, followUps, pending: typeof b?.pending === "boolean" ? b.pending : !["done", "failed", "no_credit", "refused"].includes(view.state), retryInMs: Number.isFinite(retry) && retry > 0 ? Math.min(retry, 300_000) : null, outcome };
}

/** The job as it stands. */
export async function readJob(id: string, signal?: AbortSignal): Promise<JobRead> {
  return jobOf(await getJson(officeJobStatusUrl(id), { signal }));
}

/** Runs the job's next step (it may take up to a minute) and returns the job after it. */
export async function stepJob(id: string, signal?: AbortSignal): Promise<JobRead> {
  return jobOf(await getJson(OFFICE_JOB_STEP_URL, { method: "POST", body: JSON.stringify({ jobId: id }), signal }));
}

export type DocFigure = { id: string; label: string; value: string; source: string; asOf: string };
export type DocLink = { id: string; kind: string; title: string; summary: string; day: string; depth: number };
export type DocRead = {
  doc: { id: string; kind: string; tickers: string[]; title: string; summary: string; figures: DocFigure[]; day: string; knownAt: string; own: boolean; superseded: boolean; label?: string };
  chain: DocLink[];
  hidden: number;
};

/** A document and its input chain ("How I found this"); null when it cannot be read. */
export async function readOfficeDoc(id: string, signal?: AbortSignal): Promise<DocRead | { error: string } | null> {
  const r = await getJson(officeDocUrl(id), { signal });
  if (!r) return null;
  const b = r.body as Partial<DocRead> & { error?: string };
  if (r.status !== 200) return { error: typeof b?.error === "string" ? b.error : "This document is not available." };
  if (!b?.doc || !Array.isArray(b.chain)) return null;
  return { doc: { ...b.doc, figures: Array.isArray(b.doc.figures) ? b.doc.figures : [] }, chain: b.chain, hidden: Number(b.hidden) || 0 };
}

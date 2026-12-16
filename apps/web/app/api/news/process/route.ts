import { NextResponse } from "next/server";
import type pg from "pg";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";
import { createNewsPool } from "@/lib/news/store";
import { guard, json, preflight, type MemberCheck } from "@/lib/strategy/guard";
import { requireAdmin } from "@/lib/admin/api";
import { getAdminSession } from "@/lib/admin/server";
import { openProcessStore, type ProcessStore } from "@/lib/news/process/store";
import { dispatcher, readProcessing, readStatuses, startProcessing } from "@/lib/news/process/server";
import type { SubjectRef } from "@/lib/news/process/keys";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * News processing (the admin's Database > News table, "Process"): a deep
 * analysis of one story, run once and kept (lib/news/process).
 *
 *   POST /api/news/process { kind: "news" | "filing", id } | { storyId }
 *     -> 202 ProcessView (status "pending": the run was started now)
 *     -> 200 ProcessView (the story's run already exists: pending, running or done)
 *     -> 400 bad body, 401 not signed in, 404 unknown row, 429 rate limit or
 *        daily cap, 503 not configured or the tables missing in production
 *   GET  /api/news/process?kind=news&id=123 | ?storyId=news:123 [&open=1]
 *     -> 200 ProcessView ({ status: "none" } when never processed; with
 *        open=1, the card opening the story, a mid impact story never
 *        processed is started on demand and comes back pending)
 *   GET  /api/news/process?rows=news:1,news:2,...   (up to 500)
 *     -> 200 { statuses: { "news:1": "done", ... } } (rows never processed are absent)
 *
 * A story is processed at most once, whoever clicks: the first POST claims it
 * (INSERT ... ON CONFLICT DO NOTHING on the live attempt's unique index) and
 * starts the worker (the Netlify background function in production, the dev
 * server itself under `next dev`); every later POST or GET returns that
 * attempt, and the client polls GET until it is done. A failed attempt is
 * kept and a POST retries it as a new attempt.
 *
 * Admin only: the admin session cookie (lib/admin), on the admin host
 * (middleware.ts answers 404 on every other host but localhost under
 * `next dev`). Member tokens are not accepted. Automatic processing (GitHub
 * Actions, lib/news/process/run.ts) does not come through here. POST: 6 a
 * minute and 30 an hour per IP and per admin email; the spend is capped per
 * day (NEWS_PROCESS_DAILY_CAP_USD, $10 by default, counting the admin's runs
 * only) and per story ($1, lib/news/process/prompt.ts). The admin's runs are
 * stored without `requested_by`; members open stories through
 * /api/news/process/open, which stores their id there and has its own cap.
 */

let pool: pg.Pool | null = null;
let store: ProcessStore | null = null;

async function open(): Promise<{ pool: pg.Pool; store: ProcessStore } | { error: string }> {
  const url = process.env.DATABASE_URL;
  if (!url) return { error: "DATABASE_URL is not set" };
  pool ??= createNewsPool(url, 3);
  store ??= await openProcessStore(pool);
  if (!store) return { error: "News processing is not set up yet (the database migration is not applied)." };
  return { pool, store };
}

function refFrom(v: Record<string, unknown> | URLSearchParams): SubjectRef | null {
  const get = (k: string) => (v instanceof URLSearchParams ? v.get(k) : v[k]);
  const storyId = get("storyId");
  if (typeof storyId === "string" && storyId) return /^(news|filing):\d{1,20}$/.test(storyId) ? { storyId } : null;
  const kind = get("kind");
  const id = Number(get("id"));
  if ((kind === "news" || kind === "filing") && Number.isSafeInteger(id) && id > 0) return { kind, id };
  return null;
}

const originOf = (request: Request) => {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : new URL(request.url).origin;
};

/** The signed-in admin, as guard() counts callers: rate limits per admin email. */
async function adminCaller(): Promise<MemberCheck> {
  const session = await getAdminSession();
  return session ? { ok: true, userId: `admin:${session.email}` } : { ok: false, status: 401, error: "Not signed in." };
}

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "news-process",
    [
      ["minute", 6, 60_000, true],
      ["hour", 30, 3_600_000, true],
      ["instance", 300, 3_600_000, false],
    ],
    2_000,
    adminCaller,
  );
  if (!g.ok) return g.response;
  const ref = refFrom(g.body);
  if (!ref) return json({ error: "Send { kind: \"news\" | \"filing\", id } or { storyId }." }, 400, g.origin);
  const o = await open();
  if ("error" in o) return json({ error: o.error }, 503, g.origin);
  try {
    const out = await startProcessing(o.pool, o.store, ref, null, dispatcher(o.store, o.pool, originOf(request)));
    if (!out.ok) return json({ error: out.error }, out.status, g.origin);
    return json(out.view, out.started ? 202 : 200, g.origin);
  } catch (err) {
    console.error("[news-process] POST failed", err instanceof Error ? err.message : String(err));
    await logSystemError("api/news/process", err, { route: "POST /api/news/process" });
    return json({ error: "Could not start processing. Try again in a minute." }, 503, g.origin);
  }
}

export async function GET(request: Request) {
  const limited = rateLimit(`news-process-get:${clientIp(request)}`, { limit: 240, windowMs: 60_000 });
  const noStore = { "Cache-Control": "no-store" };
  if (!limited.ok) return NextResponse.json({ error: "Too many requests." }, { status: 429, headers: { ...noStore, "Retry-After": String(limited.retryAfter) } });
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const o = await open();
  if ("error" in o) return NextResponse.json({ error: o.error }, { status: 503, headers: noStore });
  const params = new URL(request.url).searchParams;
  try {
    const rowsParam = params.get("rows");
    if (rowsParam !== null) {
      const rows: { kind: "news" | "filing"; id: number }[] = [];
      for (const k of rowsParam.split(",").slice(0, 500)) {
        const m = /^(news|filing):(\d{1,20})$/.exec(k.trim());
        if (m) rows.push({ kind: m[1] as "news" | "filing", id: Number(m[2]) });
      }
      return NextResponse.json({ statuses: await readStatuses(o.pool, o.store, rows) }, { headers: noStore });
    }
    const ref = refFrom(params);
    if (!ref) return NextResponse.json({ error: "Give ?kind=news&id=123, ?storyId=news:123 or ?rows=news:1,news:2." }, { status: 400, headers: noStore });
    const view = await readProcessing(o.pool, o.store, ref, dispatcher(o.store, o.pool, originOf(request)), { open: params.get("open") === "1" });
    if (!view) return NextResponse.json({ error: "No such story." }, { status: 404, headers: noStore });
    return NextResponse.json(view, { headers: noStore });
  } catch (err) {
    console.error("[news-process] GET failed", err instanceof Error ? err.message : String(err));
    await logSystemError("api/news/process", err, { route: "GET /api/news/process" });
    return NextResponse.json({ error: "Could not read processing." }, { status: 503, headers: noStore });
  }
}

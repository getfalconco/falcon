import type pg from "pg";
import { logSystemError } from "@/lib/system-errors";
import { createNewsPool } from "@/lib/news/store";
import { guard, json, preflight } from "@/lib/strategy/guard";
import { memberOnly, TEST_MODE_TEXT, testMode } from "@/lib/news/process/member-open";
import { openProcessStore, type ProcessStore } from "@/lib/news/process/store";
import { dispatcher, openForMember, USER_UNAVAILABLE_TEXT } from "@/lib/news/process/server";
import type { SubjectRef } from "@/lib/news/process/keys";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * A member opening a story's analysis (the stock page's News list):
 *
 *   POST /api/news/process/open { storyId } | { kind: "news" | "filing", id } [, peek: true]
 *     -> 202 ProcessView (status "pending": this open started the run)
 *     -> 200 ProcessView (the stored attempt, any status; { status: "none" }
 *        when the story has none and is not processed on open, or with peek)
 *     -> 400 bad body, 401 not signed in, 403 preview or test mode, 404 unknown
 *        story, 429 rate limit, the member's 10 a day or the members' daily
 *        cap, 503 not configured, the tables missing or the limits not countable
 *
 * Signed-in members only: a verified Supabase access token in
 * `Authorization: Bearer`. Unlike the other member routes there is no
 * development pass without a token, so the preview (/app?preview=1), the
 * fixtures and funnel test mode never start a run (member-open.ts). Each story runs at most
 * once and every member reads the one stored result
 * (lib/news/process/server.ts openForMember): only a mid impact story with no
 * attempt starts, counted against the member (USER_DAILY_OPENS in 24 hours)
 * and the members' own cap (NEWS_PROCESS_USER_DAILY_CAP_USD, default $5),
 * both read from news_processing.requested_by, apart from the admin's $10
 * cap (GET/POST /api/news/process). Polling sends peek: true and only reads.
 */

let pool: pg.Pool | null = null;
let store: ProcessStore | null = null;

async function open(): Promise<{ pool: pg.Pool; store: ProcessStore } | { error: string }> {
  const url = process.env.DATABASE_URL;
  if (!url) return { error: "DATABASE_URL is not set" };
  pool ??= createNewsPool(url, 3);
  store ??= await openProcessStore(pool);
  if (!store) return { error: "news_processing is missing (the migration is not applied)" };
  return { pool, store };
}

function refFrom(body: Record<string, unknown>): SubjectRef | null {
  const storyId = body.storyId;
  if (typeof storyId === "string" && storyId) return /^(news|filing):\d{1,20}$/.test(storyId) ? { storyId } : null;
  const kind = body.kind;
  const id = Number(body.id);
  if ((kind === "news" || kind === "filing") && Number.isSafeInteger(id) && id > 0) return { kind, id };
  return null;
}

const originOf = (request: Request) => {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : new URL(request.url).origin;
};

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  // Polling every 3 seconds is 20 a minute; the runs themselves are limited per member in the database.
  const g = await guard(
    request,
    "news-process-open",
    [
      ["minute", 60, 60_000, true],
      ["hour", 900, 3_600_000, true],
    ],
    2_000,
    (r) => memberOnly(r),
  );
  if (!g.ok) return g.response;
  if (testMode(request, g.body)) return json({ error: TEST_MODE_TEXT }, 403, g.origin);
  const ref = refFrom(g.body);
  if (!ref) return json({ error: 'Send { storyId } or { kind: "news" | "filing", id }.' }, 400, g.origin);
  const o = await open();
  if ("error" in o) {
    console.error(`[news-process-open] refused: ${o.error}`);
    return json({ error: USER_UNAVAILABLE_TEXT }, 503, g.origin);
  }
  try {
    const out = await openForMember(o.pool, o.store, ref, g.userId!, dispatcher(o.store, o.pool, originOf(request)), { peek: g.body.peek === true });
    if (!out.ok) return json({ error: out.error, ...(out.refused ? { refused: out.refused } : {}) }, out.status, g.origin);
    return json(out.view, out.started ? 202 : 200, g.origin);
  } catch (err) {
    // A store that cannot count (a missing column or table) refuses: no run starts uncapped.
    console.error("[news-process-open] refused: could not read or claim", err instanceof Error ? err.message : String(err));
    await logSystemError("api/news/process/open", err, { route: "POST /api/news/process/open" });
    return json({ error: USER_UNAVAILABLE_TEXT }, 503, g.origin);
  }
}

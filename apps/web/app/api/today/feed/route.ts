import { NextResponse } from "next/server";
import { guard, json, preflight, requireMember } from "@/lib/strategy/guard";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSystemError } from "@/lib/system-errors";
import { dismissFeedItem, feedThread, listFeed, markFeedNotified, markFeedRead, nextFeedShowAt, officeDb, replyToFeedItem, type Db, type FeedKind } from "@/lib/office/server";
import { feedPayload, replyView } from "@/lib/office/feed-view";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The Today feed's stored posts (feed_items, apps/web/lib/office/README.md):
 * what the Analyst Office posted to the member after Meet Falcon, newest
 * first, with replies, read state and the Meet Falcon thread (the thesis
 * talk, ./../thesis). Only the member's own rows, by the verified token.
 *
 *   GET  /api/today/feed                         -> 200 FeedPayload (lib/today/feed-items.ts)
 *   POST /api/today/feed { action: "read", ids }       -> 200 { changed }
 *        { action: "dismiss", id }                     -> 200 { dismissed }
 *        { action: "notified", id }                    -> 200 { ok }   (a browser notification was shown)
 *        { action: "reply", id, body }                 -> 200 { reply }
 *
 * The browser listens for new rows through Supabase Realtime (migration
 * 20261227_feed_items_realtime.sql) and asks again; it never polls.
 * `next dev` only: GET ?user=<member id> reads that member's feed read-only
 * (the preview's way to look at a real feed without signing in as them).
 * The preview without it gets an empty feed. 401, 429, 503.
 */

const DEV = process.env.NODE_ENV === "development";
const NO_STORE = { "Cache-Control": "no-store" };
const LISTED: FeedKind[] = ["message", "morning_note", "alert", "twin_trade", "job_result", "thesis"];
const UUID = /^[0-9a-f-]{36}$/i;

/** Meet Falcon's thread: the member's first_message item and its replies, or null. */
async function meetThread(db: Db, userId: string) {
  const r = await db.query<{ id: string }>("select id from public.feed_items where user_id = $1 and kind = 'first_message' and reply_to is null order by created_at desc limit 1", [userId]);
  return r.rows[0] ? feedThread(db, userId, r.rows[0].id) : null;
}

export async function OPTIONS(request: Request) {
  return preflight(request);
}

export async function GET(request: Request) {
  const limit = rateLimit(`today-feed:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const url = new URL(request.url);
  const devUser = DEV ? url.searchParams.get("user") : null;
  let userId: string | null = null;
  if (devUser) {
    if (!UUID.test(devUser)) return NextResponse.json({ error: "Bad member id." }, { status: 400, headers: NO_STORE });
    userId = devUser;
  } else {
    const m = await requireMember(request);
    if (!m.ok) return NextResponse.json({ error: m.error }, { status: m.status, headers: NO_STORE });
    userId = m.userId;
  }
  if (!userId) return NextResponse.json({ items: [], meet: null, unread: 0, nextShowAt: null }, { headers: NO_STORE });
  const db = officeDb();
  if (!db) return NextResponse.json({ error: "The feed is not configured on this server." }, { status: 503, headers: NO_STORE });
  try {
    const [page, meet, next] = await Promise.all([listFeed(db, userId, { kinds: LISTED, limit: 30 }), meetThread(db, userId), nextFeedShowAt(db, userId)]);
    return NextResponse.json(feedPayload(page, meet, next), { headers: NO_STORE });
  } catch (err) {
    await logSystemError("api/today/feed", err, { route: "/api/today/feed" });
    return NextResponse.json({ error: "The feed is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "today-feed",
    [
      ["min", 60, 60_000, true],
      ["hour", 600, 3_600_000, true],
    ],
    8_000,
  );
  if (!g.ok) return g.response;
  // The preview has no member: nothing is stored.
  if (!g.userId) return json({ preview: true }, 200, g.origin);
  const db = officeDb();
  if (!db) return json({ error: "The feed is not configured on this server." }, 503, g.origin);
  const b = g.body;
  const id = typeof b.id === "string" && UUID.test(b.id) ? b.id : null;
  try {
    switch (b.action) {
      case "read": {
        const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 50) : [];
        return json({ changed: await markFeedRead(db, g.userId, ids) }, 200, g.origin);
      }
      case "dismiss":
        if (!id) return json({ error: "Send the item's id." }, 400, g.origin);
        return json({ dismissed: await dismissFeedItem(db, g.userId, id) }, 200, g.origin);
      case "notified":
        if (!id) return json({ error: "Send the item's id." }, 400, g.origin);
        await markFeedNotified(db, g.userId, id);
        return json({ ok: true }, 200, g.origin);
      case "reply": {
        const body = typeof b.body === "string" ? b.body.trim().slice(0, 2000) : "";
        if (!id || !body) return json({ error: "Send the item's id and your reply." }, 400, g.origin);
        return json({ reply: replyView(await replyToFeedItem(db, g.userId, id, "member", body)) }, 200, g.origin);
      }
      default:
        return json({ error: "Unknown action." }, 400, g.origin);
    }
  } catch (err) {
    if (err instanceof Error && /not found/.test(err.message)) return json({ error: "That post is not in your feed." }, 404, g.origin);
    await logSystemError("api/today/feed", err, { route: "/api/today/feed POST" });
    return json({ error: "The feed is unavailable right now." }, 503, g.origin);
  }
}

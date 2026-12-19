/**
 * The Today feed's items (feed_items): what Falcon posts to one member (the
 * first message, morning notes, alerts, Twin trades, job results), the
 * member's replies, and read state. Only the owner reads them; only the
 * server writes. Text is display text: figures already rendered from a
 * document's facts.
 */

import { copyProblems } from "../fund/copy.ts";
import type { Db } from "./db.ts";
import { feedFromRow, type Row } from "./rows.ts";
import { PAPER_LABEL, type FeedItem, type FeedKind } from "./types.ts";

export type FeedPost = {
  userId: string;
  kind: Exclude<FeedKind, "reply">;
  title?: string | null;
  body: string;
  data?: Record<string, unknown>;
  docId?: string | null;
  jobId?: string | null;
  /** One per key per member: a second post with the same key returns the first (morning_note:2026-12-19, alert:<story id>). */
  dedupeKey?: string | null;
  /** When it appears (the member's morning note time); now by default. */
  showAt?: string;
};

/** What is wrong with a post. Pure. */
export function feedPostProblems(p: FeedPost): string[] {
  const out: string[] = [];
  if (!p.body.trim() && !p.title?.trim()) out.push("empty post");
  if (p.body.length > 20_000) out.push("body is over 20000 characters");
  const copy = copyProblems(`${p.title ?? ""}\n${p.body}`);
  if (copy.length) out.push(`copy rules: ${copy.join(", ")}`);
  if (p.kind === "twin_trade" && (p.data ?? {}).label !== PAPER_LABEL) out.push(`a Twin trade post carries data.label "${PAPER_LABEL}"`);
  return out;
}

/** Posts an item; with a dedupe key already used, returns the existing item (`created` false). */
export async function postFeedItem(db: Db, p: FeedPost): Promise<{ item: FeedItem; created: boolean }> {
  const problems = feedPostProblems(p);
  if (problems.length) throw new Error(`feed post refused: ${problems.join("; ")}`);
  const r = await db.query<{ r: Row }>(
    `insert into public.feed_items (user_id, kind, title, body, data, doc_id, job_id, dedupe_key, show_at)
     values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, coalesce($9::timestamptz, now()))
     on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
     returning to_jsonb(feed_items) as r`,
    [p.userId, p.kind, p.title ?? null, p.body, JSON.stringify(p.data ?? {}), p.docId ?? null, p.jobId ?? null, p.dedupeKey ?? null, p.showAt ?? null],
  );
  if (r.rows[0]) return { item: feedFromRow(r.rows[0].r), created: true };
  const e = await db.query<{ r: Row }>("select to_jsonb(f) as r from public.feed_items f where user_id = $1 and dedupe_key = $2", [p.userId, p.dedupeKey]);
  return { item: feedFromRow(e.rows[0]!.r), created: false };
}

/** A reply under an item, by the member or by Falcon. The parent must be the same member's. */
export async function replyToFeedItem(db: Db, userId: string, parentId: string, author: FeedItem["author"], body: string, data: Record<string, unknown> = {}): Promise<FeedItem> {
  if (!body.trim()) throw new Error("empty reply");
  const r = await db.query<{ r: Row }>(
    `insert into public.feed_items (user_id, kind, author, body, data, reply_to)
     select $1, 'reply', $3, $4, $5::jsonb, p.id from public.feed_items p where p.id = $2 and p.user_id = $1 and p.reply_to is null
     returning to_jsonb(feed_items) as r`,
    [userId, parentId, author, body.slice(0, 20_000), JSON.stringify(data)],
  );
  if (!r.rows[0]) throw new Error("feed item not found");
  return feedFromRow(r.rows[0].r);
}

export type FeedPage = { items: (FeedItem & { replies: FeedItem[] })[]; unread: number };

/** A member's feed, newest first: items due by now, not dismissed, each with its replies (oldest first). */
export async function listFeed(db: Db, userId: string, o: { before?: string; limit?: number; kinds?: FeedKind[] } = {}): Promise<FeedPage> {
  const limit = Math.max(1, Math.min(50, o.limit ?? 20));
  const r = await db.query<{ r: Row }>(
    `select to_jsonb(f) as r from public.feed_items f
     where f.user_id = $1 and f.reply_to is null and f.dismissed_at is null and f.show_at <= now()
       and ($2::timestamptz is null or f.show_at < $2::timestamptz)
       and ($3::text[] is null or f.kind = any($3::text[]))
     order by f.show_at desc limit ${limit}`,
    [userId, o.before ?? null, o.kinds?.length ? o.kinds : null],
  );
  const items = r.rows.map((x) => ({ ...feedFromRow(x.r), replies: [] as FeedItem[] }));
  if (items.length) {
    const rr = await db.query<{ r: Row }>("select to_jsonb(f) as r from public.feed_items f where f.user_id = $1 and f.reply_to = any($2::uuid[]) order by f.created_at", [userId, items.map((i) => i.id)]);
    const byParent = new Map(items.map((i) => [i.id, i]));
    for (const x of rr.rows) {
      const reply = feedFromRow(x.r);
      byParent.get(reply.replyTo ?? "")?.replies.push(reply);
    }
  }
  const u = await db.query<{ n: number }>("select count(*)::int as n from public.feed_items where user_id = $1 and reply_to is null and read_at is null and dismissed_at is null and show_at <= now()", [userId]);
  return { items, unread: u.rows[0]?.n ?? 0 };
}

/** Marks items read (only the member's own; already read ones keep their time). Returns how many changed. */
export async function markFeedRead(db: Db, userId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const r = await db.query<{ n: number }>(
    "with u as (update public.feed_items set read_at = now(), updated_at = now() where user_id = $1 and id = any($2::uuid[]) and read_at is null returning 1) select count(*)::int as n from u",
    [userId, ids],
  );
  return r.rows[0]?.n ?? 0;
}

export async function dismissFeedItem(db: Db, userId: string, id: string): Promise<boolean> {
  const r = await db.query<{ n: number }>("with u as (update public.feed_items set dismissed_at = now(), updated_at = now() where user_id = $1 and id = $2 and dismissed_at is null returning 1) select count(*)::int as n from u", [userId, id]);
  return (r.rows[0]?.n ?? 0) > 0;
}

/** Records that a push notification went out for an item (the notification text never carries portfolio, thesis or cost data). */
export async function markFeedNotified(db: Db, userId: string, id: string): Promise<void> {
  await db.query("update public.feed_items set notified_at = now(), updated_at = now() where user_id = $1 and id = $2", [userId, id]);
}

/** When the member's next held item (a morning note at their chosen time) appears, or null; the feed sets a timer for it instead of polling. */
export async function nextFeedShowAt(db: Db, userId: string): Promise<string | null> {
  const r = await db.query<{ at: string | null }>("select min(show_at) as at from public.feed_items where user_id = $1 and reply_to is null and dismissed_at is null and show_at > now()", [userId]);
  const at = r.rows[0]?.at;
  return at ? new Date(at).toISOString() : null;
}

/** One item of the member's with its replies (oldest first), or null when it is not theirs. */
export async function feedThread(db: Db, userId: string, id: string): Promise<(FeedItem & { replies: FeedItem[] }) | null> {
  const r = await db.query<{ r: Row }>("select to_jsonb(f) as r from public.feed_items f where f.user_id = $1 and f.id = $2 and f.reply_to is null", [userId, id]);
  if (!r.rows[0]) return null;
  const rr = await db.query<{ r: Row }>("select to_jsonb(f) as r from public.feed_items f where f.user_id = $1 and f.reply_to = $2 order by f.created_at", [userId, id]);
  return { ...feedFromRow(r.rows[0].r), replies: rr.rows.map((x) => feedFromRow(x.r)) };
}

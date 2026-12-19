/**
 * feed_items rows as the browser receives them (lib/today/feed-items.ts):
 * display text and the few structured parts the feed draws, never the
 * row's owner, dedupe key or job. Pure.
 */

import type { FeedItemView, FeedPayload, FeedReplyView } from "../today/feed-items";
import { PAPER_LABEL } from "../today/feed-items";
import type { FeedItem } from "../../../../packages/engine/src/office/types.ts";
import type { FeedPage } from "../../../../packages/engine/src/office/feed.ts";

type Thread = FeedItem & { replies: FeedItem[] };

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function replyView(r: FeedItem): FeedReplyView {
  const p = r.data.thesisProposal as Record<string, unknown> | undefined;
  const proposal = p && typeof p.ticker === "string" && typeof p.thesis === "string" ? { ticker: p.ticker, thesis: p.thesis, condition: str(p.condition) } : null;
  return { id: r.id, author: r.author, body: r.body, createdAt: r.createdAt, proposal: r.author === "falcon" ? proposal : null, saved: r.author === "falcon" && Boolean(r.data.thesisSaved) };
}

export function itemView(i: Thread): FeedItemView {
  const d = i.data;
  return {
    id: i.id,
    kind: i.kind === "reply" ? "message" : i.kind,
    title: i.title,
    body: i.body,
    at: i.showAt,
    read: i.readAt !== null,
    label: i.kind === "twin_trade" ? PAPER_LABEL : str(d.label),
    tickers: Array.isArray(d.tickers) ? d.tickers.filter((t): t is string => typeof t === "string").slice(0, 8) : [],
    level: str(d.level),
    url: str(d.url) && /^https:\/\//.test(String(d.url)) ? String(d.url) : null,
    notify: d.notify === true && i.notifiedAt === null,
    replies: i.replies.map(replyView),
  };
}

export function feedPayload(page: FeedPage, meet: Thread | null, nextShowAt: string | null): FeedPayload {
  return { items: page.items.map(itemView), meet: meet ? itemView(meet) : null, unread: page.unread, nextShowAt };
}
